import type { AnswerRun } from "../_shared/answer-turns.js";
import type { CallDeadline } from "./call-deadline.js";
import type { RuntimeRpcResponse } from "./orca-client.js";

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
   * @throws Orca's client errors when the runtime cannot be reached or answers badly, and the
   *   deadline's abort reason when it fires.
   */
  send(
    method: string,
    params: Readonly<Record<string, unknown>> | undefined,
    deadline: CallDeadline,
  ): Promise<RuntimeRpcResponse<unknown>>;
}
