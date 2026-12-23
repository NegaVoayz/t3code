import { CommandId, MessageId } from "@t3tools/contracts";
import { OrchestratorMcpFailure } from "@t3tools/contracts";
import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as Hex from "effect/encoding/Hex";

export const sha256 = Effect.fn("mcp.sha256")(function* (value: string) {
  const crypto = yield* Digest.Digest;
  const bytes = new TextEncoder().encode(value);
  const digest = yield* crypto.digest(Digest.sha256, bytes).pipe(
    Effect.mapError(
      () =>
        new OrchestratorMcpFailure({
          code: "orchestration_error",
          message: "Unable to calculate the MCP request identity.",
        }),
    ),
  );
  return Hex.encode(digest);
});

export const launchCommandId = (namespace: string, key: string) =>
  sha256(JSON.stringify([namespace, key])).pipe(
    Effect.map((digest) => CommandId.make(`mcp:launch:${digest}`)),
  );

interface OperationKey {
  readonly scope: { readonly requestNamespace: string };
  readonly requestKey: string;
  readonly operation: string;
  readonly index?: number;
}

const parts = ({ scope, requestKey, operation }: OperationKey) =>
  [scope.requestNamespace, operation, requestKey].map(encodeURIComponent);

export const stableCommandId = (input: OperationKey): CommandId =>
  CommandId.make(
    [
      "command",
      "mcp",
      ...parts(input),
      ...(input.index === undefined ? [] : [String(input.index)]),
    ].join(":"),
  );

export const stableOperationMessageId = (input: OperationKey): MessageId =>
  MessageId.make(["message", "mcp", ...parts(input)].join(":"));
