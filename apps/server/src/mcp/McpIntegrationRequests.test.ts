import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import { CommandId, MessageId, RunId, ThreadId } from "@t3tools/contracts";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

import {
  layer as receiptsLayer,
  OrchestrationCommandReceiptRepository as Receipts,
} from "../persistence/OrchestrationCommandReceipts.ts";
import { runMigrations } from "../persistence/Migrations.ts";
import {
  McpIntegrationRequests as Requests,
  layer as requestsLayer,
} from "./McpIntegrationRequests.ts";

const sqlLayer = NodeSqliteClient.layer({ filename: ":memory:" });
const combined = Layer.mergeAll(requestsLayer, receiptsLayer);
const services = combined.pipe(Layer.provideMerge(sqlLayer));
const commandId = CommandId.make("fixture-command");
const messageId = MessageId.make("fixture-message");
const threadId = ThreadId.make("thread-1");
const runId = RunId.make("run-1");
const request = { commandId, fingerprint: "original", messageId };

it.effect("reserves one fingerprint per command through migration", () =>
  Effect.gen(function* () {
    const { lookup, reserve, reject } = yield* Requests;
    yield* runMigrations({ toMigrationInclusive: 133 });
    const migrations = yield* runMigrations();
    assert.deepStrictEqual(migrations, [[134, "McpIntegrationRequests"]]);
    assert.deepStrictEqual(yield* lookup(commandId), { status: "not_found" });

    const identical = yield* Effect.all([reserve(request), reserve(request)], {
      concurrency: "unbounded",
    });
    assert.deepStrictEqual(identical, [null, null]);
    assert.deepStrictEqual(yield* lookup(commandId), { status: "pending" });
    const changed = { ...request, fingerprint: "different" };
    const conflict = yield* Effect.flip(reserve(changed));
    assert.strictEqual(conflict.code, "request_conflict");
    yield* reject(commandId, "Rejected by fixture");
    assert.deepStrictEqual(yield* lookup(commandId), { status: "rejected" });
    assert.strictEqual(yield* reserve(request), "Rejected by fixture");
  }).pipe(Effect.provide(services)),
);

it.effect("reads accepted message IDs from the original command events", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const receipts = yield* Receipts;
    const requests = yield* Requests;
    yield* runMigrations();
    yield* requests.reserve(request);
    const now = "2026-02-05T12:00:00.000Z";
    yield* receipts.upsert({
      commandId,
      aggregateId: threadId,
      aggregateKind: "thread",
      commandType: "message.dispatch",
      acceptedAt: now,
      resultSequence: 1,
      status: "accepted",
      error: null,
    });
    const payload = JSON.stringify({ id: messageId, runId });
    yield* sql`
      INSERT INTO orchestration_events (
        event_id, aggregate_kind, stream_id, stream_version, event_type,
        occurred_at, command_id, actor_kind, payload_json, metadata_json
      )
      VALUES (
        'fixture-event', 'thread', ${threadId}, 1, 'message.updated',
        ${now}, ${commandId}, 'agent', ${payload}, '{}'
      )
    `;
    assert.deepStrictEqual(yield* requests.lookup(commandId), {
      status: "accepted",
      threadId,
      messageId,
      runId,
    });
  }).pipe(Effect.provide(services)),
);
