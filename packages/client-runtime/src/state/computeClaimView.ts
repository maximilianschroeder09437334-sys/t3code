import type { ComputeClaimHolder, ComputeClaimSnapshot } from "@t3tools/contracts/computeClaim";
import type { ComputeClaimEnvironmentSnapshot } from "./computeClaim.ts";

/** "25 min", "1 h 5 min", "less than 1 min": how long a claim still runs. Past its ETA reads as overdue. */
export function formatClaimTimeLeft(etaAtMs: number, nowMs: number): string {
  const minutes = Math.ceil((etaAtMs - nowMs) / 60_000);
  if (minutes <= 0) return "overdue";
  if (minutes < 2) return "less than 1 min";
  if (minutes < 60) return `${minutes} min`;
  const rest = minutes % 60;
  return rest === 0 ? `${Math.floor(minutes / 60)} h` : `${Math.floor(minutes / 60)} h ${rest} min`;
}

const CLOCK_FORMAT = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit" });

/** 12-hour clock with AM or PM, in the viewer's own zone. */
export function formatClaimClock(epochMs: number): string {
  return CLOCK_FORMAT.format(epochMs);
}

export interface ComputeClaimIndicator {
  readonly environmentId: ComputeClaimEnvironmentSnapshot["environmentId"];
  readonly snapshot: ComputeClaimSnapshot;
}

/**
 * The environment whose claim the header indicator shows: the first with a running claim, else
 * the first with a gaming window or a Stop hold. Null hides the indicator.
 */
export function pickComputeClaimIndicator(
  environments: ReadonlyArray<ComputeClaimEnvironmentSnapshot>,
): ComputeClaimIndicator | null {
  const active = environments.flatMap(({ environmentId, snapshot }) =>
    snapshot !== null && snapshot.state === "ok" ? [{ environmentId, snapshot }] : [],
  );
  return (
    active.find(({ snapshot }) => runningClaims(snapshot).length > 0) ??
    active.find(({ snapshot }) => snapshot.gaming.enabled || snapshot.stopRequest !== null) ??
    null
  );
}
/** Every running claim; older servers send only the first. */
export function runningClaims(snapshot: ComputeClaimSnapshot | null) {
  if (snapshot?.state !== "ok") return [];
  return snapshot.claims ?? (snapshot.claim ? [snapshot.claim] : []);
}

export type DisplayClaim = ComputeClaimHolder & { readonly unconfirmed?: true };

export function displayClaims(snapshot: ComputeClaimSnapshot | null): readonly DisplayClaim[] {
  const jobs = runningClaims(snapshot);
  if (snapshot?.state !== "ok" || !snapshot.overdue?.length) return jobs;
  return [...jobs, ...snapshot.overdue.map((job) => ({ ...job, unconfirmed: true as const }))];
}

export function claimOverdueBy(etaAt: number, nowMs: number): string | null {
  return nowMs >= etaAt ? formatClaimElapsed(etaAt, nowMs) : null;
}

export function claimJobKey(job: ComputeClaimHolder) {
  return JSON.stringify([job.owner, job.threadId, job.startedAt, job.what]);
}

/** The thread whose list row shows a claim, by claiming thread, for claimers without a row. */
export type ComputeClaimRows = Readonly<Record<string, string>>;

/**
 * The claims a thread's row shows: its own, and those of the subagents it stands for (`rows`).
 * Scope the snapshot to one environment before matching thread IDs.
 */
export function claimsForThread(
  snapshot: ComputeClaimSnapshot | null,
  threadId: string,
  rows: ComputeClaimRows = {},
) {
  if (!threadId) return [];
  return displayClaims(snapshot).filter(
    (job) =>
      job.threadId !== null && (job.threadId === threadId || rows[job.threadId] === threadId),
  );
}

// Shared with native clients and follows the English duration formatter above.
export function formatClaimResources(job: ComputeClaimHolder): string {
  if (job.vramGb) return `GPU · ${job.vramGb} GB VRAM requested`;
  switch (job.kind) {
    case "cpu":
      return "CPU only";
    case "timing":
      // oxlint-disable-next-line t3code/no-untranslated-copy -- shared claim protocol label for the web and native formatters.
      return "Whole PC · timing test";
    case "exclusive":
      // oxlint-disable-next-line t3code/no-untranslated-copy -- shared claim protocol label for the web and native formatters.
      return "Whole PC";
    case "correctness":
      // oxlint-disable-next-line t3code/no-untranslated-copy -- shared claim protocol label for the web and native formatters.
      return "Shared · CPU or GPU";
    default:
      // oxlint-disable-next-line t3code/no-untranslated-copy -- shared claim protocol label for the web and native formatters.
      return "Not specified";
  }
}

export function formatClaimElapsed(startedAt: number, nowMs: number): string {
  const minutes = Math.max(0, Math.floor((nowMs - startedAt) / 60000));
  if (minutes === 0) return "less than 1 min";
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}
