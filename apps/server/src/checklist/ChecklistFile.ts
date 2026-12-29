// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-date, effecttsgo/global-timers -- the checklist tool's lock protocol is plain file I/O with Node timers and mtimes, which run outside the Effect runtime.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import {
  ChecklistError,
  type ChecklistItem,
  type ChecklistSetHiddenInput,
  type ChecklistSnapshot,
  type ChecklistStatus,
} from "@t3tools/contracts/checklist";

/**
 * The shared build checklist is a JSON file the user's agents write with their checklist tool.
 * T3 reads it, and writes only an item's `hidden` flag (and `updated`), under the tool's own lock
 * protocol: `<file>.lock` created exclusively (stale after `LOCK_STALE_MS`), the new content in
 * `<file>.tmp`, then renamed over the file.
 */
const LOCK_STALE_MS = 30_000;
const LOCK_RETRIES = 100;
const LOCK_RETRY_MS = 100;
const BOARD_FILE_NAME = "board.json";
const STATUSES: ReadonlySet<string> = new Set(["todo", "doing", "done", "dropped"]);

export interface ChecklistPaths {
  readonly checklistFile: string;
  readonly boardFile: string;
}

export interface ChecklistSettings {
  readonly checklistFile: string;
  readonly boardFile: string;
}

function expandHome(path: string, home: string): string {
  if (path === "~") return home;
  if (path.startsWith("~/") || path.startsWith("~\\")) return NodePath.join(home, path.slice(2));
  return path;
}

