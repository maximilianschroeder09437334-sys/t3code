import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  // The takeover reconciler checks each subagent child for its delivered result every minute;
  // without this the check reads every transfer row the child ever sent.
  yield* sql`CREATE INDEX custom_context_transfers_subagent_result_idx
    ON orchestration_v2_projection_context_transfers(source_thread_id, target_thread_id)
    WHERE type = 'subagent_result'`;
});
