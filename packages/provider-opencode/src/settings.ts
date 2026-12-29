// Shared with the client settings form; keep schema code browser-safe.
import { TrimmedString } from "@t3tools/contracts/baseSchemas";
import { CustomModelSetting } from "@t3tools/contracts/model";
import {
  makeBinaryPathSetting,
  makeProviderSettingsSchema,
  secretSetting,
} from "@t3tools/contracts/settings";
import { SettingsSecretValue } from "@t3tools/contracts/settingsSecretValue";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

export const OpenCodeSettings = makeProviderSettingsSchema(
  {
    enabled: Schema.Boolean.pipe(
      Schema.withDecodingDefault(Effect.succeed(false)),
      Schema.annotateKey({ providerSettingsForm: { hidden: true } }),
    ),
    binaryPath: makeBinaryPathSetting("opencode").pipe(
      Schema.annotateKey({
        title: "Command",
        description: "Program to run, as a name or a full path.",
        providerSettingsForm: {
          placeholder: "opencode",
          clearWhenEmpty: "omit",
        },
      }),
    ),
    serverUrl: TrimmedString.pipe(
      Schema.withDecodingDefault(Effect.succeed("")),
      Schema.annotateKey({
        title: "Server URL",
        description: "Leave empty and T3 Code starts one.",
        providerSettingsForm: {
          placeholder: "http://127.0.0.1:4096",
          clearWhenEmpty: "omit",
        },
      }),
    ),
    serverPassword: SettingsSecretValue.pipe(
      secretSetting,
      Schema.withDecodingDefault(Effect.succeed("")),
      Schema.annotateKey({
        title: "Server password",
        description: "Only if that server asks for one.",
        providerSettingsForm: {
          control: "password",
          placeholder: "Optional",
          clearWhenEmpty: "omit",
        },
      }),
    ),
    customModels: Schema.Array(CustomModelSetting).pipe(
      Schema.withDecodingDefault(Effect.succeed([])),
      Schema.annotateKey({ providerSettingsForm: { hidden: true } }),
    ),
    // Command (executable, then arguments) that starts and leases a local model server; it
    // is run with `acquire` before a turn on a provider in `localModelProviders` and `release` after.
    localModelLauncher: Schema.Array(TrimmedString).pipe(
      Schema.withDecodingDefault(Effect.succeed([])),
      Schema.annotateKey({ providerSettingsForm: { hidden: true } }),
    ),
    localModelProviders: Schema.Array(TrimmedString).pipe(
      Schema.withDecodingDefault(Effect.succeed([])),
      Schema.annotateKey({ providerSettingsForm: { hidden: true } }),
    ),
    // Passed to `acquire` as `--ttl-min`; a turn longer than its lease loses the model slot.
    localModelLeaseMinutes: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 1440 })).pipe(
      Schema.withDecodingDefault(Effect.succeed(180)),
      Schema.annotateKey({ providerSettingsForm: { hidden: true } }),
    ),
    // How long an idle thread keeps its lease, so a queued or follow-up turn reuses the slot.
    localModelReleaseGraceSeconds: Schema.Int.check(
      Schema.isBetween({ minimum: 0, maximum: 3600 }),
    ).pipe(
      Schema.withDecodingDefault(Effect.succeed(120)),
      Schema.annotateKey({ providerSettingsForm: { hidden: true } }),
    ),
    // URL that answers 2xx while the local model server is up (an OpenAI-style server answers
    // `<base>/models`). Empty turns off the periodic check; a refused connection still restarts it.
    localModelHealthUrl: TrimmedString.pipe(
      Schema.withDecodingDefault(Effect.succeed("")),
      Schema.annotateKey({ providerSettingsForm: { hidden: true } }),
    ),
    localModelHealthCheckSeconds: Schema.Int.check(
      Schema.isBetween({ minimum: 5, maximum: 3600 }),
    ).pipe(
      Schema.withDecodingDefault(Effect.succeed(30)),
      Schema.annotateKey({ providerSettingsForm: { hidden: true } }),
    ),
    // One slow answer is not a dead server; restarting a live one would start a second.
    localModelFailedChecksBeforeRestart: Schema.Int.check(
      Schema.isBetween({ minimum: 1, maximum: 20 }),
    ).pipe(
      Schema.withDecodingDefault(Effect.succeed(2)),
      Schema.annotateKey({ providerSettingsForm: { hidden: true } }),
    ),
    // Each restart reloads the model; a server that keeps dying fails the turn instead.
    localModelMaxRestartsPerTurn: Schema.Int.check(
      Schema.isBetween({ minimum: 0, maximum: 10 }),
    ).pipe(
      Schema.withDecodingDefault(Effect.succeed(2)),
      Schema.annotateKey({ providerSettingsForm: { hidden: true } }),
    ),
  },
  {
    order: ["binaryPath", "serverUrl", "serverPassword"],
  },
);
export type OpenCodeSettings = typeof OpenCodeSettings.Type;
