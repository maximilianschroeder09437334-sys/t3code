import { describe, expect, it } from "vite-plus/test";

import {
  isUpdateSwipe,
  updateNoticeKey,
  decideUpdateFailedNotice,
  decideUpdateInstalledToast,
  isRunHeldForSafeUpdate,
  readyApkModel,
  readyUpdateBannerVisible,
  readyUpdateModel,
  safeUpdateBannerModel,
  safeUpdateClockLabel,
  safeUpdateCountdownLabel,
  safeUpdateHeldNote,
  safeUpdateMinutesLeft,
  safeUpdateThreadEta,
  safeUpdateWaitingLabel,
  updateVersionLabel,
} from "./safeUpdate.ts";

const status = (
  phase: "preparing" | "holding" | "saving" | "installing" | "restarting",
  extra: {
    etaSeconds?: number | null;
    holdingSince?: string;
    backAt?: string;
    targetVersion?: string;
  } = {},
) => ({
  phase,
  targetVersion: extra.targetVersion ?? "0.1.9-nightly.20261205.35",
  etaSeconds: extra.etaSeconds === undefined ? 120 : extra.etaSeconds,
  ...(extra.holdingSince === undefined ? {} : { holdingSince: extra.holdingSince }),
  ...(extra.backAt === undefined ? {} : { backAt: extra.backAt }),
});

const states = (model: ReturnType<typeof safeUpdateBannerModel>) =>
  model?.steps.map((entry) => `${entry.step}:${entry.state}`).join(" ");

