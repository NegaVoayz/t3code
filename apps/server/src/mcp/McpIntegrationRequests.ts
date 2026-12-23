import {
  type CommandId,
  type McpIntegrationReceipt,
  type MessageId,
  OrchestratorMcpFailure,
  type RunId,
  type ThreadId,
} from "@t3tools/contracts";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

interface Reservation {
  readonly commandId: CommandId;
  readonly fingerprint: string;
  readonly messageId?: MessageId;
}

type Result<A> = Effect.Effect<A, OrchestratorMcpFailure>;
const unavailable = () =>
  new OrchestratorMcpFailure({
    code: "orchestration_error",
    message: "The integration request record is unavailable.",
  });

export class McpIntegrationRequests extends Context.Service<
  McpIntegrationRequests,
  {
    readonly reserve: (input: Reservation) => Result<string | null>;
    readonly reject: (id: CommandId, message: string) => Result<void>;
    readonly lookup: (id: CommandId) => Result<McpIntegrationReceipt>;
  }
>()("t3/mcp/McpIntegrationRequests") {}

interface LookupRow {
  readonly status: "accepted" | "rejected" | null;
  readonly threadId: ThreadId | null;
  readonly messageId: MessageId | null;
  readonly runId: RunId | null;
  readonly expectedMessageId: MessageId | null;
  readonly rejection: string | null;
}

const hasCommittedMessage = (row: LookupRow) =>
  row.expectedMessageId === null || row.runId !== null;

const isRejected = (row: LookupRow) =>
  row.status === "rejected" || (row.status === null && row.rejection !== null);

const acceptedResult = (row: LookupRow, threadId: ThreadId) => ({
  status: "accepted" as const,
  threadId,
  ...(row.messageId === null ? {} : { messageId: row.messageId }),
  ...(row.runId === null ? {} : { runId: row.runId }),
});

const committedResult = (row: LookupRow): McpIntegrationReceipt => {
  if (row.threadId === null) return { status: "pending" };
  if (!hasCommittedMessage(row)) {
    return { status: "pending", threadId: row.threadId };
  }
  return acceptedResult(row, row.threadId);
};

const knownResult = (row: LookupRow): McpIntegrationReceipt => {
  if (isRejected(row)) return { status: "rejected" };
  if (row.status === "accepted") return committedResult(row);
  return { status: "pending" };
};

const lookupResult = (row: LookupRow | undefined): McpIntegrationReceipt =>
  row === undefined ? { status: "not_found" } : knownResult(row);

export const layer = Layer.effect(
  McpIntegrationRequests,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const reserve = Effect.fn("McpIntegrationRequests.reserve")(function* ({
      commandId,
      fingerprint,
      messageId,
    }: Reservation) {
      yield* sql`
        INSERT INTO mcp_integration_requests (
          command_id, fingerprint, message_id
        )
        VALUES (${commandId}, ${fingerprint}, ${messageId ?? null})
        ON CONFLICT(command_id) DO NOTHING
      `.pipe(Effect.mapError(unavailable));
      const [row] = yield* sql<{
        readonly fingerprint: string;
        readonly rejection: string | null;
      }>`
        SELECT i.fingerprint,
          CASE WHEN r.status = 'accepted' THEN NULL ELSE i.rejection END
            AS rejection
        FROM mcp_integration_requests i
        LEFT JOIN orchestration_command_receipts r
          ON i.command_id = r.command_id
        WHERE i.command_id = ${commandId}
      `.pipe(NodeSqliteClient.readOnly, Effect.mapError(unavailable));
      if (row?.fingerprint !== fingerprint)
        return yield* new OrchestratorMcpFailure({
          code: "request_conflict",
          message: "This request key is already bound to a different payload.",
        });
      return row.rejection;
    });

    return McpIntegrationRequests.of({
      reserve,
      reject: Effect.fn("McpIntegrationRequests.reject")((id, message) =>
        sql`
        UPDATE mcp_integration_requests SET rejection = ${message}
        WHERE command_id = ${id} AND rejection IS NULL
      `.pipe(Effect.asVoid, Effect.mapError(unavailable)),
      ),
      lookup: Effect.fn("McpIntegrationRequests.lookup")((id) =>
        sql<LookupRow>`
        SELECT
          COALESCE(initial_message.status, r.status) AS status,
          r.aggregate_id AS "threadId",
          COALESCE(m.message_id, json_extract(e.payload_json, '$.id'))
            AS "messageId",
          COALESCE(m.run_id, json_extract(e.payload_json, '$.runId'))
            AS "runId",
          i.message_id AS "expectedMessageId",
          i.rejection
        FROM mcp_integration_requests i
        LEFT JOIN orchestration_command_receipts r
          ON i.command_id = r.command_id AND r.aggregate_kind = 'thread'
        LEFT JOIN orchestration_command_receipts initial_message
          ON initial_message.command_id = (i.command_id || ':initial-message')
          AND initial_message.aggregate_id = r.aggregate_id
        LEFT JOIN orchestration_v2_projection_messages m
          ON i.message_id = m.message_id AND r.aggregate_id = m.thread_id
        LEFT JOIN orchestration_events e ON e.sequence = (
          SELECT sequence FROM orchestration_events
          WHERE m.message_id IS NULL
            AND command_id = COALESCE(initial_message.command_id, i.command_id)
            AND aggregate_kind = 'thread' AND stream_id = r.aggregate_id
            AND event_type = 'message.updated'
            AND json_extract(payload_json, '$.id') = i.message_id
          ORDER BY sequence LIMIT 1
        )
        WHERE i.command_id = ${id}
      `.pipe(
          NodeSqliteClient.readOnly,
          Effect.map((rows) => lookupResult(rows[0])),
          Effect.mapError(unavailable),
        ),
      ),
    });
  }),
);
