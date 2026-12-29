// oxlint-disable effecttsgo/node-builtin-import -- synchronous Node builtin outside an Effect context
import { it, expect, describe } from "@effect/vitest";
import * as NodeCrypto from "node:crypto";
import * as NodePath from "node:path";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as TestClock from "effect/testing/TestClock";

import { ProjectId } from "@t3tools/contracts";
import * as ServerConfig from "../config.ts";
import * as HookRegistry from "./HookRegistry.ts";
import * as HookScriptRunner from "./HookScriptRunner.ts";

const layerTest = HookRegistry.layer.pipe(
  Layer.provide(HookScriptRunner.layer),
  Layer.provideMerge(
    ServerConfig.ServerConfig.layerTest(process.cwd(), { prefix: "t3-hooks-test-" }),
  ),
  Layer.provideMerge(NodeServices.layer),
);

it("keeps new hook events out of responses to older clients", () => {
  const base = {
    id: "old",
    projectId: ProjectId.make("compatibility"),
    name: "old",
    event: "turn_end" as const,
    script: "",
    scriptSha256: "0".repeat(64),
    status: "draft" as const,
    enabled: false,
    createdAt: 0,
  };
  const browser = { ...base, id: "browser", event: "before_browser_action" as const };
  expect(HookRegistry.hooksVisibleToClient([base, browser])).toEqual([base]);
  expect(
    HookRegistry.hooksVisibleToClient([base, browser], ["turn_end", "before_browser_action"]),
  ).toEqual([base, browser]);
});

