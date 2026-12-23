import {
  McpIntegrationLookupInput,
  McpIntegrationReceipt,
  OrchestratorMcpFailure,
} from "@t3tools/contracts";
import { Tool, Toolkit } from "effect/ai";
import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";

import { McpInvocationContext } from "./McpInvocationContext.ts";
import * as McpToolAccess from "./McpToolAccess.ts";
import { commandIdFor, requests } from "./mcpIntegrationOperations.ts";

const lookupName = "t3_request_lookup";

const lookup = Effect.fn("McpIntegrationToolkit.lookup")(function* ({
  operation,
  clientRequestId,
}: McpIntegrationLookupInput) {
  const scope = yield* McpInvocationContext;
  if (scope.client?.integrationId === undefined)
    return yield* new OrchestratorMcpFailure({
      code: "capability_denied",
      message: "An integration credential is required.",
    });
  const id = yield* commandIdFor(scope, operation, clientRequestId);
  const registry = yield* requests;
  return yield* registry.lookup(id);
});

const lookupTool = Tool.make(lookupName, {
  description: "Read the durable status of an integration launch or send.",
  parameters: McpIntegrationLookupInput,
  success: McpIntegrationReceipt,
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies: [McpInvocationContext, Digest.Digest],
})
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true);

export const toolkit = Toolkit.make(lookupTool);
export const handlers = McpToolAccess.toLayer(toolkit, {
  t3_request_lookup: McpToolAccess.reads(lookup),
});

const launch = "t3_thread_launch";
const send = "t3_thread_send";
const integrationTools = new Set([lookupName, launch, send]);

const isToolMethod = (method: string) => {
  return method === "tools/list" || method === "tools/call";
};

export const allows = (enrolled: boolean, method: string, target: string) => {
  if (!enrolled) return target !== lookupName;
  return isToolMethod(method) && integrationTools.has(target);
};
