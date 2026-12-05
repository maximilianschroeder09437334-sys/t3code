import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE usage_limit_history (
    id INTEGER PRIMARY KEY,
    recorded_at TEXT NOT NULL,
    provider TEXT NOT NULL,
    account_id TEXT NOT NULL,
    account_label TEXT,
    window_id TEXT NOT NULL,
    window_kind TEXT NOT NULL,
    window_label TEXT NOT NULL,
    plan TEXT,
    used_percent REAL NOT NULL,
    resets_at TEXT,
    early_reset INTEGER NOT NULL DEFAULT 0
  )`;
  yield* sql`CREATE INDEX usage_limit_history_window ON usage_limit_history (provider, account_id, window_id, id)`;
  yield* sql`CREATE INDEX usage_limit_history_recorded ON usage_limit_history (recorded_at)`;
});
