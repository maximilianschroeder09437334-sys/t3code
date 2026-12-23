import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, expect, it } from "@effect/vitest";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as SqlClient from "effect/sql/SqlClient";

import * as ServerConfig from "../config.ts";
import * as ProcessRunner from "../processRunner.ts";
import * as ServerOwnership from "../serverOwnership.ts";
import { ensureCustomMigrationTables } from "./customMigrationLedger.ts";
import {
  BUILD_MIGRATION_HEAD,
  hasPendingMigrations,
  migrationManifest,
  runMigrations,
} from "./Migrations.ts";
import * as SqlitePersistence from "./Sqlite.ts";

const makeRecordingSqliteClientLayer = () => {
  const opened: Array<NodeSqliteClient.SqliteClientConfig> = [];
  const layer = Layer.succeed(SqlitePersistence.SqliteClientLayer, (config) => {
    opened.push(config);
    return NodeSqliteClient.layer(config);
  });
  return { opened, layer };
};

it.effect("upgrades an existing database on a read-write worker connection", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const tempDir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-sqlite-upgrade-" });
    const dbPath = path.join(tempDir, "state.sqlite");
    const recorded = makeRecordingSqliteClientLayer();

    yield* Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* sql`PRAGMA journal_mode = WAL;`;
      yield* runMigrations({ toMigrationInclusive: 81 });
    }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: dbPath })));

    yield* Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const rows = yield* sql<{ readonly migration_id: number; readonly name: string }>`
        SELECT migration_id, name FROM effect_sql_migrations ORDER BY migration_id
      `;
      assert.deepStrictEqual(
        rows.map((row) => [row.migration_id, row.name] as const),
        migrationManifest,
      );
      assert.deepStrictEqual(
        yield* sql`
          SELECT name FROM sqlite_schema WHERE type = 'index' AND name IN (
            'orchestration_v2_projection_nodes_parent_idx',
            'orchestration_v2_projection_nodes_provider_turn_idx',
            'orchestration_v2_projection_turn_items_provider_turn_idx'
          )
        `,
        [],
      );
    }).pipe(
      Effect.provide(
        SqlitePersistence.layerFromPath(dbPath).pipe(
          Layer.provide(Layer.merge(NodeServices.layer, recorded.layer)),
        ),
      ),
    );
    expect(recorded.opened).toContainEqual(
      expect.objectContaining({
        filename: dbPath,
        readerWorker: true,
        writerWorker: true,
      }),
    );
    expect(
      recorded.opened.some(
        (config) => config.filename === dbPath && config.writerWorker === true && !config.readonly,
      ),
    ).toBe(true);
  }).pipe(Effect.provide(NodeServices.layer)),
);

// A start that stopped after the last official migration, before the given fork migration finished.
const stopBeforeForkMigration = Effect.fn(function* (dbPath: string, id: number) {
  yield* Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`PRAGMA journal_mode = WAL;`;
    yield* runMigrations({ toMigrationInclusive: BUILD_MIGRATION_HEAD });
    yield* ensureCustomMigrationTables();
    yield* sql.unsafe(
      `CREATE TRIGGER stop_here BEFORE INSERT ON t3_custom_migrations WHEN NEW.migration_id = ${id} BEGIN SELECT RAISE(ABORT, 'stopped'); END`,
    );
    yield* Effect.flip(runMigrations());
    yield* sql`DROP TRIGGER stop_here`;
  }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: dbPath })));
});

const forkMigrationIds = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ readonly id: number }>`
    SELECT migration_id AS id FROM t3_custom_migrations ORDER BY migration_id
  `;
  return rows.map(({ id }) => id);
});

const allForkMigrationIds = [80, 82, 83, 84, 97, 98, 99, 100];

it.effect.each([80, 82, 100])(
  "finishes fork migrations from %s on after a start that stopped at the official head",
  (stoppedAt) =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const tempDir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-sqlite-fork-" });
      const dbPath = path.join(tempDir, "state.sqlite");
      yield* stopBeforeForkMigration(dbPath, stoppedAt);
      yield* Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        assert.deepStrictEqual(
          yield* sql`SELECT MAX(migration_id) AS id FROM effect_sql_migrations`,
          [{ id: BUILD_MIGRATION_HEAD }],
        );
        assert.deepStrictEqual(
          yield* forkMigrationIds,
          allForkMigrationIds.filter((id) => id < stoppedAt),
        );
      }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: dbPath })));

      yield* Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        assert.deepStrictEqual(yield* forkMigrationIds, allForkMigrationIds);
        assert.isFalse(yield* hasPendingMigrations());
        assert.deepStrictEqual(yield* sql`SELECT id FROM hook_resource_leases`, []);
      }).pipe(
        Effect.provide(
          SqlitePersistence.layerFromPath(dbPath).pipe(Layer.provide(NodeServices.layer)),
        ),
      );
    }).pipe(Effect.provide(NodeServices.layer)),
);

