import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import type { ComputeClaimSnapshot } from "@t3tools/contracts/computeClaim";
import {
  computeClaimSnapshotKey,
  readComputeClaimSnapshot,
  watchComputeClaimFiles,
  type ComputeClaimPaths,
} from "./ComputeClaimFile.ts";

/** A file watcher can miss a replaced file, and claims lapse with time, so the files are also re-read this often. */
const RECHECK_INTERVAL = Duration.seconds(5);

/**
 * The compute claim as clients see it: the current snapshot first, then one whenever the claim
 * tool's files change, a claim lapses, or the file setting changes. Unchanged snapshots are not
 * repeated.
 */
export const computeClaimSnapshotStream = (
  resolvePaths: Effect.Effect<ComputeClaimPaths | null>,
): Stream.Stream<ComputeClaimSnapshot> =>
  Stream.callback<ComputeClaimSnapshot>(
    (mailbox) =>
      Effect.gen(function* () {
        const wake = yield* Queue.unbounded<void>();
        let stopWatching = () => {};
        let watchedKey = "";
        let lastSent = "";
        yield* Effect.addFinalizer(() => Effect.sync(() => stopWatching()));
        const refresh = Effect.gen(function* () {
          const paths = yield* resolvePaths;
          const key = paths === null ? "" : `${paths.statusFile}|${paths.holdFile}`;
          if (key !== watchedKey) {
            stopWatching();
            watchedKey = key;
            stopWatching =
              paths === null
                ? () => {}
                : watchComputeClaimFiles(paths, () => Queue.offerUnsafe(wake, undefined));
          }
          const snapshot = readComputeClaimSnapshot(paths);
          const serialized = computeClaimSnapshotKey(snapshot);
          if (serialized === lastSent) return;
          lastSent = serialized;
          Queue.offerUnsafe(mailbox, snapshot);
        });
        yield* refresh.pipe(
          Effect.andThen(Effect.race(Queue.take(wake), Effect.sleep(RECHECK_INTERVAL))),
          Effect.forever,
          Effect.forkScoped,
        );
      }),
    { bufferSize: 1, strategy: "sliding" },
  );
