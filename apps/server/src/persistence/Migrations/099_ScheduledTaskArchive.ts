import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  // A task listed here is archived by hand. A separate table keeps scheduled_tasks unchanged.
  yield* sql`CREATE TABLE scheduled_task_archive (
    task_id TEXT PRIMARY KEY NOT NULL,
    archived_at TEXT NOT NULL
  )`;
});