describe("safeUpdateBannerModel", () => {
  it("is empty without a running update", () => {
    expect(safeUpdateBannerModel(null, true)).toBeNull();
    expect(safeUpdateBannerModel(undefined, false)).toBeNull();
  });

  it("walks the steps as the update progresses", () => {
    expect(states(safeUpdateBannerModel(status("preparing"), true))).toBe(
      "checking:now saving:todo installing:todo restarting:todo",
    );
    expect(states(safeUpdateBannerModel(status("holding"), true))).toBe(
      "checking:done saving:now installing:todo restarting:todo",
    );
    expect(states(safeUpdateBannerModel(status("installing"), true))).toBe(
      "checking:done saving:done installing:now restarting:todo",
    );
  });

  it("stays calm while a connected new version checks itself after the restart", () => {
    // The new server reports `restarting` during its verdict wait: T3 already runs again.
    const model = safeUpdateBannerModel(status("restarting", { etaSeconds: 60 }), true);
    expect(model?.kind).toBe("updating");
    expect(states(model)).toBe("checking:done saving:done installing:done restarting:now");
    expect(model?.minutesLeft).toBe(1);
  });

  it("shows the restart warning from the last closing phase when the connection is lost", () => {
    const lost = safeUpdateBannerModel(status("saving"), false);
    expect(lost?.kind).toBe("restarting");
    expect(states(lost)).toBe("checking:done saving:done installing:done restarting:now");
    expect(lost?.minutesLeft).toBeNull();
  });

  it("says what a postponed update waits for and is not the restart warning", () => {
    const waitingFor = [{ title: "Build", reason: "background jobs" }];
    const model = safeUpdateBannerModel(
      { ...status("preparing", { etaSeconds: null }), waitingFor },
      true,
    );
    expect(model?.kind).toBe("waiting");
    expect(safeUpdateWaitingLabel(model?.waitingFor ?? [])).toBe("Build (background jobs)");
  });

  it("lists each asked thread's answer while connected", () => {
    const now = Date.parse("2026-12-12T22:16:00.000Z");
    const threads = [
      { title: "Build", ready: true, readyAt: "2026-12-12T22:15:00.000Z" },
      { title: "Review", ready: false, readyAt: "2026-12-12T22:26:30.000Z" },
      { title: "Docs", ready: false },
      { title: "Late", ready: false, readyAt: "2026-12-12T22:10:00.000Z" },
    ];
    const model = safeUpdateBannerModel({ ...status("preparing"), threads }, true);
    expect(model?.threads.map((thread) => safeUpdateThreadEta(thread, now).kind)).toEqual([
      "ready",
      "at",
      "unanswered",
      "at",
    ]);
    expect(safeUpdateThreadEta(model!.threads[1]!, now)).toMatchObject({ minutes: 11 });
    expect(safeUpdateThreadEta(model!.threads[3]!, now)).toMatchObject({ minutes: null });
    // Once T3 is closing and lost, only the restart matters.
    expect(safeUpdateBannerModel({ ...status("saving"), threads }, false)?.threads).toEqual([]);
  });

  it("warns amber only while T3 is closing now; holding and saving say it closes soon", () => {
    for (const phase of ["preparing", "holding", "saving"] as const)
      expect(safeUpdateBannerModel(status(phase), true)?.kind).toBe("updating");
    expect(safeUpdateBannerModel(status("installing"), true)?.kind).toBe("restarting");
  });

  it("keeps the expected return time and the build label, also once the server is lost", () => {
    const back = "2026-12-06T18:30:00.000Z";
    const model = safeUpdateBannerModel(
      status("saving", { backAt: back, targetVersion: "0.1.9-nightly.20261206.39" }),
      false,
    );
    expect(model).toMatchObject({
      kind: "restarting",
      backAt: Date.parse(back),
      versionLabel: ".39",
    });
    expect(safeUpdateBannerModel(status("saving"), true)?.backAt).toBeNull();
  });

  it("counts down to the return time and shows its clock", () => {
    const back = Date.parse("2026-12-06T18:30:00.000Z");
    expect(safeUpdateCountdownLabel(back, back - 75_000)).toBe("1:15");
    expect(safeUpdateCountdownLabel(back, back + 5_000)).toBe("0:00");
    expect(safeUpdateCountdownLabel(null, back)).toBeNull();
  });

  it("shows the local clock in 12-hour format", () => {
    for (const [hour, clock] of [
      [0, "12:05 AM"],
      [9, "9:05 AM"],
      [12, "12:05 PM"],
      [19, "7:05 PM"],
    ] as const) {
      // oxlint-disable-next-line effecttsgo/global-date -- local wall time in the host time zone
      expect(safeUpdateClockLabel(new Date(2026, 11, 6, hour, 5).getTime())).toBe(clock);
    }
  });

  describe("the notice that a watched update did not install", () => {
    const [OLD, NEW] = ["0.1.9-n.38", "0.1.9-n.39"];
    const decide = (input: Partial<Parameters<typeof decideUpdateFailedNotice>[0]>) =>
      decideUpdateFailedNotice({
        watched: NEW,
        inFlightTarget: null,
        serverVersion: OLD,
        failure: undefined,
        ...input,
      });
    const failure = { targetVersion: NEW, detail: "Why." };

    it("tells a cancelled update from a rollback, once", () => {
      expect(decide({ failure: { ...failure, cancelled: true } })).toEqual({
        notice: "cancelled",
        runningVersion: ".38",
        watch: null,
      });
      expect(decide({ failure })).toEqual({
        notice: "rolled_back",
        runningVersion: ".38",
        watch: null,
      });
      expect(decide({ watched: null, failure }).notice).toBeNull();
    });

    it("waits for the server's report instead of taking the old version for a rollback", () => {
      // A reconnect shows no update until the server's first event.
      expect(decide({})).toMatchObject({ notice: null, watch: NEW });
      expect(decide({ failure: { ...failure, targetVersion: "0.1.9-n.37" } })).toMatchObject({
        notice: null,
        watch: NEW,
      });
      expect(decide({ inFlightTarget: NEW, failure })).toMatchObject({ notice: null, watch: NEW });
    });

    it("stops waiting once the new version runs, and starts with the next update", () => {
      expect(decide({ serverVersion: NEW })).toMatchObject({ notice: null, watch: null });
      expect(decide({ watched: null, inFlightTarget: NEW }).watch).toBe(NEW);
    });
  });

  it("drops the banner when a connection is lost before the server closes", () => {
    // Not the update's restart: the unavailable warning must be free to show.
    expect(safeUpdateBannerModel(status("holding"), false)).toBeNull();
    expect(safeUpdateBannerModel(status("preparing"), false)).toBeNull();
  });
});

describe("safeUpdateMinutesLeft", () => {
  it("rounds up and hides an unknown or empty estimate", () => {
    expect(safeUpdateMinutesLeft(null)).toBeNull();
    expect(safeUpdateMinutesLeft(0)).toBeNull();
    expect(safeUpdateMinutesLeft(1)).toBe(1);
    expect(safeUpdateMinutesLeft(61)).toBe(2);
    expect(safeUpdateMinutesLeft(300)).toBe(5);
  });
});

