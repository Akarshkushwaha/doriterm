import { DoritermError } from "../errors.ts";
import { rawOf, text } from "../json.ts";
import { effectOf } from "./catalog.ts";
import { resolveEnvelope, wireFailure } from "./durable-result.ts";
import { lostAfterSending, type EndpointTransport } from "./endpoint-transport.ts";
import { HubTransportError, InvokeDeadlineError } from "./errors.ts";
import { invokeBudgetMs } from "./invoke-deadline.ts";
import { untilAborted } from "./remote.ts";
import {
  CALL_WAIT_MAX_MS,
  requestIdFor,
  WIRE_VERSION,
  type Settled,
  type WireError,
} from "./wire.ts";

export type SentRequest = {
  readonly requestId: string;
  readonly machineId: string;
  readonly op: string;
  readonly opId: string;
};

export type ExecutorDeps = {
  readonly transport: EndpointTransport;
  readonly machineId: string;
  readonly now: () => number;
  readonly signal?: AbortSignal | undefined;
  readonly capabilityToken?: string | undefined;
  readonly onRequest?: ((sent: SentRequest) => void) | undefined;
  /** Where a throwing onRequest listener's error goes; reportError by default. */
  readonly report?: ((error: unknown) => void) | undefined;
};

export type ExecutorCall = {
  readonly op: string;
  readonly args: unknown;
  readonly taskId: string;
  readonly opSeq: number;
  readonly opId: string;
  readonly taskScoped: boolean;
};

const notify = (deps: ExecutorDeps, sent: SentRequest): void => {
  try {
    deps.onRequest?.(sent);
  } catch (error) {
    (deps.report ?? reportError)(error);
  }
};

// The machine has the call: whatever stops a later question about a mutation, it may have run.
const onceSent =
  (transport: EndpointTransport, requestId: string): EndpointTransport =>
  (request, signal) =>
    transport(request, signal).catch((error: unknown) => {
      if (!(error instanceof DoritermError)) throw error;
      throw lostAfterSending(error, requestId);
    });

const own = (error: Error, key: string, value: unknown): void => {
  Object.defineProperty(error, key, { value, enumerable: true, writable: false });
};

/** The op's error rebuilt with its own name, message, code and frame, as the caller side throws it. */
const opFailure = (failure: WireError): Error => {
  const error = new Error(failure.message);
  if (failure.name !== undefined) error.name = failure.name;
  const data = rawOf(failure.data);
  const code = text(data, "code");
  if (code !== undefined) own(error, "code", code);
  if (code !== undefined && data["result"] !== undefined) own(error, "result", data["result"]);
  return error;
};

const settle = async (
  transport: EndpointTransport,
  settled: Settled,
  requestId: string,
): Promise<unknown> => {
  if (settled.ok) return resolveEnvelope(transport, settled.result, requestId);
  const { error } = settled;
  if (error.code === "invocation_failed") throw opFailure(error);
  throw wireFailure(error, requestId);
};

const run = async (deps: ExecutorDeps, call: ExecutorCall, requestId: string) => {
  const deadlineAt = deps.now() + invokeBudgetMs(call.op, call.args);
  const waitFor = (): number => Math.min(CALL_WAIT_MAX_MS, Math.max(0, deadlineAt - deps.now()));
  notify(deps, { requestId, machineId: deps.machineId, op: call.op, opId: call.opId });
  const effect = effectOf(call.op);
  const later = effect === "read" ? deps.transport : onceSent(deps.transport, requestId);
  let reply = await deps.transport(
    {
      kind: "invoke",
      wire: WIRE_VERSION,
      requestId,
      op: call.op,
      ...(call.args === undefined ? {} : { args: call.args }),
      taskId: call.taskId,
      opSeq: call.opSeq,
      opId: call.opId,
      effect,
      taskScoped: call.taskScoped,
      ...(deps.capabilityToken === undefined ? {} : { capabilityToken: deps.capabilityToken }),
      waitMs: waitFor(),
    },
    deps.signal,
  );
  for (;;) {
    if (!reply.ok) throw wireFailure(reply.error, requestId);
    if (reply.kind !== "invoke" && reply.kind !== "result") {
      throw new HubTransportError(
        "result_failed",
        "the machine answered with another reply",
        requestId,
      );
    }
    if (reply.outcome.state === "terminal") return settle(later, reply.outcome.settled, requestId);
    if (deps.signal?.aborted === true) return undefined;
    if (waitFor() <= 0) {
      throw new InvokeDeadlineError(`${call.op} did not settle before its deadline`, requestId);
    }
    reply = await later({ kind: "result", wire: WIRE_VERSION, requestId, waitMs: waitFor() });
  }
};

/** One op on the machine's executor: sent once, then asked again until it settles or the deadline. */
export const invokeOnExecutor = (deps: ExecutorDeps, call: ExecutorCall): Promise<unknown> =>
  untilAborted(deps.signal, run(deps, call, requestIdFor(deps.machineId, Bun.randomUUIDv7())));
