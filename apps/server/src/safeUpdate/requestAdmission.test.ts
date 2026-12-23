import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerResponse from "effect/http/HttpServerResponse";

import { admitWrite, UpdateUnconfirmedError } from "../orchestration-v2/DispatchHold.ts";
import * as RequestAdmission from "./requestAdmission.ts";
import { makeUnconfirmedUpdate } from "./SafeUpdateService.testkit.ts";

const makeHarness = Effect.gen(function* () {
  const { update, layer } = makeUnconfirmedUpdate();
  const handled: Array<string> = [];
  const answer = (path: string) =>
    Effect.sync(() => {
      handled.push(path);
      return HttpServerResponse.empty({ status: 202 });
    });
  const routes = Layer.mergeAll(
    HttpRouter.add("*", "/api/hooks/:hookId/:token", answer("hook")),
    HttpRouter.add("POST", "/oauth/mcp/token", answer("token")),
    HttpRouter.add("POST", "/oauth/mcp/approval", answer("approval")),
    HttpRouter.add("GET", "/api/health", answer("health")),
    // Stands for every handler and web socket that asks for itself.
    HttpRouter.add(
      "POST",
      "/writes",
      admitWrite.pipe(
        Effect.andThen(answer("write")),
        Effect.catch((error) =>
          Effect.succeed(HttpServerResponse.text(error.message, { status: 500 })),
        ),
      ),
    ),
  ).pipe(Layer.provide(RequestAdmission.layer), Layer.provide(layer));
  const { handler, dispose } = HttpRouter.toWebHandler(routes, { disableLogger: true });
  yield* Effect.addFinalizer(() => Effect.promise(dispose));
  const send = (method: string, path: string) =>
    Effect.promise(() => handler(new Request(`http://env.local${path}`, { method })));
  return { send, handled, update };
});

it.effect("asks outside senders to retry until the update is confirmed, then lets them in", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const { send, handled, update } = yield* makeHarness;
      // A webhook can start a task with any method, GET included.
      for (const [method, path] of [
        ["POST", "/api/hooks/task/secret?a=1"],
        ["GET", "/api/hooks/task/secret"],
        ["POST", "/oauth/mcp/token"],
      ] as const) {
        const response = yield* send(method, path);
        // The T3 Connect relay reads 503 as "not taken" and can hold the request.
        expect([path, response.status, response.headers.get("retry-after")]).toEqual([
          path,
          503,
          "30",
        ]);
        expect(yield* Effect.promise(() => response.json())).toMatchObject({
          error: "temporarily_unavailable",
        });
      }
      const write = yield* send("POST", "/writes");
      expect(yield* Effect.promise(() => write.text())).toBe(
        new UpdateUnconfirmedError({}).message,
      );
      expect(handled).toEqual([]);

      yield* send("GET", "/api/health");
      yield* send("POST", "/oauth/mcp/approval");
      expect(handled).toEqual(["health", "approval"]);

      update.confirmed = true;
      yield* send("POST", "/api/hooks/task/secret");
      yield* send("POST", "/oauth/mcp/token");
      yield* send("POST", "/writes");
      expect(handled).toEqual(["health", "approval", "hook", "token", "write"]);
    }),
  ),
);