describe("safeUpdateHeldNote", () => {
  const since = "2026-12-05T12:00:00.000Z";
  const held = (requestedAt: string, queueHeld = true) => ({ queueHeld, requestedAt });

  it("names the update for a run held after it began holding", () => {
    expect(
      safeUpdateHeldNote(status("holding", { holdingSince: since }), [
        held("2026-12-05T12:00:30.000Z"),
      ]),
    ).toEqual({ minutes: 2, versionLabel: ".35", backAt: null });
  });

  it("leaves an older held run alone: it is an idle hold, not the update", () => {
    expect(
      safeUpdateHeldNote(status("holding", { holdingSince: since }), [
        held("2026-12-05T11:50:00.000Z"),
      ]),
    ).toBeNull();
  });

  it("says nothing before runs are held or when no update runs", () => {
    expect(safeUpdateHeldNote(status("preparing"), [held(since)])).toBeNull();
    expect(safeUpdateHeldNote(null, [held(since)])).toBeNull();
    expect(
      safeUpdateHeldNote(status("holding", { holdingSince: since }), [held(since, false)]),
    ).toBeNull();
  });

  it("keeps the note without a time when none is known", () => {
    expect(
      safeUpdateHeldNote(status("installing", { etaSeconds: null, holdingSince: since }), [
        held(since),
      ]),
    ).toEqual({ minutes: null, versionLabel: ".35", backAt: null });
  });

  it("accepts any held run when the update gave no start time", () => {
    expect(isRunHeldForSafeUpdate(status("holding"), held("2020-01-01T00:00:00.000Z"))).toBe(true);
  });
});

describe("updateVersionLabel", () => {
  it("shows the build number of a pre-release", () => {
    expect(updateVersionLabel("0.1.9-nightly.20261205.35")).toBe(".35");
    expect(updateVersionLabel("0.1.9-maxi.35")).toBe(".35");
  });
  it("shows a release version whole", () => {
    expect(updateVersionLabel("0.1.9")).toBe("0.1.9");
    expect(updateVersionLabel("0.1.9-beta")).toBe("0.1.9-beta");
  });
});

describe("decideUpdateInstalledToast", () => {
  it("records the first sighting without a toast", () => {
    expect(
      decideUpdateInstalledToast({ lastSeenVersion: null, serverVersion: "0.1.9.35" }),
    ).toEqual({
      show: false,
      remember: "0.1.9.35",
    });
  });

  it("shows once when the version changed, then not again for that version", () => {
    const first = decideUpdateInstalledToast({
      lastSeenVersion: "0.1.9.34",
      serverVersion: "0.1.9.35",
    });
    expect(first.show).toBe(true);
    const again = decideUpdateInstalledToast({
      lastSeenVersion: first.remember,
      serverVersion: "0.1.9.35",
    });
    expect(again.show).toBe(false);
  });

  it("decides and records nothing while an update is in flight, so a rollback shows no toast", () => {
    // Verdict wait on the new version: not recorded yet.
    expect(
      decideUpdateInstalledToast({
        lastSeenVersion: "0.1.9.34",
        serverVersion: "0.1.9.35",
        updateInFlight: true,
      }),
    ).toEqual({ show: false, remember: null });
    // Rolled back: the old version is what this device last recorded, so no toast.
    expect(
      decideUpdateInstalledToast({ lastSeenVersion: "0.1.9.34", serverVersion: "0.1.9.34" }).show,
    ).toBe(false);
  });
});

