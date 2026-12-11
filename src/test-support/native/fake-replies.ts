import {
  MIN_COMPATIBLE_RUNTIME_SERVER_VERSION,
  RUNTIME_PROTOCOL_VERSION,
  RUNTIME_RPC_READ_STAGED_REPLY_METHOD,
  type RuntimeRpcResponse,
  type RuntimeRpcSuccess,
} from "../../backend/native/orca-client.js";

/** The runtime id the fakes answer with unless told otherwise. */
export const FAKE_RUNTIME_ID = "runtime-fake-1";
/** The id every fake reply carries. */
export const FAKE_REPLY_ID = "reply-1";

/**
 * A successful reply.
 *
 * @param result - Orca's result.
 * @param runtimeId - The answering runtime.
 * @returns The reply.
 */
export function okReply(result: unknown, runtimeId = FAKE_RUNTIME_ID): RuntimeRpcSuccess<unknown> {
  return { id: FAKE_REPLY_ID, ok: true, result, _meta: { runtimeId } };
}

/**
 * A failed reply.
 *
 * @param code - Orca's error code.
 * @param message - Orca's message.
 * @param data - Orca's error data.
 * @returns The reply.
 */
export function failedReply(
  code: string,
  message = "failed",
  data?: unknown,
): RuntimeRpcResponse<unknown> {
  return {
    id: FAKE_REPLY_ID,
    ok: false,
    error: { code, message, ...(data === undefined ? {} : { data }) },
    _meta: { runtimeId: FAKE_RUNTIME_ID },
  };
}

/**
 * A `status.get` result whose protocol versions this client accepts.
 *
 * @returns The status.
 */
export function compatibleStatus(): Record<string, number> {
  return {
    runtimeProtocolVersion: RUNTIME_PROTOCOL_VERSION,
    minCompatibleRuntimeClientVersion: RUNTIME_PROTOCOL_VERSION,
  };
}

/**
 * A `status.get` result from a server older than this client accepts.
 *
 * @returns The status.
 */
export function tooOldStatus(): Record<string, number> {
  return {
    protocolVersion: MIN_COMPATIBLE_RUNTIME_SERVER_VERSION - 1,
    minCompatibleMobileVersion: 0,
  };
}

/**
 * Serves one reply staged in parts, as an Orca server does for a reply over 4 MiB with
 * `rpc.staged-reply.v1`: the first answer is `reply_staged` naming the reply, and each
 * `rpc.readStagedReply` answers one part of its JSON text.
 */
export class StagedReplyServer {
  private readonly text: string;
  private readonly offsets: number[];
  /** Offsets of the parts read so far. */
  readonly partsRead: number[] = [];

  /**
   * @param reply - The whole reply.
   * @param partCount - How many parts to cut it into.
   */
  constructor(reply: RuntimeRpcSuccess<unknown>, partCount: number) {
    this.text = JSON.stringify(reply);
    const partLength = Math.ceil(this.text.length / partCount);
    this.offsets = Array.from({ length: partCount }, (_, index) => index * partLength);
  }

  /**
   * The first answer: `reply_staged`.
   *
   * @returns The staged handle reply.
   */
  stagedAnswer(): RuntimeRpcResponse<unknown> {
    return failedReply("reply_staged", "staged", {
      replyId: "staged-1",
      length: this.text.length,
      partOffsets: this.offsets,
    });
  }

  /**
   * Answers a part read.
   *
   * @param method - The method called.
   * @param params - `{ replyId, offset }`.
   * @returns The part, or `undefined` when the call is not a part read.
   */
  answerPart(method: string, params: unknown): RuntimeRpcResponse<unknown> | undefined {
    if (method !== RUNTIME_RPC_READ_STAGED_REPLY_METHOD) {
      return undefined;
    }
    const { offset } = params as { offset: number };
    this.partsRead.push(offset);
    const index = this.offsets.indexOf(offset);
    const end = this.offsets[index + 1] ?? this.text.length;
    return okReply({ text: this.text.slice(offset, end) });
  }
}
