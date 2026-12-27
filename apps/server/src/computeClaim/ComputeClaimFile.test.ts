// oxlint-disable effecttsgo/node-builtin-import -- the test drives real temp files, as the claim tool does.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "@effect/vitest";

import {
  readComputeClaimSnapshot,
  resolveComputeClaimPaths,
  updateHoldFile,
  type ComputeClaimPaths,
} from "./ComputeClaimFile.ts";
import { claimerStopMessage, formatClaimClock, waiterStopMessage } from "./ComputeClaimService.ts";

let dir: string;
let paths: ComputeClaimPaths;
const NOW_MS = 1_800_000_000_000;
const NOW_S = NOW_MS / 1000;

const writeStatus = (status: unknown) =>
  NodeFS.writeFileSync(paths.statusFile, JSON.stringify(status));

beforeEach(() => {
  dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-compute-claim-"));
  paths = {
    statusFile: NodePath.join(dir, "compute-status.json"),
    holdFile: NodePath.join(dir, "compute-hold.json"),
  };
});

afterEach(() => {
  NodeFS.rmSync(dir, { recursive: true, force: true });
});

describe("resolveComputeClaimPaths", () => {
  it("is off for an empty setting and puts the hold file beside the status file", () => {
    expect(resolveComputeClaimPaths({ computeClaimFile: "  " })).toBeNull();
    const resolved = resolveComputeClaimPaths({ computeClaimFile: "~/state/s.json" }, "/home/me");
    expect(NodePath.basename(resolved!.holdFile)).toBe("compute-hold.json");
    expect(NodePath.dirname(resolved!.holdFile)).toBe(NodePath.dirname(resolved!.statusFile));
  });
});

describe("readComputeClaimSnapshot", () => {
  it("reports disabled and missing without throwing", () => {
    expect(readComputeClaimSnapshot(null, NOW_MS).state).toBe("disabled");
    expect(readComputeClaimSnapshot(paths, NOW_MS)).toMatchObject({
      state: "missing",
      claim: null,
    });
  });

  it("reads the live claim and the queue in the claim tool's order", () => {
    writeStatus({
      claims: [
        { owner: "old", what: "gone", eta: NOW_S - 3600, start: NOW_S - 7200 },
        {
          owner: "Pipeline",
          what: "scan",
          thread: "thread-1",
          start: NOW_S - 600,
          eta: NOW_S + 1500,
        },
      ],
      queue: [
        {
          owner: "late",
          what: "b",
          thread: "thread-3",
          priority: 0,
          since: NOW_S - 100,
          seen: NOW_S - 10,
          eta_min: 5,
        },
        {
          owner: "first",
          what: "a",
          thread: "thread-2",
          priority: 1,
          since: NOW_S - 50,
          seen: NOW_S - 5,
          eta_min: 20,
        },
        {
          owner: "stale",
          what: "c",
          priority: 9,
          since: NOW_S - 5000,
          seen: NOW_S - 5000,
          eta_min: 1,
        },
      ],
    });
    const snapshot = readComputeClaimSnapshot(paths, NOW_MS);
    expect(snapshot.state).toBe("ok");
    expect(snapshot.claim).toEqual({
      owner: "Pipeline",
      what: "scan",
      threadId: "thread-1",
      startedAt: (NOW_S - 600) * 1000,
      etaAt: (NOW_S + 1500) * 1000,
    });
    expect(snapshot.queue.map((waiter) => waiter.owner)).toEqual(["first", "late"]);
    expect(snapshot.queue[0]).toMatchObject({ threadId: "thread-2", etaMinutes: 20 });
  });

  it("keeps concurrent jobs, only reports valid progress and never exposes control tokens", () => {
    const base = { start: NOW_S - 20, eta: NOW_S + 50, nonce: "private" };
    writeStatus({
      claims: [
        { ...base, thread: "a", kind: "cpu", progress: 0 },
        { ...base, thread: "b", need_vram_gb: 3.5, progress: 64 },
        { ...base, thread: "c", progress: 101, need_vram_gb: -1 },
        { ...base, thread: "expired", eta: NOW_S - 3600 },
      ],
    });
    const result = readComputeClaimSnapshot(paths, NOW_MS);
    expect(result.claims).toMatchObject([
      { threadId: "a", kind: "cpu", progress: 0 },
      { threadId: "b", vramGb: 3.5, progress: 64 },
      { threadId: "c" },
    ]);
    expect(result.claims?.[2]).not.toHaveProperty("progress");
    expect(result.claims?.[2]).not.toHaveProperty("vramGb");
    expect(JSON.stringify(result)).not.toContain("private");
  });

  it("keeps a lapsed claim for the claim tool's grace period only", () => {
    writeStatus({ claims: [{ owner: "x", what: "w", eta: NOW_S - 300, start: NOW_S - 900 }] });
    expect(readComputeClaimSnapshot(paths, NOW_MS).claim?.owner).toBe("x");
    writeStatus({ claims: [{ owner: "x", what: "w", eta: NOW_S - 900, start: NOW_S - 1500 }] });
    expect(readComputeClaimSnapshot(paths, NOW_MS).claim).toBeNull();
  });
});

