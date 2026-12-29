#!/usr/bin/env node
// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-json-in-effect -- offline generator for a checked-in catalog.
/**
 * Adds the schema histories `migrationSchemaValidation.ts` needs after new official migrations
 * arrive. It only appends: recorded histories are what shipped databases look like.
 *
 *   node scripts/generate-migration-schema-catalog.ts          write missing histories
 *   node scripts/generate-migration-schema-catalog.ts --check  fail when any is missing
 */
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeURL from "node:url";

import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as SqlError from "effect/sql/SqlError";

import { migrationEntries } from "../src/persistence/Migrations.ts";
import { normalizeSchemaSql } from "../src/persistence/migrationSchemaValidation.ts";

const CATALOG_PATH = NodeURL.fileURLToPath(
  new URL("../src/persistence/migrationSchemaCatalog.json", import.meta.url),
);
const FTS_TABLE = "orchestration_v2_message_search";
// Builds without FTS5 differ from migration 69 on.
const FIRST_NO_FTS_ID = 69;

// Schemas a pending official module accepts because an earlier build shipped part of it.
const repairs = [
  {
    key: "repair103-folders",
    through: 103,
    module: "104_ProjectionProjectsTrackedFolders",
    statement:
      "ALTER TABLE projection_projects ADD COLUMN tracked_folders_json TEXT NOT NULL DEFAULT '[]'",
  },
];

interface SchemaObject {
  readonly type: string;
  readonly name: string;
  readonly tbl_name: string;
  readonly sql: string | null;
}

export interface SchemaCatalog {
  objects: SchemaObject[];
  histories: Record<string, number[]>;
  repairSources: Record<
    string,
    { through: number; pendingModules: Array<{ module: string; sha256: string }> }
  >;
}

class NoFtsSchemaError extends Schema.TaggedError<NoFtsSchemaError>()("NoFtsSchemaError", {
  history: Schema.String,
}) {
  override get message() {
    return `Migration ${this.history} creates the search index on a database without FTS5.`;
  }
}

const identity = (object: SchemaObject) =>
  `${object.type}|${object.name}|${object.tbl_name}|${normalizeSchemaSql(object.sql)}`;
const signature = (objects: ReadonlyArray<SchemaObject>) =>
  objects.map(identity).toSorted().join("\n");

const capture = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  return yield* sql<SchemaObject>`SELECT type, name, tbl_name, sql FROM sqlite_master
    WHERE substr(name, 1, 7) != 'sqlite_' AND tbl_name != 'effect_sql_migrations'`;
});

// Virtual tables go first because they create their own shadow tables.
const creationRank = (object: SchemaObject) => {
  if (object.sql?.startsWith("CREATE VIRTUAL TABLE")) return 0;
  return ["table", "index", "view", "trigger"].indexOf(object.type) + 1;
};

export const materialize = Effect.fn("generateMigrationSchemaCatalog.materialize")(function* (
  objects: ReadonlyArray<SchemaObject>,
) {
  const sql = yield* SqlClient.SqlClient;
  for (const object of objects.toSorted((a, b) => creationRank(a) - creationRank(b))) {
    if (object.sql === null) continue;
    const existing = yield* sql`SELECT 1 FROM sqlite_master WHERE name = ${object.name}`;
    if (existing.length === 0) yield* sql.unsafe(object.sql);
  }
});

// Answers as SQLite without these FTS5 options does, so migration 69 takes its own fallback.
const withoutFts = Effect.fn("generateMigrationSchemaCatalog.withoutFts")(function* <A, E, R>(
  effect: Effect.Effect<A, E, R>,
) {
  const sql = yield* SqlClient.SqlClient;
  const unsupported = new Proxy(sql, {
    apply(target, thisArg, args) {
      if (String(args[0]).includes(`CREATE VIRTUAL TABLE ${FTS_TABLE}`)) {
        return Effect.fail(
          new SqlError.SqlError({ reason: new SqlError.SqlSyntaxError({ cause: { errcode: 1 } }) }),
        );
      }
      return Reflect.apply(target, thisArg, args);
    },
  });
  return yield* effect.pipe(Effect.provideService(SqlClient.SqlClient, unsupported));
});

const memoryDatabase = () => NodeSqliteClient.layer({ filename: ":memory:" });

