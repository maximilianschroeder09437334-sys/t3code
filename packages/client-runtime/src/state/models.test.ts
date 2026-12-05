import { describe, expect, it } from "vite-plus/test";

import { heldQueueLabel, threadHeldLabel, type ThreadStructureRuntime } from "./models.ts";

const runtime = (status: ThreadStructureRuntime["status"]): ThreadStructureRuntime =>
  ({ status, activeRunId: null }) as ThreadStructureRuntime;

describe("threadHeldLabel", () => {
  it("names a queue of only held runs, never Working", () => {
    expect(heldQueueLabel(0)).toBeNull();
    expect(threadHeldLabel({ heldRunCount: 38, runtime: runtime("completed") })).toBe("Held (38)");
    expect(threadHeldLabel({ heldRunCount: 2, runtime: null })).toBe("Held (2)");
    expect(threadHeldLabel({ heldRunCount: 2, runtime: runtime("idle") })).toBe("Held (2)");
  });

  it("stays out of the way of a live run or an older server", () => {
    for (const status of ["preparing", "queued", "starting", "running", "waiting"] as const) {
      expect(threadHeldLabel({ heldRunCount: 3, runtime: runtime(status) })).toBeNull();
    }
    expect(threadHeldLabel({ runtime: runtime("completed") })).toBeNull();
    expect(threadHeldLabel({ heldRunCount: 0, runtime: runtime("completed") })).toBeNull();
  });
});
