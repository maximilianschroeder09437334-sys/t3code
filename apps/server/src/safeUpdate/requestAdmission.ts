import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";

import * as DispatchHold from "../orchestration-v2/DispatchHold.ts";
import * as SafeUpdateService from "./SafeUpdateService.ts";

/**
 * Routes that start work or write the database for a sender that knows only HTTP statuses. 503
 * tells an MCP client to come back, and the T3 Connect relay that the webhook was not taken.
 */
const OUTSIDE_WRITES = /^\/(?:api\/hooks\/|oauth\/mcp\/(?:register|token|revoke)$)/;

const retryLater = (reason: string) =>
  HttpServerResponse.jsonUnsafe(
    { error: "temporarily_unavailable", error_description: reason },
    { status: 503, headers: { "retry-after": "30", "cache-control": "no-store" } },
  );

/**
 * Gives every request, and the web socket or MCP call it opens, the answer to whether it may write
 * the database. After an update the answer is no until the update can no longer be rolled back.
 */
export const layer = Layer.unwrap(
  Effect.map(SafeUpdateService.SafeUpdateService, ({ admitCommand }) =>
    HttpRouter.middleware(
      (httpEffect) =>
        Effect.flatMap(HttpServerRequest.HttpServerRequest, (request) => {
          const response = Effect.provideService(
            httpEffect,
            DispatchHold.WriteAdmission,
            admitCommand,
          );
          if (!OUTSIDE_WRITES.test(request.url.split("?", 1)[0] ?? "")) return response;
          return Effect.matchEffect(admitCommand, {
            onSuccess: () => response,
            onFailure: (error) => Effect.succeed(retryLater(error.message)),
          });
        }),
      { global: true },
    ),
  ),
);
