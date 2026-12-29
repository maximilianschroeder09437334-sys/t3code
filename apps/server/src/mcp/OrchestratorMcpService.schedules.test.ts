import { expect, it } from "@effect/vitest";
import { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { AgentRules } from "@t3tools/provider-core/server/AgentRules";
import * as Effect from "effect/Effect";

import * as McpToolkitSupport from "../../testkit/McpToolkitSupport.ts";
import { descriptorOf } from "../peer/PeerLinks.testkit.ts";
import * as Schedules from "../scheduledTasks/ScheduledTaskService.ts";
import type { McpInvocationScope } from "./McpInvocationContext.ts";
import * as Mcp from "./OrchestratorMcpService.ts";

const environment = descriptorOf("schedule-test", "Schedule test");

const layerCore = McpToolkitSupport.makeMcpTestBaseLayer({
  prefix: "t3-mcp-schedules-test-",
  name: "mcp-schedules-test",
  environmentDescriptor: environment,
});

const client: McpInvocationScope = {
  environmentId: EnvironmentId.make("schedule-test"),
  requestNamespace: "client",
  thread: undefined,
  client: { sessionId: "client", label: "Test", access: "full-access" },
  capabilities: new Set(["orchestration"]),
  issuedAt: 1,
};

const fixture = Effect.gen(function* () {
  const schedules = yield* Schedules.ScheduledTaskService;
  const { task } = yield* schedules.upsert({
    title: "Scheduled review",
    prompt: "Review",
    projectId: ProjectId.make("project"),
    schedule: { type: "interval", everyMs: 60_000 },
    enabled: true,
    workspaceStrategy: { type: "root" },
    modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "test" },
    runtimeMode: "full-access",
    interactionMode: "default",
  });
  return { schedules, id: task.id };
});

it.effect("an MCP edit cannot recreate a concurrently deleted schedule", () =>
  Effect.gen(function* () {
    const { schedules, id } = yield* fixture;
    const editing = Schedules.ScheduledTaskService.of({
      ...schedules,
      list: () => schedules.list().pipe(Effect.tap(() => schedules.delete({ id }))),
    });
    const result = yield* Mcp.OrchestratorMcpService.pipe(
      Effect.flatMap((mcp) =>
        mcp.updateScheduledTask(client, { scheduledTaskId: id, enabled: false }),
      ),
      Effect.provide(Mcp.layer),
      Effect.provideService(Schedules.ScheduledTaskService, editing),
      Effect.result,
    );
    expect((yield* schedules.list()).tasks).toEqual([]);
    expect(result._tag).toBe("Failure");
  }).pipe(Effect.provide(layerCore)),
);

it.effect("asks the agent rules when an agent writes a schedule, not when it renames one", () =>
  Effect.gen(function* () {
    const { schedules, id } = yield* fixture;
    const asked: Array<ReadonlyArray<string | undefined>> = [];
    yield* Effect.gen(function* () {
      const mcp = yield* Mcp.OrchestratorMcpService;
      const update = (input: { readonly title?: string; readonly prompt?: string }) =>
        Effect.result(mcp.updateScheduledTask(client, { scheduledTaskId: id, ...input }));
      expect((yield* update({ title: "New name" }))._tag).toBe("Success");
      expect(asked).toEqual([]);
      const refused = yield* update({ prompt: "Build it" });
      expect(refused._tag === "Failure" && refused.failure.message).toBe("add the line");
      expect((yield* schedules.list()).tasks[0]?.prompt).toBe("Review");
      expect((yield* update({ prompt: "PLANS ONLY: think" }))._tag).toBe("Success");
      expect(asked).toEqual([["Build it"], ["PLANS ONLY: think"]]);
      // Its source says who wrote the prompt, which is what each run asks about.
      const written = (yield* schedules.list()).tasks[0]!;
      expect(written.creationSource).toBe("mcp");
      const saveAsPerson = (prompt: string) =>
        schedules
          .upsert({ ...written, prompt, creationSource: "web" })
          .pipe(Effect.map(({ task }) => task.creationSource));
      expect(yield* saveAsPerson(written.prompt)).toBe("mcp");
      expect(yield* saveAsPerson("Written by a person")).toBe("web");
    }).pipe(
      Effect.provide(Mcp.layer),
      Effect.provideService(AgentRules, {
        gameRuleEnabled: Effect.succeed(false),
        refuseCommand: () => Effect.succeed(null),
        refuseLaunch: ({ texts }) =>
          Effect.sync(() => {
            asked.push(texts);
            return texts.some((text) => text?.includes("PLANS ONLY")) ? null : "add the line";
          }),
      }),
    );
  }).pipe(Effect.provide(layerCore)),
);