describe("readyUpdateModel", () => {
  const build = { version: "0.1.9-nightly.36", builtAt: "2026-12-05T10:00:00.000Z" };
  const model = (overrides: Partial<Parameters<typeof readyUpdateModel>[0]> = {}) =>
    readyUpdateModel({
      build,
      serverVersion: "0.1.9-nightly.35",
      safeUpdate: null,
      canInstall: true,
      ...overrides,
    });

  it("hides without a build or when the server already runs it", () => {
    expect(model({ build: null }).state).toBe("hidden");
    expect(model({ build: undefined }).state).toBe("hidden");
    expect(model({ serverVersion: build.version }).state).toBe("hidden");
  });

  it("offers a newer build, and shows it without a button when the caller may not install", () => {
    expect(model()).toMatchObject({ state: "ready", canInstall: true, version: build.version });
    expect(model({ canInstall: false })).toMatchObject({ state: "ready", canInstall: false });
  });

  it("switches to updating once an update runs, with no way to start another", () => {
    expect(model({ safeUpdate: status("preparing") })).toMatchObject({
      state: "updating",
      canInstall: false,
    });
  });

  it("shows the banner until dismissed, and again for a newer build", () => {
    const ready = model();
    expect(readyUpdateBannerVisible(ready, null)).toBe(true);
    expect(ready.state === "ready" && readyUpdateBannerVisible(ready, ready.key)).toBe(false);
    const next = model({ build: { ...build, builtAt: "2026-12-05T12:00:00.000Z" } });
    expect(readyUpdateBannerVisible(next, ready.state === "ready" ? ready.key : null)).toBe(true);
    expect(readyUpdateBannerVisible(model({ canInstall: false }), null)).toBe(false);
    expect(readyUpdateBannerVisible(model({ safeUpdate: status("holding") }), null)).toBe(false);
  });
});

describe("readyApkModel", () => {
  const offer = {
    buildId: "bbb222",
    versionName: "2.2.9",
    versionCode: 17,
    sha256: "a".repeat(64),
    sizeBytes: 100_000_000,
    builtAt: "2026-12-05T12:00:00.000Z",
  };
  const installed = { buildId: "aaa111", builtAt: "2026-12-05T10:00:00.000Z" };

  it("offers a build other than the running one, built after it", () => {
    expect(readyApkModel({ offer, installed })).toMatchObject({
      state: "ready",
      buildId: "bbb222",
      label: "2.2.9",
      key: "bbb222",
    });
    expect(readyApkModel({ offer: { ...offer, buildLabel: "i51" }, installed })).toMatchObject({
      label: "i51",
    });
    expect(readyApkModel({ offer, installed: { ...installed, builtAt: null } }).state).toBe(
      "ready",
    );
  });

  it("shows nothing for the running build, an older offer, no offer, or an app with no build id", () => {
    expect(readyApkModel({ offer, installed: { ...installed, buildId: "bbb222" } }).state).toBe(
      "hidden",
    );
    expect(
      readyApkModel({ offer: { ...offer, builtAt: "2026-12-05T09:00:00.000Z" }, installed }).state,
    ).toBe("hidden");
    expect(readyApkModel({ offer: null, installed }).state).toBe("hidden");
    expect(readyApkModel({ offer: undefined, installed }).state).toBe("hidden");
    expect(readyApkModel({ offer, installed: null }).state).toBe("hidden");
  });
});

describe("folding update notices", () => {
  it("accepts horizontal swipes in either direction without capturing taps, scrolling or pinch zoom", () => {
    expect(isUpdateSwipe(-48, 5, 1)).toBe(true);
    expect(isUpdateSwipe(80, -12, 1)).toBe(true);
    expect(isUpdateSwipe(13, 0, 1)).toBe(false);
    expect(isUpdateSwipe(60, -35, 1)).toBe(false);
    expect(isUpdateSwipe(96, 0, 2)).toBe(false);
  });

  it("keeps details folded through queue churn, but surfaces a restart, other host or new build", () => {
    const pending = status("preparing");
    const queued = safeUpdateBannerModel(
      { ...pending, waitingFor: [{ title: "Example", reason: "working" }] },
      true,
    );
    const key = updateNoticeKey("local", queued);
    expect(key).not.toBeNull();
    expect(updateNoticeKey("local", safeUpdateBannerModel(status("saving"), true))).toBe(key);
    expect(updateNoticeKey("remote", queued)).not.toBe(key);
    expect(
      updateNoticeKey(
        "local",
        safeUpdateBannerModel(status("saving", { targetVersion: "next" }), true),
      ),
    ).not.toBe(key);
    expect(updateNoticeKey("local", safeUpdateBannerModel(status("installing"), true))).toBeNull();
    expect(updateNoticeKey(undefined, queued)).toBeNull();
    expect(updateNoticeKey("local", null)).toBeNull();
  });
});
