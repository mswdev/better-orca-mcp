import type { TargetName } from "../../fleet/target.js";
import { PAIRED_ANSWER_TEXT_LIMITS } from "../_shared/answer-limits.js";
import { AnswerSlots } from "../_shared/answer-slots.js";
import { ConcurrencyLimiter } from "../_shared/concurrency-limiter.js";
import { findJsonTextExcess } from "../_shared/json-text-count.js";
import type { CallDeadline } from "./call-deadline.js";
import { clientCapabilitiesFor } from "./client-capabilities.js";
import { StagedReplyTooLargeError } from "./native-errors.js";
import type { OrcaClient } from "./orca-client.js";
import {
  type PairedRuntimeConnection,
  RUNTIME_RPC_READ_STAGED_REPLY_METHOD,
  type RuntimeRpcResponse,
  readRuntimeRpcStagedReply,
} from "./orca-client.js";
import type { RuntimeChannel } from "./runtime-channel.js";

/**
 * Orca's code for an answer kept to be read in parts (`RUNTIME_RPC_REPLY_STAGED_CODE`,
 * `src/shared/remote-runtime/rpc/runtime-rpc-staged-reply.ts:10` at the pinned commit).
 */
const REPLY_STAGED_CODE = "reply_staged";

/**
 * The longest staged answer read, in characters: 16 Mi, whatever `ORCA_MCP_OUTPUT_LIMIT_BYTES` is
 * (that setting is the size of a page, and a longer answer is read and paged). A longer answer is
 * refused before it waits for a slot or any part is read. Orca itself stages answers up to 64 Mi
 * characters (`RUNTIME_RPC_MAX_STAGED_REPLY_BYTES`,
 * `src/shared/remote-runtime/rpc/runtime-rpc-staged-reply.ts:23` at the pinned commit).
 *
 * Orca counts an answer's length in UTF-16 code units of its JSON text (`:28-29`), and a code unit
 * takes at least one byte in UTF-8, so a JSON answer of `MAX_ANSWER_BYTES` (16 MiB) is at most
 * 16 Mi characters: both backends share one bound. A read answer whose result is longer than that
 * in UTF-8 is refused after it is read (`CallResults`). In memory V8 keeps a character in one
 * byte, or two when the text needs them.
 *
 * A staged read takes one of the server's slots for large answers (`AnswerSlots`, shared with the
 * CLI backend). One read holds its parts, at most 16 Mi characters, and while it joins and parses
 * them a joined copy as well, plus the parsed values, which outlive the slot.
 */
export const MAX_STAGED_REPLY_LENGTH = 16 * 1024 * 1024;

/** Staged answers one target's calls read at once; the others wait for the slot. */
export const STAGED_READS_PER_TARGET = 1;

/**
 * What one backend allows staged answers: how long one may be, and how many are read at once, per
 * target and across the server. Shared by every channel of the backend.
 */
export class StagedReplyLimits {
  private readonly perTarget = new ConcurrencyLimiter(STAGED_READS_PER_TARGET);

  /**
   * @param maxLength - The longest answer read, in characters; {@link MAX_STAGED_REPLY_LENGTH}
   *   outside tests.
   * @param serverSlots - The server's slots for large answers, shared with the CLI backend; a set
   *   of its own by default.
   */
  constructor(
    readonly maxLength: number = MAX_STAGED_REPLY_LENGTH,
    private readonly serverSlots: AnswerSlots = new AnswerSlots(),
  ) {}

  /**
   * Runs one staged read once its target has a free slot and the server a slot for a large
   * answer. The target's slot is taken first, so one target's reads never hold the server's slots
   * while they wait.
   *
   * @param target - The target the answer comes from.
   * @param read - The read.
   * @param signal - Gives up waiting when it aborts.
   * @returns The read's result.
   * @throws QueueWaitAbortedError when the signal aborts before the read starts.
   */
  run<Value>(target: TargetName, read: () => Promise<Value>, signal: AbortSignal): Promise<Value> {
    const onServer = () => this.serverSlots.run(read, signal);
    return this.perTarget.run(target, onServer, signal);
  }
}

/** What a {@link PairedRuntimeChannel} sends with. */
export interface PairedChannelOptions {
  readonly client: OrcaClient;
  /** Bounds how many sockets one target has open at once. */
  readonly limiter: ConcurrencyLimiter;
  /** The target, as the limiter's key. */
  readonly target: TargetName;
  /** Read from the pairing store by the backend; never from a request. */
  readonly connection: PairedRuntimeConnection;
  /** How long a staged answer may be, and how many are read at once. */
  readonly stagedReplies: StagedReplyLimits;
}

