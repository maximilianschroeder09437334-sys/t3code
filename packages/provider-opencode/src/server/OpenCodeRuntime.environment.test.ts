import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";

import * as OpenCodeRuntime from "./OpenCodeRuntime.ts";
import * as OpenCodeServerLedger from "./OpenCodeServerLedger.ts";

describe("withCommandChecks", () => {
  const checked = (config: string) =>
    OpenCodeRuntime.withCommandChecks({ KEPT: "1", OPENCODE_CONFIG_CONTENT: config });

  it("asks for commands and keeps the rest of the inline config", () => {
    expect(
      JSON.parse(
        checked(
          '{"model":"a/b","permission":{"edit":"deny","bash":"allow"},"experimental":{"openTelemetry":true}}',
        ).OPENCODE_CONFIG_CONTENT!,
      ),
    ).toEqual({
      model: "a/b",
      permission: { edit: "deny", bash: "allow", "bas?": "ask" },
      experimental: { openTelemetry: true, continue_loop_on_deny: true },
    });
    expect(JSON.parse(checked('{"permission":"allow"}').OPENCODE_CONFIG_CONTENT!)).toMatchObject({
      permission: { "*": "allow", "bas?": "ask" },
    });
  });

  it.each([
    ["nothing set", {}, ["rm x"], "allow"],
    ["a plain deny", { permission: { bash: "deny", "bas?": "ask" } }, ["ls"], "deny"],
    ["a deny for everything", { permission: { "*": "deny", "bas?": "ask" } }, ["ls"], "deny"],
    ["one denied part", { permission: { bash: { "rm *": "deny" } } }, ["ls", "rm x"], "deny"],
    ["the bare command of `rm *`", { permission: { bash: { "rm *": "deny" } } }, ["rm"], "deny"],
    ["another command", { permission: { bash: { "rm *": "deny" } } }, ["rmdir x"], "allow"],
    [
      "a later allow",
      { permission: { bash: { "git *": "deny", "git status*": "allow" } } },
      ["git status"],
      "allow",
    ],
    ["an ask", { permission: { bash: { "git push*": "ask" } } }, ["git push"], "ask"],
    ["another tool's deny", { permission: { edit: "deny" } }, ["ls"], "allow"],
    ["an agent's ask", { agent: { a: { permission: { bash: "ask" } }, b: {} } }, ["ls"], "ask"],
  ])("reads the user's own rules: %s", (_name, config, commands, action) => {
    expect(OpenCodeRuntime.configuredCommandAction(config, commands)).toBe(action);
  });

  it("leaves an unreadable inline config alone", () => {
    expect(checked("{nope")).toEqual({ KEPT: "1", OPENCODE_CONFIG_CONTENT: "{nope" });
  });
});

describe("resolveOpenCodeServerPassword", () => {
  it("does not send an inherited local password to an external server", () => {
    expect(
      OpenCodeRuntime.resolveOpenCodeServerPassword(
        { external: true, environment: { OPENCODE_SERVER_PASSWORD: "local-secret" } },
        { OPENCODE_SERVER_PASSWORD: "inherited-secret" },
      ),
    ).toBeUndefined();
  });
});

describe("startOpenCodeServerProcess", () => {
  it.effect("gives a server started without a configured password a generated one", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const tempDir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-opencode-password-" });
      const binaryPath = path.join(tempDir, "opencode");
      const receivedPath = path.join(tempDir, "received");
      yield* fs.writeFileString(
        binaryPath,
        [
          "#!/bin/sh",
          `printf %s "$OPENCODE_SERVER_PASSWORD" > "${receivedPath}"`,
          'echo "opencode server listening on http://127.0.0.1:4096"',
          "",
        ].join("\n"),
      );
      yield* fs.chmod(binaryPath, 0o755);

      const server = yield* OpenCodeRuntime.OpenCodeRuntime.pipe(
        Effect.flatMap((runtime) =>
          runtime.startOpenCodeServerProcess({
            binaryPath,
            directory: tempDir,
            port: 4096,
            environment: { PATH: process.env.PATH, OPENCODE_SERVER_PASSWORD: "" },
            verify: () => Effect.succeed("1.0.0"),
          }),
        ),
        Effect.provide(
          OpenCodeRuntime.layer.pipe(
            Layer.provide(
              Layer.succeed(
                OpenCodeServerLedger.OpenCodeServerLedger,
                OpenCodeServerLedger.OpenCodeServerLedger.of({
                  track: () => Effect.succeed(Effect.void),
                }),
              ),
            ),
          ),
        ),
      );

      expect(server.serverPassword).toMatch(/^[\w-]{43}$/);
      expect(yield* fs.readFileString(receivedPath)).toBe(server.serverPassword);
    }).pipe(Effect.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer))),
  );
});
