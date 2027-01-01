// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-date, effecttsgo/global-timers -- the claim tool's status and hold files are plain file I/O, read with Node timers and mtimes outside the Effect runtime.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import {
  ComputeClaimError,
  type ComputeClaimGamingWindow,
  type ComputeClaimHolder,
  type ComputeClaimSnapshot,
  type ComputeClaimStopRequest,
  type ComputeClaimWaiter,
} from "@t3tools/contracts/computeClaim";

/**
 * The claim tool's status file is read-only here (times in epoch seconds). The user's Stop and
 * gaming window go into `compute-hold.json` beside it, which the claim tool honours:
 * `{version, gaming: {enabled, until|null}, stop: {mode, requested_at, hold_until}|null}`.
 */
const HOLD_FILE_NAME = "compute-hold.json";
export const STOP_HOLD_MINUTES = 30;

// The tool compares integer seconds. Keeping a record visible never extends its reservation.
const CLAIM_GRACE_S = 10 * 60;
// The tool never prunes a record whose owner crashed. Real releases came at most 4 hours late.
const OVERDUE_DISPLAY_S = 6 * 60 * 60;
const QUEUE_STALE_S = 15 * 60;

export interface ComputeClaimPaths {
  readonly statusFile: string;
  readonly holdFile: string;
}

export interface ComputeClaimSettings {
  readonly computeClaimFile: string;
}

function expandHome(path: string, home: string): string {
  if (path === "~") return home;
  if (path.startsWith("~/") || path.startsWith("~\\")) return NodePath.join(home, path.slice(2));
  return path;
}

/** Null when the feature is off (empty file setting). */
export function resolveComputeClaimPaths(
  settings: ComputeClaimSettings,
  home: string = NodeOS.homedir(),
): ComputeClaimPaths | null {
  const setting = settings.computeClaimFile.trim();
  if (setting === "") return null;
  const statusFile = NodePath.resolve(expandHome(setting, home));
  return { statusFile, holdFile: NodePath.join(NodePath.dirname(statusFile), HOLD_FILE_NAME) };
}