describe("hold file", () => {
  it("round-trips a Stop and the gaming window, and drops them once they lapse", () => {
    writeStatus({ claims: [] });
    updateHoldFile(paths, {
      stop: { mode: "after-save-point", requestedMs: NOW_MS, holdUntilMs: NOW_MS + 1_800_000 },
    });
    updateHoldFile(paths, { gaming: { enabled: true, untilMs: NOW_MS + 3_600_000 } });
    const raw = JSON.parse(NodeFS.readFileSync(paths.holdFile, "utf8"));
    expect(raw).toEqual({
      version: 1,
      stop: {
        mode: "after-save-point",
        requested_at: NOW_S,
        hold_until: NOW_S + 1800,
      },
      gaming: { enabled: true, until: NOW_S + 3600 },
    });
    expect(readComputeClaimSnapshot(paths, NOW_MS)).toMatchObject({
      gaming: { enabled: true, until: NOW_MS + 3_600_000 },
      stopRequest: { mode: "after-save-point", holdUntil: NOW_MS + 1_800_000 },
    });
    const later = readComputeClaimSnapshot(paths, NOW_MS + 7_200_000);
    expect(later.gaming).toEqual({ enabled: false, until: null });
    expect(later.stopRequest).toBeNull();
  });

  it("holds the gaming window with no end until it is switched off", () => {
    updateHoldFile(paths, { gaming: { enabled: true, untilMs: null } });
    expect(readComputeClaimSnapshot(paths, NOW_MS).gaming).toEqual({ enabled: true, until: null });
    updateHoldFile(paths, { gaming: { enabled: false, untilMs: null } });
    expect(readComputeClaimSnapshot(paths, NOW_MS).gaming.enabled).toBe(false);
  });

  it("refuses to write while the feature is off", () => {
    expect(() => updateHoldFile(null, { gaming: { enabled: true, untilMs: null } })).toThrow();
  });
});

describe("stop messages", () => {
  it("tell the claimer what to do and every thread when it may start again, in AM/PM", () => {
    const holdUntil = NOW_MS;
    expect(formatClaimClock(holdUntil)).toMatch(/^\d{1,2}:\d{2} (AM|PM)$/);
    expect(claimerStopMessage({ mode: "now", what: "scan", holdUntil })).toContain(
      "Stop that run right away",
    );
    expect(claimerStopMessage({ mode: "after-save-point", what: "scan", holdUntil })).toContain(
      "next save point",
    );
    expect(waiterStopMessage({ holder: "Pipeline", holdUntil })).toContain(
      formatClaimClock(holdUntil),
    );
  });
});
