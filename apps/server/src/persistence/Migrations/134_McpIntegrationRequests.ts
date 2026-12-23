import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE mcp_integration_requests (
      command_id TEXT PRIMARY KEY,
      fingerprint TEXT NOT NULL,
      message_id TEXT,
      rejection TEXT
    )
  `;
});
