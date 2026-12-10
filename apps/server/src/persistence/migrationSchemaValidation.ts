import * as Effect from "effect/Effect";
import * as Migrator from "effect/sql/Migrator";
import * as SqlClient from "effect/sql/SqlClient";
import catalog from "./migrationSchemaCatalog.json" with { type: "json" };

// Official histories are written by scripts/generate-migration-schema-catalog.ts; add new ids with it.
// Deduplicated sqlite_master definitions retain constraints, index predicates and trigger bodies.
const histories: Readonly<Record<string, readonly number[]>> = catalog.histories;
export const normalizeSchemaSql = (sql: string | null) =>
  (sql?.match(/'(?:''|[^'])*'|"(?:""|[^"])*"|`[^`]*`|\[[^\]]*\]|[^\s'"`[]+/g) ?? []).join(" ");

export const validateMigrationSchema = Effect.fn("validateMigrationSchema")(function* (
  history: string,
  customIds: readonly number[],
  options: {
    readonly allowPendingRepairs?: boolean;
    readonly acceptLegacyHooks80?: boolean;
  } = {},
) {
  const sql = yield* SqlClient.SqlClient;
  const actual = yield* sql<{
    readonly type: string;
    readonly name: string;
    readonly tbl_name: string;
    readonly sql: string | null;
  }>`SELECT type, name, tbl_name, sql FROM sqlite_master WHERE substr(name, 1, 7) != 'sqlite_'`;
  const noFts = !actual.some((row) => row.name === "orchestration_v2_message_search");
  const key = noFts && histories[`nofts${history}`] !== undefined ? `nofts${history}` : history;
  const ids = histories[history === "custom" ? "0" : key];
  if (ids === undefined)
    return yield* new Migrator.MigrationError({
      kind: "BadState",
      message: "Unknown schema history. Nothing was changed.",
    });
  // `alt` entries are the same history reached through another build's version of a module's
  // helpers (a fresh install versus an upgraded database). `repair` entries are exact schemas
  // that a pending official module supports.
  const variants = Object.keys(histories).filter(
    (name) =>
      name.startsWith(`alt${key}-`) ||
      (options.allowPendingRepairs !== false &&
        key === history &&
        name.startsWith(`repair${history}-`)),
  );
  // The verified four-entry legacy hook ledger used the pre-81 FTS update trigger.
  // Migration 81 replaces it. No other history can select this exact variant.
  if (key === "80" && options.acceptLegacyHooks80 === true) variants.push("legacyHooks80");
  const candidates = [ids, ...variants.map((key) => histories[key]!)].map((ids) =>
    [...ids, ...customIds.flatMap((id) => histories[`custom${id}`] ?? [])].map(
      (id) => catalog.objects[id]!,
    ),
  );
  const officialNames = new Set(
    Object.entries(histories)
      .filter(([key]) => !key.startsWith("custom"))
      .flatMap(([, ids]) => ids.map((id) => catalog.objects[id]!.name)),
  );
  // A custom index on an official table is checked by the custom ledger's own validation.
  const customNames = new Set(
    Object.entries(histories)
      .filter(([key]) => key.startsWith("custom"))
      .flatMap(([, ids]) => ids.map((id) => catalog.objects[id]!.name)),
  );
  for (const expected of candidates) {
    const tables = new Set(expected.filter((row) => row.type === "table").map((row) => row.name));
    const mismatch = expected.some(
      (row) =>
        !actual.some(
          (a) =>
            a.type === row.type &&
            a.name === row.name &&
            normalizeSchemaSql(a.sql) === normalizeSchemaSql(row.sql),
        ),
    );
    const extra = actual.some(
      (row) =>
        (tables.has(row.tbl_name) || (history !== "custom" && officialNames.has(row.name))) &&
        !expected.some((e) => e.type === row.type && e.name === row.name) &&
        !(history !== "custom" && row.type === "index" && customNames.has(row.name)),
    );
    if (!mismatch && !extra) return;
  }
  return yield* new Migrator.MigrationError({
    kind: "BadState",
    message: "Unexpected recorded schema objects. Nothing was changed.",
  });
});
