import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import { describe, expect, it } from "@effect/vitest";
import { ThreadId } from "@t3tools/contracts/baseSchemas";
import { defaults } from "./SafeUpdateConfig.ts";
import type { SafeUpdateIntent, WatchdogStatus } from "./SafeUpdateIntent.ts";
import { safeUpdateStatusOf } from "./SafeUpdateStatus.ts";

const NOW = Date.parse("2026-12-05T12:00:00.000Z");
const atMs = (millis: number) => DateTime.formatIso(DateTime.makeUnsafe(millis));
const at = (minutes: number) => atMs(NOW + minutes * 60_000);

const intent = (overrides: Partial<SafeUpdateIntent>): SafeUpdateIntent => ({
  version: 2,
  id: "u1",
  revision: 1,
  ownerBoot: "boot",
  createdAt: at(-5),
  updatedAt: at(0),
  issuingThreadId: ThreadId.make("thread-1"),
  issuerTitle: "Issuer",
  installerPath: "C:/installer.exe",
  sha256: "0".repeat(64),
  targetVersion: "0.1.9-nightly.35",
  fromVersion: "0.1.9-nightly.34",
  installDir: "C:/T3",
  phase: "queued",
  threads: [],
  ...overrides,
});

const watchdog = (phase: WatchdogStatus["phase"], id = "u1"): Option.Option<WatchdogStatus> =>
  Option.some({
    id,
    phase,
    outcome: "pending",
    targetVersion: "0.1.9-nightly.35",
    message: "",
    updatedAt: at(0),
  });

const map = (
  overrides: Partial<SafeUpdateIntent>,
  status: Option.Option<WatchdogStatus> = Option.none(),
) =>
  safeUpdateStatusOf({ intent: intent(overrides), watchdog: status, nowMs: NOW, limits: defaults });

describe("safeUpdateStatusOf", () => {
  it("is preparing without an estimate until a save point is known", () => {
    expect(map({ phase: "queued" })).toEqual({
      phase: "preparing",
      targetVersion: "0.1.9-nightly.35",
      etaSeconds: null,
    });
    expect(map({ phase: "collecting_eta" })?.etaSeconds).toBeNull();
  });

  it("lists the asked threads with their answers and estimates the restart from them", () => {
    const thread = (id: string, title: string, eta?: { minutes: number; ready: boolean }) => ({
      threadId: ThreadId.make(id),
      title,
      lastRunId: null,
      lastActivityAt: null,
      phase: "involved" as const,
      ...(eta === undefined
        ? {}
        : { eta: { ...eta, savePoint: "tests green", reportedAt: at(-1) } }),
    });
    const threads = [
      thread("t1", "Build", { minutes: 0, ready: true }),
      thread("t2", "Review", { minutes: 11, ready: false }),
      thread("t3", "Docs"),
      { ...thread("t4", "Paused"), phase: "paused" as const },
    ];
    const listed = [
      { title: "Build", ready: true, readyAt: at(-1) },
      { title: "Review", ready: false, readyAt: at(10) },
      { title: "Docs", ready: false },
    ];
    // Latest answer at +10 min beats the +5 min reply deadline; + 2 min install.
    expect(map({ phase: "collecting_eta", etaDeadline: at(5), threads })).toEqual({
      phase: "preparing",
      targetVersion: "0.1.9-nightly.35",
      etaSeconds: 720,
      backAt: at(12),
      threads: listed,
    });
    // Unanswered: not before the reply deadline.
    expect(
      map({ phase: "collecting_eta", etaDeadline: at(5), threads: [thread("t3", "Docs")] })
        ?.etaSeconds,
    ).toBe(420);
    expect(map({ phase: "aligned_wait", targetAt: at(10), threads })?.threads).toEqual(listed);
    expect(map({ phase: "quiescing", holdUntil: at(4), threads })?.threads).toBeUndefined();
  });

  it("names the threads a postponed update waits for, while still preparing", () => {
    const waiting = [{ threadId: ThreadId.make("t2"), title: "Build", reason: "background jobs" }];
    expect(map({ phase: "postponed", waiting })).toEqual({
      phase: "preparing",
      targetVersion: "0.1.9-nightly.35",
      etaSeconds: null,
      waitingFor: [{ title: "Build", reason: "background jobs" }],
    });
  });

  it("adds the install estimate to the wait for the save point, in whole minutes", () => {
    // 3 min 10 s to the save point + 2 min install = 5 min 10 s, shown as 6 min.
    const targetAt = atMs(NOW + 190_000);
    expect(map({ phase: "aligned_wait", targetAt })).toMatchObject({
      phase: "preparing",
      etaSeconds: 360,
    });
    expect(map({ phase: "aligned_wait", targetAt: at(-10) })?.etaSeconds).toBe(120);
  });

  it("holds from quiescing and says since when", () => {
    const holdUntil = at(defaults.holdCapMinutes - 1);
    expect(map({ phase: "quiescing", holdUntil })).toEqual({
      phase: "holding",
      targetVersion: "0.1.9-nightly.35",
      etaSeconds: 120,
      // The whole minute T3 is expected back, so clients can keep "back ~HH:MM" while it is closed.
      backAt: at(2),
      holdingSince: at(-1),
    });
  });

  it("keeps holding after the handoff until the watchdog is released", () => {
    const status = map(
      { phase: "handed_to_watchdog", holdUntil: at(4), watchdog: { launchedAt: at(-3) } },
      watchdog("armed"),
    );
    expect(status?.phase).toBe("holding");
  });

  it("follows the watchdog once released", () => {
    const released = { launchedAt: at(-3), goAt: at(0) };
    const base = { phase: "handed_to_watchdog", holdUntil: at(4), watchdog: released } as const;
    expect(map(base, watchdog("waiting_for_exit"))?.phase).toBe("saving");
    expect(map(base)?.phase).toBe("saving");
    expect(map(base, watchdog("installing"))).toMatchObject({
      phase: "installing",
      etaSeconds: 60,
    });
    expect(map(base, watchdog("health_check"))?.phase).toBe("restarting");
    expect(map(base, watchdog("launched"))?.phase).toBe("restarting");
    // A leftover status of another update says nothing about this one.
    expect(map(base, watchdog("installing", "other"))?.phase).toBe("saving");
  });

  it("is restarting, nothing left to wait for, once the new server verifies", () => {
    expect(
      map({
        phase: "handed_to_watchdog",
        holdUntil: at(4),
        watchdog: { launchedAt: at(-3), goAt: at(-1), verdictWaitFrom: at(0) },
      }),
    ).toMatchObject({ phase: "restarting", etaSeconds: 0 });
  });

  it("is gone once the update ended or only continues threads", () => {
    for (const phase of ["resuming", "done", "rolled_back", "failed", "cancelled"] as const) {
      expect(map({ phase })).toBeNull();
    }
  });
});
