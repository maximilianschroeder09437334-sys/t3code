// oxlint-disable effecttsgo/node-builtin-import -- Generates an ephemeral RSA key for the service-account fixture.
import * as NodeCrypto from "node:crypto";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Fcm from "./FcmTransport.ts";

const keys = NodeCrypto.generateKeyPairSync("rsa", {
  modulusLength: 2048,
  publicKeyEncoding: { type: "spki", format: "pem" },
  privateKeyEncoding: { type: "pkcs8", format: "pem" },
});
const account = {
  project_id: "t3-test",
  client_email: "push@t3-test.iam.gserviceaccount.com",
  private_key: keys.privateKey,
};
const message = { token: "device-token", packageName: "com.example.t3", data: { a: "b" } };

it("signs a verifiable service-account assertion", () => {
  const [header, claims, signature] = Fcm.signServiceAccountAssertion(account, 1000).split(".");
  expect(JSON.parse(Buffer.from(claims!, "base64url").toString())).toMatchObject({
    iss: account.client_email,
    aud: "https://oauth2.googleapis.com/token",
    iat: 1000,
    exp: 4600,
  });
  expect(
    NodeCrypto.verify(
      "RSA-SHA256",
      Buffer.from(`${header}.${claims}`),
      keys.publicKey,
      Buffer.from(signature!, "base64url"),
    ),
  ).toBe(true);
});

it.effect("sends to FCM and replaces an access token Google rejects", () =>
  Effect.gen(function* () {
    const tokenRequests: string[] = [];
    const sends: Array<{ authorization: string; body: unknown }> = [];
    const http = HttpClient.make((request) => {
      if (request.url === "https://oauth2.googleapis.com/token") {
        tokenRequests.push(request.url);
        return Effect.succeed(
          HttpClientResponse.fromWeb(
            request,
            Response.json({ access_token: `token-${tokenRequests.length}` }),
          ),
        );
      }
      expect(request.url).toBe("https://fcm.googleapis.com/v1/projects/t3-test/messages:send");
      sends.push({
        authorization: request.headers.authorization ?? "",
        body:
          request.body._tag === "Uint8Array"
            ? JSON.parse(new TextDecoder().decode(request.body.body))
            : null,
      });
      return Effect.succeed(
        HttpClientResponse.fromWeb(
          request,
          new Response("{}", { status: sends.length === 1 ? 401 : 200 }),
        ),
      );
    });
    const transport = yield* Fcm.FcmTransport.pipe(
      Effect.provide(Fcm.layer),
      Effect.provideService(HttpClient.HttpClient, http),
    );
    expect(yield* transport.send({ account, ...message })).toEqual({
      status: 200,
      deviceRejected: false,
    });
    expect(sends.map((send) => send.authorization)).toEqual(["Bearer token-1", "Bearer token-2"]);
    expect(sends[1]?.body).toMatchObject({
      message: {
        token: "device-token",
        data: { a: "b" },
        android: { priority: "HIGH", restricted_package_name: "com.example.t3" },
      },
    });
    // The fresh token is reused while it is valid.
    expect(yield* transport.send({ account, ...message })).toEqual({
      status: 200,
      deviceRejected: false,
    });
    expect(tokenRequests).toHaveLength(2);
  }),
);

it.effect("reports an unreachable Google as status 0 so the delivery retries", () =>
  Effect.gen(function* () {
    const transport = yield* Fcm.FcmTransport.pipe(
      Effect.provide(Fcm.layer),
      Effect.provideService(
        HttpClient.HttpClient,
        HttpClient.make((request) =>
          Effect.succeed(HttpClientResponse.fromWeb(request, new Response("{}", { status: 503 }))),
        ),
      ),
    );
    expect(yield* transport.send({ account, ...message })).toEqual({
      status: 0,
      deviceRejected: false,
    });
  }),
);

const fcmError = (status: number, error: unknown) =>
  Fcm.FcmTransport.pipe(
    Effect.provide(Fcm.layer),
    Effect.provideService(
      HttpClient.HttpClient,
      HttpClient.make((request) =>
        Effect.succeed(
          HttpClientResponse.fromWeb(
            request,
            request.url === "https://oauth2.googleapis.com/token"
              ? Response.json({ access_token: "token" })
              : Response.json({ error }, { status }),
          ),
        ),
      ),
    ),
    Effect.flatMap((transport) => transport.send({ account, ...message })),
  );

it.effect("flags the FCM answers that mean the device token is dead", () =>
  Effect.gen(function* () {
    expect(
      yield* fcmError(404, {
        status: "NOT_FOUND",
        details: [{ errorCode: "UNREGISTERED" }],
      }),
    ).toEqual({ status: 404, deviceRejected: true });
    expect(yield* fcmError(400, { status: "INVALID_ARGUMENT" })).toEqual({
      status: 400,
      deviceRejected: true,
    });
    expect(
      yield* fcmError(403, {
        status: "PERMISSION_DENIED",
        details: [{ errorCode: "SENDER_ID_MISMATCH" }],
      }),
    ).toEqual({ status: 403, deviceRejected: true });
    // Our own credential being refused says nothing about the device.
    expect(yield* fcmError(403, { status: "PERMISSION_DENIED" })).toEqual({
      status: 403,
      deviceRejected: false,
    });
    expect(yield* fcmError(500, { status: "INTERNAL" })).toEqual({
      status: 500,
      deviceRejected: false,
    });
  }),
);
