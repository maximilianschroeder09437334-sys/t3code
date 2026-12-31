import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ComputeClaimSnapshot } from "@t3tools/contracts/computeClaim";
import { describe, expect, it } from "@effect/vitest";
import {
  claimOverdueBy,
  claimsForThread,
  formatClaimElapsed,
  formatClaimResources,
  formatClaimTimeLeft,
  pickComputeClaimIndicator,
  displayClaims,
  runningClaims,
} from "./computeClaimView.ts";

const idle: ComputeClaimSnapshot = {
  state: "ok",
  claim: null,
  queue: [],
  gaming: { enabled: false, until: null },
  stopRequest: null,
};
const running: ComputeClaimSnapshot = {
  ...idle,
  claim: { owner: "Pipeline", what: "scan", threadId: "t1", startedAt: 0, etaAt: 1 },
};
const env = (id: string, snapshot: ComputeClaimSnapshot | null) => ({
  environmentId: EnvironmentId.make(id),
  snapshot,
});

describe("formatClaimTimeLeft", () => {
  it("reads minutes, hours and overdue", () => {
    expect(formatClaimTimeLeft(10 * 60_000, 0)).toBe("10 min");
    expect(formatClaimTimeLeft(65 * 60_000, 0)).toBe("1 h 5 min");
    expect(formatClaimTimeLeft(120 * 60_000, 0)).toBe("2 h");
    expect(formatClaimTimeLeft(30_000, 0)).toBe("less than 1 min");
    expect(formatClaimTimeLeft(0, 60_000)).toBe("overdue");
    expect(claimOverdueBy(60_000, 0)).toBeNull();
    expect(claimOverdueBy(0, 30_000)).toBe("less than 1 min");
    expect(claimOverdueBy(60_000, 67 * 60_000)).toBe("1 h 6 min");
  });
});

it("keeps uncertain records out of machine selection and accepts old snapshots", () => {
  const late = { ...idle, overdue: [{ ...running.claim!, threadId: null }] };
  const gaming = { ...idle, gaming: { enabled: true, until: null } };
  expect(displayClaims(running)).toEqual([running.claim]);
  expect(displayClaims(late)).toMatchObject([{ unconfirmed: true }]);
  expect(runningClaims(late)).toEqual([]);
  expect(claimsForThread(late, "t1")).toEqual([]);
  expect(pickComputeClaimIndicator([env("b", late), env("a", gaming)])?.environmentId).toBe("a");
});

describe("pickComputeClaimIndicator", () => {
  it("prefers a running claim, then a gaming window, and ignores unread or disabled servers", () => {
    const gaming = { ...idle, gaming: { enabled: true, until: null } };
    expect(
      pickComputeClaimIndicator([env("a", null), env("b", { ...idle, state: "disabled" })]),
    ).toBeNull();
    expect(pickComputeClaimIndicator([env("a", idle)])).toBeNull();
    expect(pickComputeClaimIndicator([env("a", gaming), env("b", running)])?.environmentId).toBe(
      "b",
    );
    expect(pickComputeClaimIndicator([env("a", idle), env("b", gaming)])?.environmentId).toBe("b");
  });
});

it("matches concurrent jobs and legacy snapshots on the right row", () => {
  const second = { ...running.claim!, threadId: "t2" };
  const shared = { ...running, claims: [running.claim!, second] };
  expect(claimsForThread(shared, "t2")).toEqual([second]);
  expect(claimsForThread(shared, "queued")).toEqual([]);
  expect(claimsForThread(running, "t1")).toEqual([running.claim]);
  expect(claimsForThread({ ...shared, state: "missing" }, "t1")).toEqual([]);
  expect(claimsForThread(null, "t1")).toEqual([]);
});

it("shows requested resources separately from elapsed time", () => {
  expect(formatClaimElapsed(0, 3720000)).toEqual("1 h 2 min");
  expect(formatClaimElapsed(30000, 0)).toEqual("less than 1 min");
  expect(formatClaimResources({ ...running.claim!, kind: "cpu" })).toEqual("CPU only");
  expect(formatClaimResources({ ...running.claim!, vramGb: 4 })).toContain("4 GB VRAM requested");
  expect(formatClaimResources(running.claim!)).toEqual("Not specified");
});