/**
 * Sends requests to a paired runtime, one socket per request, the way Orca's own client does
 * (`sendRemoteRuntimeRequestOnSocket`). Every socket declares the capabilities of the method it
 * carries ({@link clientCapabilitiesFor}), passes no orchestration envelope, and waits for a slot
 * in the target's dial limit. Orca's client errors keep their `pairingStage`.
 *
 * An answer over 4 MiB arrives staged and is read back in parts with Orca's own reader, each part
 * on its own socket under the same deadline, within the backend's {@link StagedReplyLimits}: an
 * answer whose handle names a length over their read limit is refused at once, before it waits
 * for a slot or any part is read, and only a few staged answers are read at once. The joined text
 * is counted before it is parsed, with the limits Orca's own reader applies
 * (`PAIRED_ANSWER_TEXT_LIMITS`), so an answer over them is refused as too large rather than as an
 * invalid reply.
 */
export class PairedRuntimeChannel implements RuntimeChannel {
  /**
   * @param options - Client, limiters, target and connection.
   */
  constructor(private readonly options: PairedChannelOptions) {}

  /**
   * {@inheritDoc RuntimeChannel.send}
   *
   * @throws StagedReplyTooLargeError when the answer is staged and longer than the read limit,
   *   or holds more values or a deeper nesting than Orca's own clients parse.
   */
  async send(
    method: string,
    params: Readonly<Record<string, unknown>> | undefined,
    deadline: CallDeadline,
  ): Promise<RuntimeRpcResponse<unknown>> {
    const reply = await this.dial(method, params, deadline);
    if (reply.ok || reply.error.code !== REPLY_STAGED_CODE) {
      return reply;
    }
    const { stagedReplies, target } = this.options;
    if (isLongerThan(reply.error.data, stagedReplies.maxLength)) {
      throw new StagedReplyTooLargeError();
    }
    const read = () => this.readStaged(reply, deadline);
    return stagedReplies.run(target, read, deadline.signal);
  }

  /**
   * Reads a staged answer in parts with Orca's reader. It gets the read limit too, though the
   * handle's length was checked already, so it never reads past it. The reader turns anything its
   * parse step throws into an invalid reply, so the count's refusal is noted on the side and
   * thrown here as what it is.
   */
  private async readStaged(
    reply: RuntimeRpcResponse<unknown>,
    deadline: CallDeadline,
  ): Promise<RuntimeRpcResponse<unknown>> {
    const { maxLength } = this.options.stagedReplies;
    const readPart = (partParams: unknown) =>
      this.dial(RUNTIME_RPC_READ_STAGED_REPLY_METHOD, partParams, deadline);
    const counted = new CountedParse();
    try {
      return await readRuntimeRpcStagedReply(reply, readPart, { maxLength, parse: counted.parse });
    } catch (error) {
      throw counted.isRefused ? new StagedReplyTooLargeError() : error;
    }
  }

  /** One request on its own socket, once the target has a free slot. */
  private dial(
    method: string,
    params: unknown,
    deadline: CallDeadline,
  ): Promise<RuntimeRpcResponse<unknown>> {
    const { client, connection, limiter, target } = this.options;
    const sendOnSocket = () =>
      client.sendRemoteRuntimeRequestOnSocket<unknown>(
        connection,
        method,
        params,
        deadline.remainingMs(),
        undefined,
        undefined,
        deadline.signal,
        clientCapabilitiesFor(method),
      );
    return limiter.run(target, sendOnSocket, deadline.signal);
  }
}

/**
 * Whether a `reply_staged` handle names a length over the limit. A handle without a numeric
 * length is left to Orca's reader, which refuses it as invalid.
 */
function isLongerThan(handle: unknown, maxLength: number): boolean {
  if (typeof handle !== "object" || handle === null) {
    return false;
  }
  const { length } = handle as { readonly length?: unknown };
  return typeof length === "number" && length > maxLength;
}

/**
 * The parse step of one staged read: counts the joined text with {@link PAIRED_ANSWER_TEXT_LIMITS}
 * and parses it only when it is within them, remembering a refusal.
 */
class CountedParse {
  /** True once the text was refused for its count. */
  isRefused = false;

  /** Counts, then parses; throws when the text is over the limits. */
  readonly parse = (text: string): unknown => {
    if (findJsonTextExcess(text, PAIRED_ANSWER_TEXT_LIMITS) !== undefined) {
      this.isRefused = true;
      throw new StagedReplyTooLargeError();
    }
    return JSON.parse(text);
  };
}
