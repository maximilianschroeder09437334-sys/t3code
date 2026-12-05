import { describe, expect, it } from "vite-plus/test";

import {
  decideUpdateInstalledToast,
  isRunHeldForSafeUpdate,
  safeUpdateBannerModel,
  safeUpdateHeldNote,
  safeUpdateMinutesLeft,
  updateVersionLabel,
} from "./safeUpdate.ts";

const status = (
  phase: "preparing" | "holding" | "saving" | "installing" | "restarting",
  extra: { etaSeconds?: number | null; holdingSince?: string } = {},
) => ({
  phase,
  targetVersion: "0.1.9-nightly.20261205.35",
  etaSeconds: extra.etaSeconds === undefined ? 120 : extra.etaSeconds,
  ...(extra.holdingSince === undefined ? {} : { holdingSince: extra.holdingSince }),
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

  it("warns about the restart once the server reports it", () => {
    const model = safeUpdateBannerModel(status("restarting", { etaSeconds: 60 }), true);
    expect(model?.kind).toBe("restarting");
    expect(states(model)).toBe("checking:done saving:done installing:done restarting:now");
    expect(model?.minutesLeft).toBe(1);
  });

  it("shows the restart warning from the last closing phase when the connection is lost", () => {
    const lost = safeUpdateBannerModel(status("saving"), false);
    expect(lost?.kind).toBe("restarting");
    expect(states(lost)).toBe("checking:done saving:done installing:done restarting:now");
    expect(lost?.minutesLeft).toBeNull();
  });

  it("keeps the update banner when a connection is lost before the server closes", () => {
    expect(safeUpdateBannerModel(status("holding"), false)?.kind).toBe("updating");
    expect(safeUpdateBannerModel(status("preparing"), false)?.kind).toBe("updating");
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
    ).toEqual({ minutes: 2 });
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
    ).toEqual({ minutes: null });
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
});
