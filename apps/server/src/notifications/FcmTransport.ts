// oxlint-disable effecttsgo/node-builtin-import -- Signs the Google service-account assertion with Node's RSA support.
import * as NodeCrypto from "node:crypto";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import { WebPushError } from "@t3tools/contracts/webPush";

const FCM_HTTP_TIMEOUT = "10 seconds";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const FCM_SCOPE = "https://www.googleapis.com/auth/firebase.messaging";
const ASSERTION_LIFETIME_SECONDS = 3600;
// Refresh well before the one-hour Google access token ends.
const TOKEN_REFRESH_MARGIN_MS = 5 * 60_000;
const FCM_DATA_LIMIT_BYTES = 4096;
const FCM_TTL = "300s";

export const FcmServiceAccount = Schema.Struct({
  project_id: Schema.NonEmptyString,
  client_email: Schema.NonEmptyString,
  private_key: Schema.NonEmptyString,
});
export type FcmServiceAccount = typeof FcmServiceAccount.Type;

export interface FcmSendResult {
  // The HTTP status FCM answered, or 0 when it could not be reached.
  readonly status: number;
  // FCM says this token can never receive pushes, so the device registration should be retired.
  readonly deviceRejected: boolean;
}

// FCM names a dead token in the error body: UNREGISTERED when the app was removed,
// SENDER_ID_MISMATCH (403) when it belongs to another project, INVALID_ARGUMENT (400) when it is malformed.
// A 403 PERMISSION_DENIED is our own credential's fault and never retires the device.
const DEVICE_REJECTED_CODES = new Set(["UNREGISTERED", "SENDER_ID_MISMATCH", "INVALID_ARGUMENT"]);

function fcmRejectsDevice(status: number, body: unknown): boolean {
  if (status === 404 || status === 410) return true;
  if (status !== 400 && status !== 403) return false;
  const error =
    typeof body === "object" && body !== null && "error" in body
      ? (body as { readonly error: unknown }).error
      : null;
  if (typeof error !== "object" || error === null) return false;
  const { details, status: errorStatus } = error as {
    readonly details?: unknown;
    readonly status?: unknown;
  };
  const codes = Array.isArray(details)
    ? details.flatMap((detail: unknown) =>
        typeof detail === "object" && detail !== null && "errorCode" in detail
          ? [(detail as { readonly errorCode: unknown }).errorCode]
          : [],
      )
    : [];
  if (codes.length > 0) return codes.some((code) => DEVICE_REJECTED_CODES.has(String(code)));
  return status === 400 && errorStatus === "INVALID_ARGUMENT";
}

export class FcmTransport extends Context.Service<
  FcmTransport,
  {
    readonly send: (input: {
      readonly account: FcmServiceAccount;
      readonly token: string;
      readonly packageName: string | null;
      readonly data: Readonly<Record<string, string>>;
    }) => Effect.Effect<FcmSendResult, WebPushError>;
  }
>()("t3/notifications/FcmTransport") {}

const base64url = (value: string | Buffer) => Buffer.from(value).toString("base64url");

export function signServiceAccountAssertion(account: FcmServiceAccount, issuedAtSeconds: number) {
  const unsigned = [
    base64url(JSON.stringify({ alg: "RS256", typ: "JWT" })),
    base64url(
      JSON.stringify({
        iss: account.client_email,
        scope: FCM_SCOPE,
        aud: TOKEN_URL,
        iat: issuedAtSeconds,
        exp: issuedAtSeconds + ASSERTION_LIFETIME_SECONDS,
      }),
    ),
  ].join(".");
  return `${unsigned}.${base64url(NodeCrypto.sign("RSA-SHA256", Buffer.from(unsigned), account.private_key))}`;
}

const encodeJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));
const decodeAccessToken = Schema.decodeUnknownEffect(
  Schema.Struct({ access_token: Schema.NonEmptyString }),
);

