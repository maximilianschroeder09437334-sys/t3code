import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import type { ChecklistSnapshot } from "@t3tools/contracts/checklist";
import {
  readChecklistSnapshot,
  resolveChecklistPaths,
  snapshotKey,
  watchChecklistFiles,
  type ChecklistSettings,
} from "./ChecklistFile.ts";

/** A file watcher can miss a replaced file, so the files are also re-read this often. */
const CHECKLIST_RECHECK_INTERVAL = Duration.seconds(5);

/**
 * The checklist as clients see it: the current snapshot first, then one whenever the checklist or
 * board file changes or the file settings change. Unchanged snapshots are not repeated.
 */
export const checklistSnapshotStream = (
  settings: Effect.Effect<ChecklistSettings>,
): Stream.Stream<ChecklistSnapshot> =>
  Stream.callback<ChecklistSnapshot>(
    (mailbox) =>
      Effect.gen(function* () {
        const wake = yield* Queue.unbounded<void>();
        let stopWatching = () => {};
        let watchedKey = "";
        let lastSent = "";
        yield* Effect.addFinalizer(() => Effect.sync(() => stopWatching()));
        const refresh = Effect.gen(function* () {
          const paths = resolveChecklistPaths(yield* settings);
          const key = paths === null ? "" : `${paths.checklistFile}|${paths.boardFile}`;
          if (key !== watchedKey) {
            stopWatching();
            watchedKey = key;
            stopWatching =
              paths === null
                ? () => {}
                : watchChecklistFiles(paths, () => Queue.offerUnsafe(wake, undefined));
          }
          const snapshot = readChecklistSnapshot(paths);
          const serialized = snapshotKey(snapshot);
          if (serialized === lastSent) return;
          lastSent = serialized;
          Queue.offerUnsafe(mailbox, snapshot);
        });
        yield* refresh.pipe(
          Effect.andThen(Effect.race(Queue.take(wake), Effect.sleep(CHECKLIST_RECHECK_INTERVAL))),
          Effect.forever,
          Effect.forkScoped,
        );
      }),
    { bufferSize: 1, strategy: "sliding" },
  );