/** Null when the checklist is off (empty file setting). */
export function resolveChecklistPaths(
  settings: ChecklistSettings,
  home: string = NodeOS.homedir(),
): ChecklistPaths | null {
  const checklistSetting = settings.checklistFile.trim();
  if (checklistSetting === "") return null;
  const checklistFile = NodePath.resolve(expandHome(checklistSetting, home));
  const boardSetting = settings.boardFile.trim();
  const boardFile =
    boardSetting === ""
      ? NodePath.join(NodePath.dirname(checklistFile), BOARD_FILE_NAME)
      : NodePath.resolve(expandHome(boardSetting, home));
  return { checklistFile, boardFile };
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

const nonNegativeInt = (value: unknown): number | undefined =>
  typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : undefined;

/** The board's `owners[ws].thread` per workstream. */
function parseBoardOwners(board: unknown): ReadonlyMap<string, string> {
  const owners = new Map<string, string>();
  const entries = asRecord(asRecord(board)?.owners);
  if (entries === undefined) return owners;
  for (const [ws, entry] of Object.entries(entries)) {
    const thread = asRecord(entry)?.thread;
    if (typeof thread === "string" && thread !== "") owners.set(ws, thread);
  }
  return owners;
}

/** Items from a parsed checklist file; entries that do not look like items are skipped. */
export function parseChecklistItems(
  data: unknown,
  owners: ReadonlyMap<string, string>,
): ReadonlyArray<ChecklistItem> {
  const raw = asRecord(data)?.items;
  if (!Array.isArray(raw)) return [];
  const items: ChecklistItem[] = [];
  for (const entry of raw) {
    const item = asRecord(entry);
    if (item === undefined) continue;
    const id = nonNegativeInt(item.id);
    const status = item.status;
    if (id === undefined || typeof item.title !== "string") continue;
    if (typeof status !== "string" || !STATUSES.has(status)) continue;
    const ws = typeof item.ws === "string" ? item.ws : "";
    items.push({
      id,
      parent: nonNegativeInt(item.parent) ?? null,
      title: item.title,
      ws,
      project: typeof item.project === "string" && item.project !== "" ? item.project : null,
      status: status as ChecklistStatus,
      note: typeof item.note === "string" ? item.note : "",
      hidden: item.hidden === true,
      updated: nonNegativeInt(item.updated) ?? 0,
      ownerThreadId: owners.get(ws) ?? null,
    });
  }
  return items;
}

/** Equal for equal snapshots, so a stream sends only changes. */
export const snapshotKey = (snapshot: ChecklistSnapshot): string => JSON.stringify(snapshot);

/** What clients show: the items with their owner threads, or why there are none. */
export function readChecklistSnapshot(paths: ChecklistPaths | null): ChecklistSnapshot {
  if (paths === null) return { state: "disabled", items: [] };
  const data = readJson(paths.checklistFile);
  if (data === undefined) return { state: "missing", items: [] };
  const owners = parseBoardOwners(readJson(paths.boardFile));
  return { state: "ok", items: parseChecklistItems(data, owners) };
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

async function acquireLock(
  lockPath: string,
): Promise<Awaited<ReturnType<typeof NodeFS.promises.open>>> {
  for (let attempt = 0; attempt < LOCK_RETRIES; attempt += 1) {
    try {
      return await NodeFS.promises.open(lockPath, "wx");
    } catch (cause) {
      if ((cause as NodeJS.ErrnoException).code !== "EEXIST") throw cause;
      try {
        const stat = await NodeFS.promises.stat(lockPath);
        if (Date.now() - stat.mtimeMs > LOCK_STALE_MS)
          await NodeFS.promises.rm(lockPath, { force: true });
      } catch {
        // The holder released it between the open and the stat.
      }
      await sleep(LOCK_RETRY_MS);
    }
  }
  throw new ChecklistError({
    reason: "lock_busy",
    message: `The checklist file is locked: ${lockPath}`,
  });
}

/** Sets an item's `hidden` flag under the checklist tool's lock protocol. */
export async function setChecklistHidden(
  paths: ChecklistPaths | null,
  input: ChecklistSetHiddenInput,
  nowSeconds: number = Math.floor(Date.now() / 1000),
): Promise<void> {
  if (paths === null) {
    throw new ChecklistError({ reason: "disabled", message: "The checklist is turned off." });
  }
  const lock = await acquireLock(`${paths.checklistFile}.lock`);
  try {
    const data = asRecord(readJson(paths.checklistFile));
    const items = Array.isArray(data?.items) ? (data.items as unknown[]) : [];
    const target = items.map(asRecord).find((item) => item?.id === input.id);
    if (data === undefined || target === undefined) {
      throw new ChecklistError({ reason: "not_found", message: `No checklist item #${input.id}.` });
    }
    target.hidden = input.hidden;
    target.updated = nowSeconds;
    const tmp = `${paths.checklistFile}.tmp`;
    try {
      await NodeFS.promises.writeFile(tmp, JSON.stringify(data, null, 1), "utf8");
      await NodeFS.promises.rename(tmp, paths.checklistFile);
    } catch (cause) {
      throw new ChecklistError({
        reason: "write_failed",
        message: cause instanceof Error ? cause.message : "Could not write the checklist file.",
      });
    }
  } finally {
    await lock.close();
    await NodeFS.promises.rm(`${paths.checklistFile}.lock`, { force: true });
  }
}

/**
 * Calls `onChange` when the checklist or board file is replaced or edited. The tool replaces the
 * file by rename, so the folder is watched and filtered by name. Returns the stop function.
 */
export function watchChecklistFiles(paths: ChecklistPaths, onChange: () => void): () => void {
  const names = new Set([
    NodePath.basename(paths.checklistFile),
    NodePath.basename(paths.boardFile),
  ]);
  const folders = new Set([
    NodePath.dirname(paths.checklistFile),
    NodePath.dirname(paths.boardFile),
  ]);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const notify = () => {
    clearTimeout(timer);
    timer = setTimeout(onChange, 150);
  };
  const watchers: NodeFS.FSWatcher[] = [];
  for (const folder of folders) {
    try {
      watchers.push(
        NodeFS.watch(folder, (_event, filename) => {
          if (filename === null || names.has(String(filename))) notify();
        }),
      );
    } catch {
      // A missing folder is picked up by the stream's slow re-read.
    }
  }
  return () => {
    clearTimeout(timer);
    for (const watcher of watchers) watcher.close();
  };
}
