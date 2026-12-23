import {
  type CommandId,
  MessageId,
  type McpIntegrationOperation,
  OrchestratorMcpFailure,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import * as Invocation from "./McpInvocationContext.ts";
import { firstLineTitle } from "./firstLineTitle.ts";
import { McpIntegrationRequests } from "./McpIntegrationRequests.ts";
import {
  launchCommandId,
  sha256,
  stableCommandId,
  stableOperationMessageId,
} from "./mcpOperationIds.ts";

type Scope = Invocation.McpInvocationScope;
type Operation = McpIntegrationOperation;

const denied = (message: string) =>
  new OrchestratorMcpFailure({ code: "capability_denied", message });

export const requests = Effect.serviceOption(McpIntegrationRequests).pipe(
  Effect.flatMap(
    Option.match({
      onNone: () => Effect.fail(denied("Integration requests unavailable.")),
      onSome: Effect.succeed,
    }),
  ),
);

const forSend = (scope: Scope, requestKey: string) => ({
  scope,
  requestKey,
  operation: "thread-send",
});

export const commandIdFor = (scope: Scope, kind: Operation, key: string) =>
  kind === "launch"
    ? launchCommandId(scope.requestNamespace, key)
    : Effect.succeed(stableCommandId(forSend(scope, key)));

const isRecord = (val: unknown): val is Record<string, unknown> =>
  typeof val === "object" && val !== null && !Array.isArray(val);

const orderKeys = (_key: string, value: unknown) =>
  isRecord(value)
    ? Object.fromEntries(
        Object.keys(value)
          .sort()
          .map((key) => [key, value[key]]),
      )
    : value;

interface KeyedInput {
  readonly clientRequestId?: string | undefined;
  readonly message?: string | undefined;
  readonly attachments?: ReadonlyArray<unknown> | undefined;
}

interface TrackedInput {
  readonly operation: McpIntegrationOperation;
  readonly input: KeyedInput;
  readonly semantics: unknown;
}

const hasLaunchMessage = (input: KeyedInput) =>
  Boolean(input.message?.trim() || input.attachments?.length);

const messageFor = (
  scope: Scope,
  key: string,
  commandId: CommandId,
  { operation, input }: TrackedInput,
) => {
  if (operation === "send") {
    return stableOperationMessageId(forSend(scope, key));
  }
  return hasLaunchMessage(input) ? MessageId.make(commandId) : undefined;
};

const reservationMessage = (messageId: MessageId | undefined) =>
  messageId === undefined ? {} : { messageId };

const reserveRequest = Effect.fn("mcp.reserveRequest")(function* (
  scope: Scope,
  tracked: TrackedInput,
) {
  const { operation, input, semantics } = tracked;
  const key = input.clientRequestId;
  if (key === undefined)
    return yield* new OrchestratorMcpFailure({
      code: "invalid_request",
      message: "Integration launch and send require clientRequestId.",
    });
  const store = yield* requests;
  const commandId = yield* commandIdFor(scope, operation, key);
  const messageId = messageFor(scope, key, commandId, tracked);
  // @effect-diagnostics-next-line globalJsonInEffect:off - Stable JSON digest.
  const fingerprint = yield* sha256(JSON.stringify(semantics, orderKeys));
  const rejection = yield* store.reserve({
    commandId,
    fingerprint,
    ...reservationMessage(messageId),
  });
  if (rejection !== null)
    return yield* new OrchestratorMcpFailure({
      code: "invalid_request",
      message: rejection,
    });
  return (error: OrchestratorMcpFailure) =>
    error.code === "invalid_request"
      ? store.reject(commandId, error.message).pipe(Effect.ignore)
      : Effect.void;
});

const trackOperation = Effect.fn("mcp.trackOperation")(function* <A, R>(
  tracked: TrackedInput,
  run: Effect.Effect<A, OrchestratorMcpFailure, R>,
) {
  const scope = yield* Invocation.McpInvocationContext;
  if (scope.client?.integrationId === undefined) return yield* run;
  const reject = yield* reserveRequest(scope, tracked);
  return yield* run.pipe(Effect.tapError(reject));
});

interface LaunchInput extends KeyedInput {
  readonly title: string;
  readonly generateTitle?: boolean | undefined;
  readonly scratch?: boolean | undefined;
  readonly delegatedFrom?: unknown;
  readonly workflowRun?: unknown;
}

const launchMessage = (input: KeyedInput) =>
  hasLaunchMessage(input) ? (input.message ?? "") : undefined;

const launchSemantics = ({
  clientRequestId: _key,
  delegatedFrom: _delegated,
  workflowRun: _workflow,
  title,
  message,
  attachments,
  generateTitle,
  scratch,
  ...fields
}: LaunchInput) => ({
  ...fields,
  title: firstLineTitle(title) ?? title,
  message: launchMessage({ message, attachments }),
  attachments: attachments ?? [],
  generateTitle: generateTitle ?? false,
  scratch: scratch ?? false,
});

export const trackLaunch = <A, R>(
  input: LaunchInput,
  run: Effect.Effect<A, OrchestratorMcpFailure, R>,
) =>
  trackOperation(
    {
      operation: "launch",
      input,
      semantics: launchSemantics(input),
    },
    run,
  );

interface SendInput extends KeyedInput {
  readonly mode?: string | undefined;
  readonly freshContext?: boolean | undefined;
}

export const trackSend = <A, R>(
  input: SendInput,
  run: Effect.Effect<A, OrchestratorMcpFailure, R>,
) =>
  trackOperation(
    {
      operation: "send",
      input,
      semantics: {
        ...input,
        mode: input.mode ?? "auto",
        freshContext: !!input.freshContext,
      },
    },
    run,
  );