// Runs `before` ahead of the first statement that `isNext` picks, as another process could.
const interleave = <E>(
  client: SqlClient.SqlClient,
  isNext: (statement: string) => boolean,
  before: Effect.Effect<unknown, E, SqlClient.SqlClient>,
): SqlClient.SqlClient => {
  let done = false;
  return new Proxy(client, {
    apply: (target, self, args) => {
      const statement: Effect.Effect<unknown> = Reflect.apply(target, self, args);
      if (done || !isNext(String(args[0]))) return statement;
      done = true;
      return before.pipe(
        Effect.provideService(SqlClient.SqlClient, client),
        Effect.orDie,
        Effect.andThen(statement),
      );
    },
  });
};

it.effect("reads fork bookkeeping another process creates meanwhile as pending work", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* runMigrations({ toMigrationInclusive: BUILD_MIGRATION_HEAD });
    let statements = 0;
    let interleaved = true;
    for (let position = 1; interleaved; position++) {
      statements = 0;
      interleaved = false;
      const client = interleave(
        sql,
        () => ++statements === position,
        Effect.suspend(() => {
          interleaved = true;
          return ensureCustomMigrationTables();
        }),
      );
      assert.isTrue(
        yield* hasPendingMigrations().pipe(Effect.provideService(SqlClient.SqlClient, client)),
        `bookkeeping created before statement ${position}`,
      );
      yield* sql`DROP TABLE IF EXISTS t3_custom_migrations`;
      yield* sql`DROP TABLE IF EXISTS t3_custom_migration_legacy_ledger`;
    }
    assert.isAbove(statements, 3);
  }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
);

const ownT3Home = Effect.fn(function* () {
  const { serverRuntimeStatePath } = yield* ServerConfig.ServerConfig;
  // An empty home, so no boot service installed on this machine is read.
  const home = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped();
  yield* ServerOwnership.acquireServerOwnership(serverRuntimeStatePath).pipe(
    Effect.provide(ProcessRunner.layer),
    Effect.provideService(HostProcess.HomeDirectory, home),
    Effect.provideService(HostProcess.Environment, {}),
  );
});

const migrateTo = (toMigrationInclusive?: number) =>
  Effect.gen(function* () {
    const { dbPath } = yield* ServerConfig.ServerConfig;
    yield* runMigrations({ toMigrationInclusive }).pipe(
      Effect.provide(NodeSqliteClient.layer({ filename: dbPath })),
    );
  });

const latestRecordedMigrationId = Effect.gen(function* () {
  const { dbPath } = yield* ServerConfig.ServerConfig;
  const rows = yield* Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    return yield* sql<{ readonly id: number }>`
      SELECT MAX(migration_id) AS id FROM effect_sql_migrations
    `;
  }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: dbPath })));
  return rows[0]?.id;
});

const layerT3Home = ServerConfig.layerTest(process.cwd(), { prefix: "t3-sqlite-cli-" });