const make = Effect.gen(function* () {
  const client = yield* HttpClient.HttpClient;
  const cached = yield* Ref.make<{
    readonly email: string;
    readonly token: string;
    readonly refreshAt: number;
  } | null>(null);

  const fetchAccessToken = Effect.fn("FcmTransport.fetchAccessToken")(function* (
    account: FcmServiceAccount,
  ) {
    const now = yield* Clock.currentTimeMillis;
    const assertion = yield* Effect.try({
      try: () => signServiceAccountAssertion(account, Math.floor(now / 1000)),
      catch: (cause) => new WebPushError({ reason: "delivery", cause }),
    });
    const response = yield* client
      .execute(
        HttpClientRequest.post(TOKEN_URL).pipe(
          HttpClientRequest.bodyUrlParams({
            grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
            assertion,
          }),
        ),
      )
      .pipe(
        Effect.timeout(FCM_HTTP_TIMEOUT),
        Effect.mapError((cause) => new WebPushError({ reason: "delivery", cause })),
      );
    if (response.status !== 200) return yield* new WebPushError({ reason: "delivery" });
    const body = yield* response.json.pipe(
      Effect.flatMap(decodeAccessToken),
      Effect.mapError((cause) => new WebPushError({ reason: "delivery", cause })),
    );
    yield* Ref.set(cached, {
      email: account.client_email,
      token: body.access_token,
      refreshAt: now + (ASSERTION_LIFETIME_SECONDS * 1000 - TOKEN_REFRESH_MARGIN_MS),
    });
    return body.access_token;
  });

  const accessToken = Effect.fn("FcmTransport.accessToken")(function* (account: FcmServiceAccount) {
    const now = yield* Clock.currentTimeMillis;
    const current = yield* Ref.get(cached);
    return current !== null && current.email === account.client_email && current.refreshAt > now
      ? current.token
      : yield* fetchAccessToken(account);
  });

  const post = (account: FcmServiceAccount, accessTokenValue: string, input: SendInput) =>
    HttpClientRequest.post(
      `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(account.project_id)}/messages:send`,
    ).pipe(
      HttpClientRequest.bearerToken(accessTokenValue),
      HttpClientRequest.bodyJson({
        message: {
          token: input.token,
          data: input.data,
          android: {
            priority: "HIGH",
            ttl: FCM_TTL,
            ...(input.packageName ? { restricted_package_name: input.packageName } : {}),
          },
        },
      }),
      Effect.flatMap(client.execute),
      Effect.timeout(FCM_HTTP_TIMEOUT),
      Effect.flatMap((response): Effect.Effect<FcmSendResult> =>
        response.status >= 200 && response.status < 300
          ? Effect.succeed({ status: response.status, deviceRejected: false })
          : response.json.pipe(
              Effect.orElseSucceed(() => null),
              Effect.map((body) => ({
                status: response.status,
                deviceRejected: fcmRejectsDevice(response.status, body),
              })),
            ),
      ),
      Effect.orElseSucceed((): FcmSendResult => ({ status: 0, deviceRejected: false })),
    );

  const unreached: FcmSendResult = { status: 0, deviceRejected: false };
  type SendInput = Parameters<FcmTransport["Service"]["send"]>[0];
  return FcmTransport.of({
    send: Effect.fn("FcmTransport.send")(function* (input) {
      if (new TextEncoder().encode(encodeJson(input.data)).length > FCM_DATA_LIMIT_BYTES)
        return yield* new WebPushError({ reason: "delivery" });
      const first = yield* accessToken(input.account).pipe(Effect.option);
      if (first._tag === "None") return unreached;
      const result = yield* post(input.account, first.value, input);
      if (result.status !== 401) return result;
      // An access token Google no longer accepts is replaced once before giving up.
      const second = yield* fetchAccessToken(input.account).pipe(Effect.option);
      return second._tag === "None" ? unreached : yield* post(input.account, second.value, input);
    }),
  });
});

export const layer = Layer.effect(FcmTransport, make);