/** Appends every missing history to `catalog` and returns the added keys. */
export const extendSchemaCatalog = Effect.fn("generateMigrationSchemaCatalog.extend")(function* (
  catalog: SchemaCatalog,
) {
  const { histories, objects } = catalog;
  const indexes = new Map<string, number>();
  objects.forEach((object, index) => {
    if (!indexes.has(identity(object))) indexes.set(identity(object), index);
  });
  const indexOf = (object: SchemaObject) => {
    const known = indexes.get(identity(object));
    if (known !== undefined) return known;
    indexes.set(identity(object), objects.length);
    return objects.push({ ...object }) - 1;
  };
  const schemaOf = (key: string) => histories[key]!.map((index) => objects[index]!);
  const keysAt = (prefix: string, id: number) =>
    Object.keys(histories).filter(
      (key) => key === `${prefix}${id}` || key.startsWith(`alt${prefix}${id}-`),
    );
  const added: string[] = [];

  for (const noFts of [false, true]) {
    const prefix = noFts ? "nofts" : "";
    // A fresh install by this checkout, carried forward one migration at a time.
    const fresh = yield* Layer.build(memoryDatabase());
    for (const [id, , load] of migrationEntries) {
      const { default: migration } = yield* Effect.promise(load);
      const migrate = Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* sql.withTransaction(migration);
      });
      const run = noFts && id === FIRST_NO_FTS_ID ? withoutFts(migrate) : migrate;
      const freshSchema = yield* run.pipe(Effect.andThen(capture), Effect.provide(fresh));
      if (noFts && id < FIRST_NO_FTS_ID) continue;

      // Upgrades: every schema already recorded one step back, plus this migration.
      const previous = id - 1;
      const parents = keysAt(noFts && previous >= FIRST_NO_FTS_ID ? prefix : "", previous);
      if (!noFts) {
        parents.push(
          ...Object.keys(histories).filter((key) => key.startsWith(`repair${previous}-`)),
        );
        if (previous === 80 && histories.legacyHooks80) parents.push("legacyHooks80");
      }
      const schemas: Array<ReadonlyArray<SchemaObject>> = yield* Effect.forEach(parents, (parent) =>
        materialize(schemaOf(parent)).pipe(
          Effect.andThen(run),
          Effect.andThen(capture),
          Effect.provide(memoryDatabase()),
        ),
      );
      schemas.push(freshSchema);

      const known = new Set(keysAt(prefix, id).map((key) => signature(schemaOf(key))));
      for (const schema of schemas) {
        if (noFts && schema.some((object) => object.name === FTS_TABLE)) {
          return yield* new NoFtsSchemaError({ history: String(id) });
        }
        if (known.has(signature(schema))) continue;
        known.add(signature(schema));
        let key = `${prefix}${id}`;
        for (let n = 1; histories[key] !== undefined; n++) key = `alt${prefix}${id}-${n}`;
        histories[key] = schema.map(indexOf);
        added.push(key);
      }

      for (const repair of noFts ? [] : repairs) {
        if (repair.through !== id || histories[repair.key] !== undefined) continue;
        const schema = yield* Effect.gen(function* () {
          yield* materialize(schemaOf(String(id)));
          const sql = yield* SqlClient.SqlClient;
          yield* sql.unsafe(repair.statement);
          return yield* capture;
        }).pipe(Effect.provide(memoryDatabase()));
        histories[repair.key] = schema.map(indexOf);
        const source = new URL(
          `../src/persistence/Migrations/${repair.module}.ts`,
          import.meta.url,
        );
        catalog.repairSources[repair.key] = {
          through: id,
          pendingModules: [
            {
              module: repair.module,
              sha256: NodeCrypto.createHash("sha256")
                .update(NodeFS.readFileSync(source))
                .digest("hex"),
            },
          ],
        };
        added.push(repair.key);
      }
    }
  }
  return added;
});

const main = Effect.gen(function* () {
  const check = process.argv.includes("--check");
  const catalog = JSON.parse(NodeFS.readFileSync(CATALOG_PATH, "utf8")) as SchemaCatalog;
  const added = yield* extendSchemaCatalog(catalog);
  if (added.length === 0) {
    yield* Console.log("Migration schema catalog is complete.");
    return;
  }
  if (check) {
    yield* Console.error(`Migration schema catalog lacks: ${added.join(", ")}`);
    process.exitCode = 1;
    return;
  }
  NodeFS.writeFileSync(CATALOG_PATH, `${JSON.stringify(catalog, null, 2)}\n`);
  yield* Console.log(`Added ${added.length} histories: ${added.join(", ")}`);
  yield* Console.log("Format the file with `vp fmt` before committing.");
});

if (import.meta.main) {
  main.pipe(Effect.scoped, NodeRuntime.runMain);
}
