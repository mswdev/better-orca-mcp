import type { TargetName } from "../../fleet/target.js";
import { ConcurrencyLimiter } from "../_shared/concurrency-limiter.js";
import type { CallDeadline } from "./call-deadline.js";
import { clientCapabilitiesFor } from "./client-capabilities.js";
import { REPLY_TOO_LARGE_CODE, StagedReplyTooLargeError } from "./native-errors.js";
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
 * How many times `ORCA_MCP_OUTPUT_LIMIT_BYTES` a staged answer may be. A result longer than the
 * output limit is cut into pages; an answer up to four pages long is read and paged, and a longer
 * one is refused before any part is read.
 */
export const STAGED_REPLY_OUTPUT_MULTIPLE = 4;

/**
 * The longest staged answer read, whatever the output limit, in characters: 20 Mi, the largest
 * output limit (16 MiB) plus 4 Mi for the answer's envelope, so a result up to the largest limit
 * still arrives whole. Orca itself stages answers up to 64 Mi characters
 * (`RUNTIME_RPC_MAX_STAGED_REPLY_BYTES`, `runtime-rpc-staged-reply.ts:24`).
 */
export const MAX_STAGED_REPLY_LENGTH = 20 * 1024 * 1024;

/** Staged answers one target's calls read at once; the others wait for the slot. */
export const STAGED_READS_PER_TARGET = 1;

/**
 * Staged answers the whole server reads at once. With {@link MAX_STAGED_REPLY_LENGTH} it bounds the
 * text all staged reads hold together: at most 2 × the read limit in parts, 40 Mi characters at the
 * largest output limit and 512 Ki at the default.
 */
export const STAGED_READS_PER_SERVER = 2;

/** The one key of the server-wide queue. */
const SERVER_KEY = "server";

/**
 * The longest staged answer read for an output limit. Orca counts an answer's length in UTF-16
 * code units of its JSON text, and a code unit takes at least one byte in UTF-8, so a limit of N
 * characters admits every answer of N bytes or fewer. In memory V8 keeps a string's character in
 * one byte, or two when the text needs them.
 *
 * @param outputLimitBytes - `ORCA_MCP_OUTPUT_LIMIT_BYTES`.
 * @returns {@link STAGED_REPLY_OUTPUT_MULTIPLE} times the limit, at most
 *   {@link MAX_STAGED_REPLY_LENGTH}.
 */
export function stagedReplyMaxLength(outputLimitBytes: number): number {
  return Math.min(STAGED_REPLY_OUTPUT_MULTIPLE * outputLimitBytes, MAX_STAGED_REPLY_LENGTH);
}

/**
 * What one backend allows staged answers: how long one may be, and how many are read at once, per
 * target and across the server. Shared by every channel of the backend.
 */
export class StagedReplyLimits {
  private readonly perTarget = new ConcurrencyLimiter(STAGED_READS_PER_TARGET);
  private readonly perServer = new ConcurrencyLimiter(STAGED_READS_PER_SERVER);

  /**
   * @param maxLength - The longest answer read, in characters; {@link stagedReplyMaxLength}.
   */
  constructor(readonly maxLength: number) {}

  /**
   * Runs one staged read once its target and the server both have a free slot. The target's slot
   * is taken first, so one target's reads never hold the server's slots while they wait.
   *
   * @param target - The target the answer comes from.
   * @param read - The read.
   * @param signal - Gives up waiting when it aborts.
   * @returns The read's result.
   * @throws QueueWaitAbortedError when the signal aborts before the read starts.
   */
  run<Value>(target: TargetName, read: () => Promise<Value>, signal: AbortSignal): Promise<Value> {
    const onServer = () => this.perServer.run(SERVER_KEY, read, signal);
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
 * answer longer than their read limit is refused before any part is read, and only a few staged
 * answers are read at once.
 */
export class PairedRuntimeChannel implements RuntimeChannel {
  /**
   * @param options - Client, limiters, target and connection.
   */
  constructor(private readonly options: PairedChannelOptions) {}

  /**
   * {@inheritDoc RuntimeChannel.send}
   *
   * @throws StagedReplyTooLargeError when the answer is staged and longer than the read limit.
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
    const read = () => this.readStaged(reply, deadline);
    return stagedReplies.run(target, read, deadline.signal);
  }

  /** Reads a staged answer in parts, or refuses it, unread, when it is too long. */
  private async readStaged(
    reply: RuntimeRpcResponse<unknown>,
    deadline: CallDeadline,
  ): Promise<RuntimeRpcResponse<unknown>> {
    const { maxLength } = this.options.stagedReplies;
    let partsRequested = 0;
    const readPart = (partParams: unknown) => {
      partsRequested += 1;
      return this.dial(RUNTIME_RPC_READ_STAGED_REPLY_METHOD, partParams, deadline);
    };
    const whole = await readRuntimeRpcStagedReply(reply, readPart, { maxLength });
    // The reader answers this code unread only for an answer over the limit; after a part was
    // read, the code is Orca's own answer to that part.
    if (!whole.ok && whole.error.code === REPLY_TOO_LARGE_CODE && partsRequested === 0) {
      throw new StagedReplyTooLargeError(maxLength);
    }
    return whole;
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