it.layer(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer))("layerCliConfig", (it) => {
  it.effect("does not migrate a T3 home a running server owns", () =>
    Effect.gen(function* () {
      const recorded = BUILD_MIGRATION_HEAD - 1;
      yield* migrateTo(recorded);
      yield* ownT3Home();

      const opened = yield* Effect.void.pipe(
        Effect.provide(SqlitePersistence.layerCliConfig),
        Effect.result,
      );

      assert.equal(yield* latestRecordedMigrationId, recorded);
      assert.equal(opened._tag, "Failure");
      if (opened._tag === "Failure") {
        assert.instanceOf(opened.failure, SqlitePersistence.ServerOwnsDatabaseError);
      }
    }).pipe(Effect.scoped, Effect.provide(layerT3Home)),
  );

  it.effect("finishes fork migrations only once no running server owns the T3 home", () =>
    Effect.gen(function* () {
      const { dbPath } = yield* ServerConfig.ServerConfig;
      const fs = yield* FileSystem.FileSystem;
      yield* stopBeforeForkMigration(dbPath, 82);
      const before = yield* fs.readFile(dbPath);

      yield* Effect.gen(function* () {
        yield* ownT3Home();
        const failure = yield* Effect.void.pipe(
          Effect.provide(SqlitePersistence.layerCliConfig),
          Effect.flip,
        );
        assert.instanceOf(failure, SqlitePersistence.ServerOwnsDatabaseError);
        assert.deepEqual(yield* fs.readFile(dbPath), before);
      }).pipe(Effect.scoped);

      assert.deepStrictEqual(
        yield* forkMigrationIds.pipe(Effect.provide(SqlitePersistence.layerCliConfig)),
        allForkMigrationIds,
      );
    }).pipe(Effect.provide(layerT3Home)),
  );

  it.effect("does not open a database a newer build upgrades past this one meanwhile", () =>
    Effect.gen(function* () {
      const { dbPath } = yield* ServerConfig.ServerConfig;
      yield* migrateTo();
      yield* Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* sql`DELETE FROM effect_sql_migrations WHERE migration_id = ${BUILD_MIGRATION_HEAD}`;
      }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: dbPath })));
      yield* ownT3Home();

      let upgraded = false;
      const upgrade = Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const [, name] = migrationManifest.at(-1)!;
        yield* sql`INSERT INTO effect_sql_migrations (migration_id, name)
          VALUES (${BUILD_MIGRATION_HEAD}, ${name}), (${BUILD_MIGRATION_HEAD + 1}, 'FutureLayout')`;
        upgraded = true;
      });
      const upgradedDuringSetup = Layer.succeed(SqlitePersistence.SqliteClientLayer, (config) =>
        Layer.effect(
          SqlClient.SqlClient,
          Effect.map(SqlClient.SqlClient, (client) =>
            interleave(
              client,
              (statement) => statement.includes("PRAGMA checkpoint_fullfsync"),
              upgrade,
            ),
          ),
        ).pipe(Layer.provide(NodeSqliteClient.layer(config))),
      );
      const failure = yield* Effect.void.pipe(
        Effect.provide(SqlitePersistence.layerCliConfig.pipe(Layer.provide(upgradedDuringSetup))),
        Effect.flip,
      );
      assert.isTrue(upgraded);
      assert.instanceOf(failure, SqlitePersistence.ServerOwnsDatabaseError);
    }).pipe(Effect.scoped, Effect.provide(layerT3Home)),
  );

  it.effect("rejects a newer schema before changing the journal mode or clearing statistics", () =>
    Effect.gen(function* () {
      const { dbPath } = yield* ServerConfig.ServerConfig;
      const fs = yield* FileSystem.FileSystem;
      yield* migrateTo();
      yield* Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* sql`INSERT INTO effect_sql_migrations (migration_id, name)
          VALUES (${BUILD_MIGRATION_HEAD + 1}, 'FutureLayout')`;
        yield* sql`ANALYZE`;
      }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: dbPath })));

      const before = yield* fs.readFile(dbPath);
      const failure = yield* Effect.void.pipe(
        Effect.provide(SqlitePersistence.layerCliConfig),
        Effect.flip,
      );
      assert.include(failure.message, "FutureLayout");
      assert.deepEqual(yield* fs.readFile(dbPath), before);
    }).pipe(Effect.provide(layerT3Home)),
  );

  it.effect("refuses a migration committed only in the WAL without checkpointing it", () =>
    Effect.gen(function* () {
      const { dbPath } = yield* ServerConfig.ServerConfig;
      const fs = yield* FileSystem.FileSystem;
      yield* migrateTo();
      // Save a crash snapshot before closing the last connection checkpoints the WAL.
      const { main, wal } = yield* Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* sql`PRAGMA journal_mode = WAL`;
        const main = yield* fs.readFile(dbPath);
        yield* sql`INSERT INTO effect_sql_migrations (migration_id, name)
          VALUES (${BUILD_MIGRATION_HEAD + 1}, 'FutureInWal')`;
        return { main, wal: yield* fs.readFile(`${dbPath}-wal`) };
      }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: dbPath })));
      yield* fs.writeFile(dbPath, main);
      yield* fs.writeFile(`${dbPath}-wal`, wal);

      const recorded = makeRecordingSqliteClientLayer();
      const failure = yield* Effect.void.pipe(
        Effect.provide(SqlitePersistence.layerCliConfig.pipe(Layer.provide(recorded.layer))),
        Effect.flip,
      );
      assert.include(failure.message, "FutureInWal");
      expect(recorded.opened).toContainEqual(
        expect.objectContaining({ filename: dbPath, readonly: true }),
      );
      expect(recorded.opened.some((config) => !config.readonly)).toBe(false);
      assert.deepEqual(yield* fs.readFile(dbPath), main);
      assert.deepEqual(yield* fs.readFile(`${dbPath}-wal`), wal);
    }).pipe(Effect.provide(layerT3Home)),
  );

  it.effect("opens a current T3 home while a running server owns it", () =>
    Effect.gen(function* () {
      const { dbPath } = yield* ServerConfig.ServerConfig;
      const fs = yield* FileSystem.FileSystem;
      yield* migrateTo();
      // The first open switches the fixture to WAL, as the server's own start does.
      yield* Effect.void.pipe(Effect.provide(SqlitePersistence.layerCliConfig));
      yield* ownT3Home();
      const before = yield* fs.readFile(dbPath);

      yield* Effect.void.pipe(Effect.provide(SqlitePersistence.layerCliConfig));

      assert.deepEqual(yield* fs.readFile(dbPath), before);
    }).pipe(Effect.scoped, Effect.provide(layerT3Home)),
  );
});
