import * as Schema from "effect/Schema";

import { MessageId, RunId, ThreadId } from "./baseSchemas.ts";
import { OrchestratorMcpClientRequestId } from "./orchestratorMcp.ts";

export const McpIntegrationOperation = Schema.Literals(["launch", "send"]);
export type McpIntegrationOperation = typeof McpIntegrationOperation.Type;

export const McpIntegrationLookupInput = Schema.Struct({
  operation: McpIntegrationOperation,
  clientRequestId: OrchestratorMcpClientRequestId,
});
export type McpIntegrationLookupInput = typeof McpIntegrationLookupInput.Type;

export const McpIntegrationReceipt = Schema.Struct({
  status: Schema.Literals(["not_found", "pending", "accepted", "rejected"]),
  threadId: Schema.optional(ThreadId),
  runId: Schema.optional(RunId),
  messageId: Schema.optional(MessageId),
});
export type McpIntegrationReceipt = typeof McpIntegrationReceipt.Type;
