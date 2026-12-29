import { OrchestrationProjectShell } from "@t3tools/contracts/orchestrationProject";
import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  OrchestrationV2ThreadShellJson,
  OrchestrationV2ShellHttpSnapshot,
  type OrchestrationV2ShellSnapshot,
} from "@t3tools/contracts/orchestrationV2";
import { ThreadPullRequestLink } from "@t3tools/contracts/threadPullRequest";
import * as Arr from "effect/Array";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

import { StoredOrchestrationShellSnapshot } from "../platform/orchestrationCache.ts";
import { decodeStoredShellRows } from "../platform/shellCacheDecoding.ts";

export interface DeferredShellSnapshot extends OrchestrationV2ShellSnapshot {
  readonly loadPullRequests?: Effect.Effect<{
    readonly linksByThreadId: ReadonlyMap<ThreadId, ReadonlyArray<ThreadPullRequestLink>>;
    readonly incomplete: boolean;
  }>;
}

// A zero sleep is a microtask yield, which on React Native runs before the next frame.
// A 1ms sleep takes a host timer, so the rows can render before the deferred decode.
const yieldToHost = Effect.sleep("1 millis");

const decodeThreadLinks = Schema.decodeUnknownEffect(
  Schema.UndefinedOr(Schema.toCodecJson(Schema.Array(ThreadPullRequestLink))),
);
function recoverLinks(raw: unknown) {
  if (!Array.isArray(raw)) return undefined;
  const decodeLink = Schema.decodeUnknownResult(Schema.toCodecJson(ThreadPullRequestLink));
  return Arr.filterMap(raw, (link) => decodeLink(link));
}

const LINKS_PER_BATCH = 400;
const DECODE_SLICE_NS = 4_000_000n;

/**
 * Removes each parsed thread row's pull request links from `snapshot` in place and returns
 * them in row order, for `deferPullRequests` once the rows are decoded.
 */
function detachPullRequests(snapshot: unknown): ReadonlyArray<unknown> {
  if (!Predicate.isObject(snapshot)) return [];
  const rows: unknown = snapshot.threads;
  if (!Array.isArray(rows)) return [];
  return rows.map((row: unknown) => {
    if (!Predicate.isObject(row)) return undefined;
    const links = row.pullRequests;
    delete row.pullRequests;
    return links;
  });
}

function deferPullRequests<S extends OrchestrationV2ShellSnapshot>(
  snapshot: S,
  rawLinks: ReadonlyArray<unknown>,
): S & Required<Pick<DeferredShellSnapshot, "loadPullRequests">> {
  const threadIds = snapshot.threads.map((thread) => thread.id);
  // Schema decoding runs when called, so each thread's decode is built after a yield.
  const loadPullRequests = Effect.gen(function* () {
    const linksByThreadId = new Map<ThreadId, ReadonlyArray<ThreadPullRequestLink>>();
    let incomplete = false;
    let batchSize = LINKS_PER_BATCH;
    let deadline = 0n;
    for (const [index, threadId] of threadIds.entries()) {
      const raw = rawLinks[index];
      if (raw === undefined) continue;
      const size = Array.isArray(raw) ? raw.length : 1;
      if (batchSize + size > LINKS_PER_BATCH || (yield* Clock.monotonicTimeNanos) >= deadline) {
        yield* yieldToHost;
        batchSize = 0;
        deadline = (yield* Clock.monotonicTimeNanos) + DECODE_SLICE_NS;
      }
      batchSize += size;
      const links = yield* decodeThreadLinks(raw).pipe(
        Effect.catch(() => {
          incomplete = true;
          return Effect.logWarning("Discarding unreadable shell pull request links.", {
            threadId,
          }).pipe(Effect.as(recoverLinks(raw)));
        }),
      );
      if (links !== undefined) linksByThreadId.set(threadId, links);
    }
    return { linksByThreadId, incomplete };
  });
  return { ...snapshot, loadPullRequests };
}

const decodeShellSnapshotJson = Schema.decodeUnknownEffect(
  Schema.toCodecJson(OrchestrationV2ShellHttpSnapshot),
);

export const decodeShellSnapshotDeferringPullRequests = Effect.fnUntraced(function* (
  json: unknown,
) {
  const rawLinks = detachPullRequests(json);
  const { projectIdentities: _projectIdentities, ...snapshot } =
    yield* decodeShellSnapshotJson(json);
  return rawLinks.some((links) => links !== undefined)
    ? deferPullRequests(snapshot, rawLinks)
    : snapshot;
});

const decodeJson = Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Unknown));

type StoredShell = typeof StoredOrchestrationShellSnapshot.Type;

function withDeferredLinks(stored: StoredShell, rawLinks: ReadonlyArray<unknown>) {
  const snapshot: DeferredShellSnapshot = rawLinks.some((links) => links !== undefined)
    ? deferPullRequests(stored.snapshot, rawLinks)
    : stored.snapshot;
  return { ...stored, snapshot };
}

// Keep the envelope strict. Only a failed cache read pays for per-row recovery.
const recoverStoredShell = Effect.fnUntraced(function* (
  parsed: unknown,
  rawLinks: ReadonlyArray<unknown>,
) {
  const rows = Schema.Array(Schema.Unknown);
  const decodeEnvelope = Schema.decodeUnknownEffect(
    StoredOrchestrationShellSnapshot.mapFields((fields) => ({
      ...fields,
      snapshot: fields.snapshot.mapFields((snapshot) => ({
        ...snapshot,
        threads: rows,
        archivedThreads: rows,
        projects: rows,
      })),
    })),
  );
  // No origin: a cursor replay might never mention a row we skipped.
  const { origin: _origin, snapshot, ...envelope } = yield* decodeEnvelope(parsed);
  const decodeThread = Schema.decodeUnknownResult(OrchestrationV2ThreadShellJson);
  const decodeProject = Schema.decodeUnknownResult(OrchestrationProjectShell);
  const keptLinks: Array<unknown> = [];
  const threads = Arr.filterMap(snapshot.threads, (row, index) => {
    const thread = decodeThread(row);
    if (Result.isSuccess(thread)) keptLinks.push(rawLinks[index]);
    return thread;
  });
  const archivedThreads = Arr.filterMap(snapshot.archivedThreads, (row) => {
    if (!Predicate.isObject(row) || row.pullRequests === undefined) return decodeThread(row);
    return decodeThread({ ...row, pullRequests: recoverLinks(row.pullRequests) });
  });
  const projects = Arr.filterMap(snapshot.projects, (project) => decodeProject(project));
  return withDeferredLinks(
    {
      ...envelope,
      snapshot: { ...snapshot, threads, archivedThreads, projects },
    },
    keptLinks,
  );
});

export const decodeStoredShellSnapshot = Effect.fnUntraced(function* (raw: string) {
  const parsed = yield* decodeJson(raw);
  const rawLinks = Predicate.isObject(parsed) ? detachPullRequests(parsed.snapshot) : [];
  return yield* decodeStoredShellRows(parsed).pipe(
    Effect.map((stored) => withDeferredLinks(stored, rawLinks)),
    Effect.catch(() => recoverStoredShell(parsed, rawLinks)),
  );
});