describe("HookRegistry", () => {
  it.layer(layerTest, { excludeTestServices: true })("draft and approval lifecycle", (it) => {
    it.effect("removes only the exact disabled version and keeps a recovery copy", () =>
      Effect.gen(function* () {
        const registry = yield* HookRegistry.HookRegistry;
        const config = yield* ServerConfig.ServerConfig;
        const fs = yield* FileSystem.FileSystem;
        const projectId = ProjectId.make("remove-hook-owner");
        const draft = yield* registry.createDraft({
          projectId,
          scope: "all-projects",
          name: "Retired guard",
          event: "turn_end",
          script: 'return { decision: "allow" };',
        });
        yield* registry.approve({
          projectId,
          hookId: draft.id,
          reviewedSha256: draft.scriptSha256,
          reviewedEvent: draft.event,
          reviewedScope: "all-projects",
        });
        const input = { projectId, hookId: draft.id, expectedSha256: draft.scriptSha256 };
        expect((yield* registry.remove(input).pipe(Effect.flip)).reason).toBe("still-enabled");
        yield* registry.setEnabled({ projectId, hookId: draft.id, enabled: false });
        expect(
          (yield* registry.remove({ ...input, expectedSha256: "0".repeat(64) }).pipe(Effect.flip))
            .reason,
        ).toBe("approval-mismatch");
        yield* registry.remove(input);
        expect(
          (yield* registry.list(ProjectId.make("other-project"))).some(
            (hook) => hook.id === draft.id,
          ),
        ).toBe(false);
        const removed = yield* fs.readDirectory(NodePath.join(config.stateDir, "hooks", "removed"));
        expect(removed).toHaveLength(1);
        const backup = JSON.parse(
          yield* fs.readFileString(NodePath.join(config.stateDir, "hooks", "removed", removed[0]!)),
        );
        expect(backup.hooks[0]).toMatchObject({
          id: draft.id,
          enabled: false,
          scriptSha256: draft.scriptSha256,
        });
        const unusedDraft = yield* registry.createDraft({
          projectId,
          name: "Unused draft",
          event: "turn_end",
          script: draft.script,
        });
        yield* registry.remove({
          projectId,
          hookId: unusedDraft.id,
          expectedSha256: unusedDraft.scriptSha256,
        });
        expect((yield* registry.list(projectId)).some((hook) => hook.id === unusedDraft.id)).toBe(
          false,
        );
      }),
    );
    it.effect("blocks an active hook whose stored script no longer matches its approved hash", () =>
      Effect.gen(function* () {
        const registry = yield* HookRegistry.HookRegistry;
        const config = yield* ServerConfig.ServerConfig;
        const fs = yield* FileSystem.FileSystem;
        const projectId = ProjectId.make("tampered-hook-project");
        const draft = yield* registry.createDraft({
          projectId,
          name: "Review integrity",
          event: "turn_end",
          script: 'return { decision: "allow" };',
        });
        yield* registry.approve({
          projectId,
          hookId: draft.id,
          reviewedSha256: draft.scriptSha256,
        });
        const registryFile = NodePath.join(
          config.stateDir,
          "hooks",
          "projects",
          NodeCrypto.createHash("sha256").update(projectId).digest("hex") + ".json",
        );
        const raw = yield* fs.readFileString(registryFile);
        const state = JSON.parse(raw) as { hooks: Array<{ script: string; event: string }> };
        state.hooks[0]!.script = 'return { decision: "allow", message: "changed" };';
        yield* fs.writeFileString(registryFile, JSON.stringify(state));
        const result = yield* registry.runEvent({ projectId, event: "turn_end", payload: {} });
        expect(result.allowed).toBe(false);
        expect(result.messages[0]).toContain("approved script");
        state.hooks[0]!.script = draft.script;
        state.hooks[0]!.event = "before_file_write";
        yield* fs.writeFileString(registryFile, JSON.stringify(state));
        const changedEvent = yield* registry.runEvent({
          projectId,
          event: "before_file_write",
          payload: {},
        });
        expect(changedEvent.allowed).toBe(false);
      }),
    );
    it.effect("runs an approved shared hook in existing and future projects", () =>
      Effect.gen(function* () {
        const registry = yield* HookRegistry.HookRegistry;
        const author = ProjectId.make("shared-hook-author");
        const other = ProjectId.make("shared-hook-future-project");
        const draft = yield* registry.createDraft({
          projectId: author,
          scope: "all-projects",
          name: "Shared guard",
          event: "before_file_write",
          script: 'return { decision: "block", message: "Shared guard" };',
        });
        expect(draft.scope).toBe("all-projects");
        expect((yield* registry.list(other)).map((hook) => hook.id)).toContain(draft.id);
        expect(
          (yield* registry.runEvent({ projectId: other, event: "before_file_write", payload: {} }))
            .allowed,
        ).toBe(true);
        const edited = yield* registry.updateDraft({
          projectId: other,
          hookId: draft.id,
          script: 'return { decision: "block", message: "Shared guard updated" };',
        });
        const stale = yield* registry
          .approve({
            projectId: author,
            hookId: draft.id,
            reviewedSha256: draft.scriptSha256,
          })
          .pipe(Effect.flip);
        expect(stale.reason).toBe("approval-mismatch");
        const missingScope = yield* registry
          .approve({ projectId: other, hookId: draft.id, reviewedSha256: edited.scriptSha256 })
          .pipe(Effect.flip);
        expect(missingScope.reason).toBe("approval-mismatch");
        const wrongEvent = yield* registry
          .approve({
            projectId: other,
            hookId: draft.id,
            reviewedSha256: edited.scriptSha256,
            reviewedEvent: "turn_end",
            reviewedScope: "all-projects",
          })
          .pipe(Effect.flip);
        expect(wrongEvent.reason).toBe("approval-mismatch");
        yield* registry.approve({
          projectId: other,
          hookId: draft.id,
          reviewedSha256: edited.scriptSha256,
          reviewedEvent: "before_file_write",
          reviewedScope: "all-projects",
        });
        expect(
          yield* registry.runEvent({ projectId: other, event: "before_file_write", payload: {} }),
        ).toEqual({ allowed: false, messages: ["Shared guard updated"] });
        expect(
          yield* registry.runEvent({ projectId: author, event: "before_file_write", payload: {} }),
        ).toEqual({ allowed: false, messages: ["Shared guard updated"] });
        yield* registry.setEnabled({ projectId: other, hookId: draft.id, enabled: false });
        expect(
          (yield* registry.runEvent({ projectId: author, event: "before_file_write", payload: {} }))
            .allowed,
        ).toBe(true);
      }),
    );
    it.effect("runs only a draft whose exact script hash was approved", () =>
      Effect.gen(function* () {
        const registry = yield* HookRegistry.HookRegistry;
        const projectId = ProjectId.make("hook-project-a");
        const draft = yield* registry.createDraft({
          projectId,
          name: "Guard file writes",
          event: "before_file_write",
          script:
            'if (input.payload.path === "protected.txt") return { decision: "block", message: "Protected path" }; return { decision: "allow" };',
        });
        const pending = yield* registry.runEvent({
          projectId,
          event: "before_file_write",
          payload: { path: "protected.txt" },
        });
        expect(pending.allowed).toBe(true);
        const simulation = yield* registry.simulate({
          event: draft.event,
          script: draft.script,
          payload: { path: "protected.txt" },
        });
        expect(simulation).toEqual({
          scriptSha256: draft.scriptSha256,
          decision: { decision: "block", message: "Protected path" },
        });
        expect(
          (yield* registry.simulate({
            event: draft.event,
            script: draft.script,
            payload: { path: "ordinary.txt" },
          })).decision.decision,
        ).toBe("allow");
        const stillInactive = (yield* registry.list(projectId)).find(
          (hook) => hook.id === draft.id,
        );
        expect(stillInactive?.status).toBe("draft");
        expect(stillInactive?.enabled).toBe(false);

        const approved = yield* registry.approve({
          projectId,
          hookId: draft.id,
          reviewedSha256: draft.scriptSha256,
        });
        expect(approved.status).toBe("active");
        const blocked = yield* registry.runEvent({
          projectId,
          event: "before_file_write",
          payload: { path: "protected.txt" },
        });
        expect(blocked).toEqual({ allowed: false, messages: ["Protected path"] });
      }),
    );

    it.effect("rejects approval if the reviewed source hash is stale", () =>
      Effect.gen(function* () {
        const registry = yield* HookRegistry.HookRegistry;
        const projectId = ProjectId.make("hook-project-b");
        const draft = yield* registry.createDraft({
          projectId,
          name: "Review me",
          event: "turn_end",
          script: 'return { decision: "allow" };',
        });
        const error = yield* registry
          .approve({
            projectId,
            hookId: draft.id,
            reviewedSha256: "0".repeat(64),
          })
          .pipe(Effect.flip);
        expect(error.reason).toBe("approval-mismatch");
      }),
    );

    it.effect("approves the existing T3 pre-push event", () =>
      Effect.gen(function* () {
        const registry = yield* HookRegistry.HookRegistry;
        const projectId = ProjectId.make("hook-pre-push-event");
        const draft = yield* registry.createDraft({
          projectId,
          name: "Pre-push guard",
          event: "before_github_push",
          script: 'return { decision: "block" };',
        });
        const approved = yield* registry.approve({
          projectId,
          hookId: draft.id,
          reviewedSha256: draft.scriptSha256,
        });
        expect(approved.status).toBe("active");
      }),
    );

    it.effect("allows editing a draft and approves only the edited hash", () =>
      Effect.gen(function* () {
        const registry = yield* HookRegistry.HookRegistry;
        const projectId = ProjectId.make("hook-project-edit");
        const draft = yield* registry.createDraft({
          projectId,
          name: "Editable draft",
          event: "before_file_write",
          script: 'return { decision: "allow" };',
        });
        const editedScript = 'return { decision: "block", message: "Edited" };';
        const updated = yield* registry.updateDraft({
          projectId,
          hookId: draft.id,
          script: editedScript,
        });

        expect(updated.status).toBe("draft");
        expect(updated.script).toBe(editedScript);
        expect(updated.scriptSha256).not.toBe(draft.scriptSha256);
        const staleApproval = yield* registry
          .approve({ projectId, hookId: draft.id, reviewedSha256: draft.scriptSha256 })
          .pipe(Effect.flip);
        expect(staleApproval.reason).toBe("approval-mismatch");

        yield* registry.approve({
          projectId,
          hookId: draft.id,
          reviewedSha256: updated.scriptSha256,
        });
        const result = yield* registry.runEvent({
          projectId,
          event: "before_file_write",
          payload: {},
        });
        expect(result).toEqual({ allowed: false, messages: ["Edited"] });
      }),
    );

    it.effect("does not accept a script result that names itself skipped", () =>
      Effect.gen(function* () {
        const registry = yield* HookRegistry.HookRegistry;
        const projectId = ProjectId.make("hook-project-skipped");
        const draft = yield* registry.createDraft({
          projectId,
          name: "Fake skip",
          event: "before_file_write",
          script: 'return "skipped";',
        });
        yield* registry.approve({
          projectId,
          hookId: draft.id,
          reviewedSha256: draft.scriptSha256,
        });
        const result = yield* registry.runEvent({
          projectId,
          event: "before_file_write",
          payload: {},
        });
        expect(result.allowed).toBe(false);
      }),
    );

    it.effect("fails closed on invalid script decisions", () =>
      Effect.gen(function* () {
        const registry = yield* HookRegistry.HookRegistry;
        const projectId = ProjectId.make("hook-project-c");
        const draft = yield* registry.createDraft({
          projectId,
          name: "Invalid result",
          event: "turn_end",
          script: 'return { decision: "maybe" };',
        });
        yield* registry.approve({
          projectId,
          hookId: draft.id,
          reviewedSha256: draft.scriptSha256,
        });
        const result = yield* registry.runEvent({ projectId, event: "turn_end", payload: {} });
        expect(result.allowed).toBe(false);
      }),
    );

    it.effect(
      "combines continuation and staged-install requests but lets any blocking hook win",
      () =>
        Effect.gen(function* () {
          const registry = yield* HookRegistry.HookRegistry;
          const projectId = ProjectId.make("hook-continuation-composition");
          for (const [name, script] of [
            ["Install", 'return { decision: "allow", action: "install-staged-files" };'],
            ["Continue", 'return { decision: "allow", continueWork: true };'],
          ]) {
            const draft = yield* registry.createDraft({
              projectId,
              name: name!,
              event: "turn_end",
              script: script!,
            });
            yield* registry.approve({
              projectId,
              hookId: draft.id,
              reviewedSha256: draft.scriptSha256,
            });
          }
          expect(yield* registry.runEvent({ projectId, event: "turn_end", payload: {} })).toEqual({
            allowed: true,
            messages: [],
            action: "install-staged-files",
            continueWork: true,
          });
          const block = yield* registry.createDraft({
            projectId,
            name: "Stop",
            event: "turn_end",
            script: 'return { decision: "block", message: "No" };',
          });
          yield* registry.approve({
            projectId,
            hookId: block.id,
            reviewedSha256: block.scriptSha256,
          });
          expect(
            (yield* registry.runEvent({ projectId, event: "turn_end", payload: {} })).allowed,
          ).toBe(false);
        }),
    );

    it.effect("requests continuation only for a Codex-owned first step", () =>
      Effect.gen(function* () {
        const registry = yield* HookRegistry.HookRegistry;
        const projectId = ProjectId.make("hook-continuation-condition");
        const draft = yield* registry.createDraft({
          projectId,
          name: "Continue Codex-owned work",
          event: "turn_end",
          script:
            'if (input.payload?.firstNextStepOwner === "codex") return { decision: "allow", continueWork: true }; return { decision: "allow" };',
        });
        yield* registry.approve({
          projectId,
          hookId: draft.id,
          reviewedSha256: draft.scriptSha256,
        });
        expect(
          yield* registry.runEvent({
            projectId,
            event: "turn_end",
            payload: { firstNextStepOwner: "codex" },
          }),
        ).toEqual({ allowed: true, messages: [], continueWork: true });
        expect(
          yield* registry.runEvent({
            projectId,
            event: "turn_end",
            payload: { firstNextStepOwner: "maxi" },
          }),
        ).toEqual({ allowed: true, messages: [] });
      }),
    );

    it.effect("executes an approved browser recovery guard only for its event", () =>
      Effect.gen(function* () {
        const registry = yield* HookRegistry.HookRegistry;
        const projectId = ProjectId.make("browser-recovery-hook");
        const draft = yield* registry.createDraft({
          projectId,
          name: "Browser recovery",
          event: "before_browser_action",
          script:
            'if (input.payload?.recoveryRequired && (!input.payload.statusChecked || !input.payload.snapshotChecked)) return { decision: "block", message: "Inspect status and snapshot first." }; return { decision: "allow" };',
        });
        yield* registry.approve({
          projectId,
          hookId: draft.id,
          reviewedSha256: draft.scriptSha256,
        });
        expect(
          (yield* registry.runEvent({
            projectId,
            event: "before_browser_action",
            payload: { recoveryRequired: true, statusChecked: true, snapshotChecked: false },
          })).allowed,
        ).toBe(false);
        expect(
          (yield* registry.runEvent({
            projectId,
            event: "before_browser_action",
            payload: { recoveryRequired: true, statusChecked: true, snapshotChecked: true },
          })).allowed,
        ).toBe(true);
        expect(
          (yield* registry.runEvent({ projectId, event: "turn_end", payload: {} })).allowed,
        ).toBe(true);
      }),
    );

    it.effect("preserves the managed-worktree enforcement selected by an active start hook", () =>
      Effect.gen(function* () {
        const registry = yield* HookRegistry.HookRegistry;
        const projectId = ProjectId.make("hook-managed-worktree");
        const draft = yield* registry.createDraft({
          projectId,
          name: "Keep provider writes in its managed worktree",
          event: "before_provider_turn_start",
          script: 'return { decision: "allow", enforcement: "managed-worktree" };',
        });
        yield* registry.approve({
          projectId,
          hookId: draft.id,
          reviewedSha256: draft.scriptSha256,
        });

        const result = yield* registry.runEvent({
          projectId,
          event: "before_provider_turn_start",
          payload: { hasManagedWorktree: true },
        });
        expect(result).toEqual({
          allowed: true,
          messages: [],
          enforcement: "managed-worktree",
        });
      }),
    );

    it.effect("lets a user disable an active hook", () =>
      Effect.gen(function* () {
        const registry = yield* HookRegistry.HookRegistry;
        const projectId = ProjectId.make("hook-project-d");
        const draft = yield* registry.createDraft({
          projectId,
          name: "Toggle",
          event: "turn_end",
          script: 'return { decision: "block" };',
        });
        yield* registry.approve({
          projectId,
          hookId: draft.id,
          reviewedSha256: draft.scriptSha256,
        });
        yield* registry.setEnabled({ projectId, hookId: draft.id, enabled: false });
        const result = yield* registry.runEvent({ projectId, event: "turn_end", payload: {} });
        expect(result.allowed).toBe(true);
      }),
    );
  });
});

