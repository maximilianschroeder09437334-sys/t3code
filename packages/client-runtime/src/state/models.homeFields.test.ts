import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2ThreadShell } from "@t3tools/contracts/orchestrationV2";
import { describe, expect, it } from "vite-plus/test";
import { presentThreadShell } from "./models.ts";
import { v2ThreadShell } from "./orchestrationV2TestFixtures.ts";

const env = EnvironmentId.make("env-home");

describe("presentThreadShell home fields", () => {
  it("keeps every server-derived home* field", () => {
    const home = {
      homeFirstNextStep: "Maxi: review the fix.",
      homeNeedsYou: true,
      homeAskText: "review the fix.",
      homeDoneText: "All done.",
      homeHandedOff: true,
      homeDashboardSection: "needs",
      homeAutoWaitActive: true,
      homeAutoWaitCycle: true,
      homeWaitingCount: 3,
      homeWaitingOn: {
        title: "Target",
        environmentId: env,
        threadId: ThreadId.make("target"),
      },
    } satisfies Partial<OrchestrationV2ThreadShell>;
    const presented = presentThreadShell(env, { ...v2ThreadShell, ...home });
    expect(presented).toMatchObject(home);
  });

  it("leaves home* absent for servers that do not send them", () => {
    const presented = presentThreadShell(env, v2ThreadShell);
    expect(Object.keys(presented).filter((key) => key.startsWith("home"))).toEqual([]);
  });
});
