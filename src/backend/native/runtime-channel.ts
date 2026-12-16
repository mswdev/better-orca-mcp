import type { AnswerRun } from "../_shared/answer-turns.js";
import { type ConcurrencyLimiter, QueueWaitAbortedError } from "../_shared/concurrency-limiter.js";
import type { CallDeadline } from "./call-deadline.js";
import type { RuntimeRpcResponse } from "./orca-client.js";

/**
 * Thrown by a channel when the call's own request never got a slot to be sent before the call's
 * deadline or its caller's cancellation: nothing reached the target. A later request of the same
 * call (a staged answer's part) never throws it, since by then the call has run.
 */
export class RequestNotSentError extends Error {
  constructor() {
    super("The request was not sent: no slot came before the call's deadline or cancellation.");
    this.name = "RequestNotSentError";
  }
}

/** Takes one of a target's slots for a request, within the call's deadline; returns its release. */
export type SlotHold = (
  limiter: ConcurrencyLimiter,
  target: string,
  deadline: CallDeadline,
) => Promise<() => void>;

/**
 * Takes the slot for the call's own request. A wait the deadline or the caller ends throws
 * {@link RequestNotSentError}: the request never left this server.
 *
 * @param limiter - The target's slots.
 * @param target - The target, the limiter's key.
 * @param deadline - The call's deadline and cancellation.
 * @returns Frees the slot.
 * @throws RequestNotSentError when the deadline fires before a slot is free.
 */
export const holdToSend: SlotHold = async (limiter, target, deadline) => {
  try {
    return await limiter.hold(target, deadline.signal);
  } catch (error) {
    throw error instanceof QueueWaitAbortedError ? new RequestNotSentError() : error;
  }
};

/**
 * Takes the slot for a later request of a call that has already run, such as a staged answer's
 * part. A wait the deadline ends throws as it is: the call took effect.
 *
 * @param limiter - The target's slots.
 * @param target - The target, the limiter's key.
 * @param deadline - The call's deadline and cancellation.
 * @returns Frees the slot.
 * @throws QueueWaitAbortedError when the deadline fires before a slot is free.
 */
export const holdForPart: SlotHold = (limiter, target, deadline) =>
  limiter.hold(target, deadline.signal);

/**
 * One way to send requests to one target's Orca runtime: a paired runtime's WebSocket, or this
 * machine's local runtime socket. The backend chooses the channel from the target; nothing in a
 * request can change where a channel sends.
 */
export interface RuntimeChannel {
  /** The run the channel reads answers in: the call's, or a protocol check's own. */
  readonly run: AnswerRun;

  /**
   * Sends one request and returns Orca's whole reply.
   *
   * @param method - The RPC method.
   * @param params - Its parameters: a plain object, or `undefined` for none.
   * @param deadline - The call's deadline and cancellation.
   * @returns Orca's reply, `ok` or not.
   * @throws Orca's client errors when the runtime cannot be reached or answers badly, the
   *   deadline's abort reason when it fires, and {@link RequestNotSentError} when it fires before
   *   the request got a slot.
   */
  send(
    method: string,
    params: Readonly<Record<string, unknown>> | undefined,
    deadline: CallDeadline,
  ): Promise<RuntimeRpcResponse<unknown>>;
}