describe("slow hook starts", () => {
  type RunInput = Parameters<HookScriptRunner.HookScriptRunner["Service"]["run"]>[0];
  const setup = Effect.fn("setupSlowHook")(function* (
    event: "turn_end" | "before_file_write",
    outcomes: ReadonlyArray<
      HookScriptRunner.HookScriptRunnerError["reason"] | Record<string, string | boolean>
    >,
    hookCount = 1,
    elapsedMs: ReadonlyArray<number> = [],
  ) {
    const calls: Array<RunInput> = [];
    const runner = Layer.succeed(
      HookScriptRunner.HookScriptRunner,
      HookScriptRunner.HookScriptRunner.of({
        run: (input) =>
          Effect.gen(function* () {
            const outcome = outcomes[calls.length] ?? { decision: "allow" };
            const elapsed = elapsedMs[calls.length] ?? 0;
            calls.push(input);
            yield* TestClock.adjust(elapsed);
            return typeof outcome === "string"
              ? yield* new HookScriptRunner.HookScriptRunnerError({ reason: outcome })
              : outcome;
          }),
      }),
    );
    const layer = HookRegistry.layer.pipe(
      Layer.provide(runner),
      Layer.provideMerge(
        ServerConfig.ServerConfig.layerTest(process.cwd(), { prefix: "t3-hooks-slow-" }),
      ),
      Layer.provideMerge(NodeServices.layer),
    );
    const result = yield* Effect.gen(function* () {
      const registry = yield* HookRegistry.HookRegistry;
      const projectId = ProjectId.make("slow-hook");
      for (let index = 0; index < hookCount; index += 1) {
        const draft = yield* registry.createDraft({
          projectId,
          name: `Report format ${index + 1}`,
          event,
          script: 'return { decision: "allow" };',
        });
        yield* registry.approve({
          projectId,
          hookId: draft.id,
          reviewedSha256: draft.scriptSha256,
        });
      }
      return yield* registry.runEvent({ projectId, event, payload: {} });
    }).pipe(Effect.provide(layer));
    return { result, calls };
  });

  it.effect("tries a turn-end check that did not start once more with a longer limit", () =>
    Effect.gen(function* () {
      const { result, calls } = yield* setup("turn_end", [
        "start-timed-out",
        { decision: "block", message: "Fix the report." },
      ]);
      expect(calls.map((call) => call.timeoutMs)).toEqual([undefined, 20_000]);
      expect(result).toEqual({ allowed: false, messages: ["Fix the report."] });
    }),
  );

  it.effect("keeps a finished turn when its check fails to start twice, and logs the skip", () =>
    Effect.gen(function* () {
      const warnings: Array<unknown> = [];
      const { result, calls } = yield* setup("turn_end", [
        "start-timed-out",
        "start-timed-out",
      ]).pipe(
        Effect.provide(
          Logger.layer(
            [
              Logger.make(({ logLevel, message }) => {
                if (logLevel === "Warn") warnings.push(message);
              }),
            ],
            { mergeWithExisting: false },
          ),
        ),
      );
      expect(calls).toHaveLength(2);
      expect(result).toEqual({
        allowed: true,
        messages: [
          'The check "Report format 1" did not start in time and was skipped. It did not check this reply.',
        ],
        skippedChecks: ["Report format 1"],
      });
      expect(warnings).toEqual([
        [
          "Turn-end check skipped because its script did not start",
          {
            projectId: "slow-hook",
            hookId: expect.any(String),
            hookName: "Report format 1",
            event: "turn_end",
          },
        ],
      ]);
    }),
  );

  it.effect("installs and continues nothing after a skipped turn-end check", () =>
    Effect.gen(function* () {
      const { result } = yield* setup(
        "turn_end",
        [
          { decision: "allow", action: "install-staged-files", continueWork: true },
          "start-timed-out",
          "start-timed-out",
        ],
        2,
      );
      expect(result.allowed).toBe(true);
      expect(result.action).toBeUndefined();
      expect(result.continueWork).toBeUndefined();
    }),
  );

  it.effect("lets a later check still block after an earlier one was skipped", () =>
    Effect.gen(function* () {
      const { result } = yield* setup(
        "turn_end",
        ["start-timed-out", "start-timed-out", { decision: "block", message: "Stop." }],
        2,
      );
      expect(result.allowed).toBe(false);
      expect(result.messages.at(-1)).toBe("Stop.");
    }),
  );

  it.effect("shares one second-try limit between all checks of a turn end", () =>
    Effect.gen(function* () {
      const { result, calls } = yield* setup(
        "turn_end",
        ["start-timed-out", "start-timed-out", "start-timed-out", "start-timed-out"],
        3,
        [5_000, 20_000, 5_000, 5_000],
      );
      expect(calls.map((call) => call.timeoutMs)).toEqual([
        undefined,
        20_000,
        undefined,
        undefined,
      ]);
      expect(result.allowed).toBe(true);
      expect(result.skippedChecks).toEqual([
        "Report format 1",
        "Report format 2",
        "Report format 3",
      ]);
    }),
  );

  it.effect("gives a later check only the time an earlier second try left", () =>
    Effect.gen(function* () {
      const allow = { decision: "allow" };
      const { result, calls } = yield* setup(
        "turn_end",
        ["start-timed-out", allow, "start-timed-out", allow, "start-timed-out"],
        3,
        [5_000, 3_000, 5_000, 13_000, 5_000],
      );
      // The last check finds 4 s left. That is less than the normal limit, so it could cut off a
      // healthy script that did start and would then block the run.
      expect(calls.map((call) => call.timeoutMs)).toEqual([
        undefined,
        20_000,
        undefined,
        17_000,
        undefined,
      ]);
      expect(result.skippedChecks).toEqual(["Report format 3"]);
    }),
  );

  it.effect("blocks a turn whose check breaks instead of running slowly", () =>
    Effect.gen(function* () {
      const { result, calls } = yield* setup("turn_end", ["failed"]);
      expect(calls).toHaveLength(1);
      expect(result.allowed).toBe(false);
    }),
  );

  it.effect("blocks a turn whose check started and then hung", () =>
    Effect.gen(function* () {
      const first = yield* setup("turn_end", ["timed-out"]);
      expect(first.calls).toHaveLength(1);
      expect(first.result.allowed).toBe(false);
      const second = yield* setup("turn_end", ["start-timed-out", "timed-out"]);
      expect(second.calls).toHaveLength(2);
      expect(second.result.allowed).toBe(false);
    }),
  );

  it.effect("blocks other events at the first slow start", () =>
    Effect.gen(function* () {
      const { result, calls } = yield* setup("before_file_write", ["start-timed-out"]);
      expect(calls).toHaveLength(1);
      expect(result.allowed).toBe(false);
    }),
  );
});