function readJson(path: string): unknown {
  try {
    return JSON.parse(NodeFS.readFileSync(path, "utf8"));
  } catch {
    return undefined;
  }
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

const text = (value: unknown): string => (typeof value === "string" ? value : "");
const seconds = (value: unknown): number | undefined =>
  typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined;
const threadId = (value: unknown): string | null =>
  typeof value === "string" && value.trim() !== "" ? value.trim() : null;

function parseClaims(status: Record<string, unknown>, nowS: number) {
  const claims: ComputeClaimHolder[] = [];
  const overdue: ComputeClaimHolder[] = [];
  for (const entry of Array.isArray(status.claims) ? status.claims : []) {
    const claim = asRecord(entry);
    const eta = seconds(claim?.eta);
    if (claim === undefined || eta === undefined) continue;
    const confirmed = nowS <= eta + CLAIM_GRACE_S;
    if (!confirmed && nowS > eta + OVERDUE_DISPLAY_S) continue;
    const vram = seconds(claim.need_vram_gb);
    const progress = seconds(claim.progress);
    (confirmed ? claims : overdue).push({
      ...(text(claim.kind) ? { kind: text(claim.kind) } : {}),
      ...(vram && vram > 0 ? { vramGb: vram } : {}),
      ...(progress !== undefined && progress <= 100 && Number.isInteger(progress)
        ? { progress }
        : {}),
      owner: text(claim.owner),
      what: text(claim.what),
      threadId: threadId(claim.thread),
      startedAt: Math.round((seconds(claim.start) ?? eta) * 1000),
      etaAt: Math.round(eta * 1000),
    });
  }
  return { claims, overdue };
}

function parseQueue(status: Record<string, unknown>, nowS: number): ComputeClaimWaiter[] {
  const waiting: {
    readonly waiter: ComputeClaimWaiter;
    readonly priority: number;
    since: number;
  }[] = [];
  for (const entry of Array.isArray(status.queue) ? status.queue : []) {
    const queued = asRecord(entry);
    const seen = seconds(queued?.seen);
    if (queued === undefined || seen === undefined || nowS > seen + QUEUE_STALE_S) continue;
    waiting.push({
      waiter: {
        owner: text(queued.owner),
        what: text(queued.what),
        threadId: threadId(queued.thread),
        etaMinutes: Math.round(seconds(queued.eta_min) ?? 0),
      },
      priority: typeof queued.priority === "number" ? queued.priority : 0,
      since: seconds(queued.since) ?? seen,
    });
  }
  return waiting
    .toSorted((a, b) => b.priority - a.priority || a.since - b.since)
    .map((entry) => entry.waiter);
}

function parseHold(
  hold: unknown,
  nowS: number,
): { gaming: ComputeClaimGamingWindow; stopRequest: ComputeClaimStopRequest | null } {
  const record = asRecord(hold);
  const gamingRecord = asRecord(record?.gaming);
  const until = seconds(gamingRecord?.until);
  const gamingOn = gamingRecord?.enabled === true && (until === undefined || until > nowS);
  const stop = asRecord(record?.stop);
  const holdUntil = seconds(stop?.hold_until);
  const requestedAt = seconds(stop?.requested_at);
  const stopActive =
    holdUntil !== undefined &&
    requestedAt !== undefined &&
    holdUntil > nowS &&
    (stop?.mode === "now" || stop?.mode === "after-save-point");
  return {
    gaming: {
      enabled: gamingOn,
      until: gamingOn && until !== undefined ? Math.round(until * 1000) : null,
    },
    stopRequest: stopActive
      ? {
          mode: stop.mode as ComputeClaimStopRequest["mode"],
          requestedAt: Math.round(requestedAt * 1000),
          holdUntil: Math.round(holdUntil * 1000),
        }
      : null,
  };
}

const EMPTY_HOLD = { gaming: { enabled: false, until: null }, stopRequest: null } as const;

/** An unreadable or missing status file means no claim, never an error. */
export function readComputeClaimSnapshot(
  paths: ComputeClaimPaths | null,
  nowMs: number = Date.now(),
): ComputeClaimSnapshot {
  if (paths === null) return { state: "disabled", claim: null, queue: [], ...EMPTY_HOLD };
  const nowS = nowMs / 1000;
  const hold = parseHold(readJson(paths.holdFile), nowS);
  const status = asRecord(readJson(paths.statusFile));
  if (status === undefined) return { state: "missing", claim: null, queue: [], ...hold };
  const { claims, overdue } = parseClaims(status, Math.floor(nowS));
  return {
    state: "ok",
    claim: claims.toSorted((a, b) => a.startedAt - b.startedAt)[0] ?? null,
    claims,
    ...(overdue.length ? { overdue } : {}),
    queue: parseQueue(status, nowS),
    ...hold,
  };
}

export function computeClaimSnapshotKey(snapshot: ComputeClaimSnapshot): string {
  return JSON.stringify(snapshot);
}

/** Writes the hold file atomically (temp file, then rename), keeping the part the caller did not change. */
export function updateHoldFile(
  paths: ComputeClaimPaths | null,
  patch: {
    readonly gaming?: { readonly enabled: boolean; readonly untilMs: number | null };
    readonly stop?: {
      readonly mode: string;
      readonly requestedMs: number;
      readonly holdUntilMs: number;
    };
  },
): void {
  if (paths === null) {
    throw new ComputeClaimError({
      reason: "disabled",
      message: "Compute claim indicator is off (empty file setting).",
    });
  }
  try {
    const current = asRecord(readJson(paths.holdFile)) ?? {};
    const next: Record<string, unknown> = { ...current, version: 1 };
    if (patch.gaming !== undefined) {
      next.gaming = {
        enabled: patch.gaming.enabled,
        until: patch.gaming.untilMs === null ? null : Math.round(patch.gaming.untilMs / 1000),
      };
    }
    if (patch.stop !== undefined) {
      next.stop = {
        mode: patch.stop.mode,
        requested_at: Math.round(patch.stop.requestedMs / 1000),
        hold_until: Math.round(patch.stop.holdUntilMs / 1000),
      };
    }
    NodeFS.mkdirSync(NodePath.dirname(paths.holdFile), { recursive: true });
    const temp = `${paths.holdFile}.tmp`;
    NodeFS.writeFileSync(temp, `${JSON.stringify(next, null, 2)}\n`);
    NodeFS.renameSync(temp, paths.holdFile);
  } catch (cause) {
    throw new ComputeClaimError({
      reason: "write_failed",
      message: cause instanceof Error ? cause.message : "Could not write the compute hold file.",
    });
  }
}

/** Calls `onChange` when the status or hold file changes; returns the function that stops watching. */
export function watchComputeClaimFiles(paths: ComputeClaimPaths, onChange: () => void): () => void {
  const names = new Set([NodePath.basename(paths.statusFile), NodePath.basename(paths.holdFile)]);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const notify = () => {
    clearTimeout(timer);
    timer = setTimeout(onChange, 150);
  };
  const watchers: NodeFS.FSWatcher[] = [];
  try {
    watchers.push(
      NodeFS.watch(NodePath.dirname(paths.statusFile), (_event, filename) => {
        if (filename === null || names.has(String(filename))) notify();
      }),
    );
  } catch {
    // A missing folder is picked up by the stream's slow re-read.
  }
  return () => {
    clearTimeout(timer);
    for (const watcher of watchers) watcher.close();
  };
}
