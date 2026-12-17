import type { TargetName } from "../../fleet/target.js";
import {
  type AnswerAccount,
  callAccounts,
  STAGED_PART_ENVELOPE_ALLOWANCE,
} from "../_shared/answer-budget.js";
import { PAIRED_ANSWER_TEXT_LIMITS } from "../_shared/answer-limits.js";
import { AnswerSlots } from "../_shared/answer-slots.js";
import type { AnswerRun } from "../_shared/answer-turns.js";
import type { ConcurrencyLimiter } from "../_shared/concurrency-limiter.js";
import { findJsonTextExcess } from "../_shared/json-text-count.js";
import type { CallDeadline } from "./call-deadline.js";
import { clientCapabilitiesFor } from "./client-capabilities.js";
import { AnswerMemoryFullError, ReplyTooLargeError } from "./native-errors.js";
import type { OrcaClient } from "./orca-client.js";
import {
  type PairedRuntimeConnection,
  RUNTIME_RPC_READ_STAGED_REPLY_METHOD,
  type RuntimeRpcResponse,
  readRuntimeRpcStagedReply,
} from "./orca-client.js";
import { holdForPart, holdToSend, type RuntimeChannel, type SlotHold } from "./runtime-channel.js";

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

/**
 * What one backend allows staged answers: how long one may be, and how many are read at once, per
 * target and across the server. Shared by every channel of the backend.
 */
export class StagedReplyLimits {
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
   * Takes a slot for one staged read once its target's turn for a large answer has come and the
   * server has a slot (`AnswerSlots.hold`): one at a time per target, shared with the target's CLI
   * calls. The slot is kept until the returned function is called; the call's run calls it when it
   * closes, after the answer's last step.
   *
   * @param target - The target the answer comes from.
   * @param signal - Gives up waiting when it aborts.
   * @returns Frees the slot.
   * @throws QueueWaitAbortedError when the signal aborts before a slot is free.
   */
  hold(target: TargetName, signal: AbortSignal): Promise<() => void> {
    return this.serverSlots.hold(target, signal);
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
  /**
   * The call's answer turns: a staged answer keeps its slot until the run closes, Orca's reader
   * joins and parses the parts in the call's turn, and a final answer keeps the target's slot
   * until the run closes. Every channel has one; a protocol check has a run of its own.
   */
  readonly run: AnswerRun;
  /**
   * The run's account in the server's budget for answer text. Every request is dialled inside
   * it, so each frame its socket carries is charged to it before Orca's router parses it; a
   * staged answer reserves its length and room for one part's envelope in it before any part is
   * read ({@link reservationFor}), and the account keeps the handle's charge instead when that is
   * larger, since Orca's reader keeps the handle until the read ends.
   */
  readonly account: AnswerAccount;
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
 *
 * Every request is dialled inside the run's account (`callAccounts` in `_shared/answer-budget.ts`),
 * so its frames are charged to the call before they are parsed; when the server's budget for
 * answer text refuses one, Orca's router ends the request as an invalid reply, and the channel
 * throws what it was:
 * {@link AnswerMemoryFullError}, an answer Orca gave.
 */
export class PairedRuntimeChannel implements RuntimeChannel {
  /** {@inheritDoc RuntimeChannel.run} */
  get run(): AnswerRun {
    return this.options.run;
  }

  /**
   * @param options - Client, limiters, target and connection.
   */
  constructor(private readonly options: PairedChannelOptions) {}

  /**
   * {@inheritDoc RuntimeChannel.send}
   *
   * @throws ReplyTooLargeError when the answer is staged and longer than the read limit,
   *   or holds more values or a deeper nesting than Orca's own clients parse.
   */
  async send(
    method: string,
    params: Readonly<Record<string, unknown>> | undefined,
    deadline: CallDeadline,
  ): Promise<RuntimeRpcResponse<unknown>> {
    const reply = await this.dial({ method, params, deadline }, holdToSend);
    if (!isStagedHandle(reply)) {
      return reply;
    }
    const { stagedReplies, target } = this.options;
    if (isLongerThan(reply.error.data, stagedReplies.maxLength)) {
      throw new ReplyTooLargeError();
    }
    const length = handleLength(reply.error.data);
    const read = () => this.readStaged(reply, deadline, length);
    const { run, account } = this.options;
    run.keep(await stagedReplies.hold(target, deadline.signal));
    run.markHeavy();
    if (!account.reserve(reservationFor(length))) {
      throw deadline.answerFailed(new AnswerMemoryFullError());
    }
    return read();
  }

  /**
   * Reads a staged answer in parts with Orca's reader. It gets the read limit too, though the
   * handle's length was checked already, so it never reads past it. The reader turns anything its
   * parse step throws into an invalid reply, so the count's refusal is noted on the side and
   * thrown here as what it is. What fails once the whole answer is here and its parse turn has
   * come is the answer's, whatever the clock says by now: the deadline notes it as such.
   */
  private async readStaged(
    reply: RuntimeRpcResponse<unknown>,
    deadline: CallDeadline,
    length: number,
  ): Promise<RuntimeRpcResponse<unknown>> {
    const { maxLength } = this.options.stagedReplies;
    const parts = new LastPartTurn(length, this.options.run);
    const readPart = (partParams: unknown) =>
      parts.read(() =>
        this.dial({ method: RUNTIME_RPC_READ_STAGED_REPLY_METHOD, params: partParams, deadline }),
      );
    const counted = new CountedParse();
    try {
      return await readRuntimeRpcStagedReply(reply, readPart, { maxLength, parse: counted.parse });
    } catch (error) {
      const thrown = counted.isRefused ? new ReplyTooLargeError() : error;
      throw parts.isParseTurnGranted ? deadline.answerFailed(thrown) : thrown;
    }
  }

  /**
   * One request on its own socket, once the target has a free slot. A final answer keeps the slot
   * until the call's run closes ({@link keepOrRelease}); otherwise it is freed when the socket's
   * request ends. The call's own request takes its slot with {@link holdToSend}, so a wait that
   * ends unsent says so; a staged answer's part, sent after the call ran, with {@link holdForPart}.
   */
  private async dial(
    request: DialRequest,
    hold: SlotHold = holdForPart,
  ): Promise<RuntimeRpcResponse<unknown>> {
    const { method, deadline } = request;
    const { limiter, target, account } = this.options;
    const release = await hold(limiter, target, deadline);
    try {
      const reply = await this.sendInAccount(request);
      this.keepOrRelease(method, reply, release);
      return reply;
    } catch (error) {
      release();
      throw account.isRefused ? deadline.answerFailed(new AnswerMemoryFullError()) : error;
    }
  }

  /**
   * Has Orca's client send one request on a socket of its own, dialled inside the run's account,
   * so the socket it builds carries that account to each frame it parses.
   */
  private sendInAccount(request: DialRequest): Promise<RuntimeRpcResponse<unknown>> {
    const { method, params, deadline } = request;
    const { client, connection, account } = this.options;
    return callAccounts.run(account, () =>
      client.sendRemoteRuntimeRequestOnSocket<unknown>(
        connection,
        method,
        params,
        deadline.remainingMs(),
        undefined,
        undefined,
        deadline.signal,
        clientCapabilitiesFor(method),
      ),
    );
  }

  /**
   * Keeps the target's slot for a final answer until the call's run closes, so a target is not
   * dialled again until an answer already here has run its steps, and the answers this server has
   * not asked for yet stay with the runtime: Orca's client parses a one-frame answer as it
   * arrives, so without this, answers parsed and waiting for their turns would be bounded only by
   * the calls in flight. A staged answer's handle and each part read free their slot at once: the
   * staged answer keeps a large-answer slot of its own, and its parts dial again.
   */
  private keepOrRelease(
    method: string,
    reply: RuntimeRpcResponse<unknown>,
    release: () => void,
  ): void {
    const { run } = this.options;
    if (method === RUNTIME_RPC_READ_STAGED_REPLY_METHOD || isStagedHandle(reply)) {
      release();
      return;
    }
    run.keep(release);
  }
}

/** One request a {@link PairedRuntimeChannel} dials. */
interface DialRequest {
  readonly method: string;
  readonly params: unknown;
  readonly deadline: CallDeadline;
}

/** Whether a reply is Orca's handle for an answer staged to be read in parts. */
function isStagedHandle(
  reply: RuntimeRpcResponse<unknown>,
): reply is Extract<RuntimeRpcResponse<unknown>, { ok: false }> {
  return !reply.ok && reply.error.code === REPLY_STAGED_CODE;
}

/**
 * The length a `reply_staged` handle names, or 0 when it names no whole, positive length. Orca's
 * reader refuses such a handle before it reads any part (its handle schema's `length` is a
 * positive integer), so reserving nothing for it keeps only the handle's own charge, and the call
 * ends at once.
 */
function handleLength(handle: unknown): number {
  if (typeof handle !== "object" || handle === null) {
    return 0;
  }
  const { length } = handle as { readonly length?: unknown };
  return Number.isSafeInteger(length) && (length as number) > 0 ? (length as number) : 0;
}

/**
 * What a staged answer reserves: its length and room for one part's envelope
 * ({@link STAGED_PART_ENVELOPE_ALLOWANCE}), which every honest part's frame fits; nothing for a
 * handle that names no length, which Orca's reader refuses before it reads any part.
 */
function reservationFor(length: number): number {
  return length === 0 ? 0 : length + STAGED_PART_ENVELOPE_ALLOWANCE;
}

/**
 * Holds the turn for parsing a staged answer on the part read that ends the answer. Orca's reader
 * reads parts in batches, at most two at once, then the last part alone
 * (`runtime-rpc-staged-reply-read.ts:54-99` at the pinned commit), and joins and parses them in
 * the microtasks after the read that resolves last. So the turn is taken by whichever read
 * resolves when no other is in flight and the parts hold the whole length: the join and the parse
 * then run in the turn's grant, never from a socket callback.
 */
export class LastPartTurn {
  private inFlight = 0;
  private received = 0;
  private hasParseTurn = false;

  /**
   * @param length - The answer's length, as the handle names it.
   * @param run - The call's run.
   */
  constructor(
    private readonly length: number,
    private readonly run: AnswerRun,
  ) {}

  /**
   * Reads one part; when it completes the answer and none is in flight, waits for the turn.
   *
   * @param readPart - Reads the part.
   * @returns The part, once the turn has come when it was the last.
   */
  async read(
    readPart: () => Promise<RuntimeRpcResponse<unknown>>,
  ): Promise<RuntimeRpcResponse<unknown>> {
    this.inFlight += 1;
    try {
      const part = await readPart();
      this.received += partLength(part);
      return part;
    } finally {
      this.inFlight -= 1;
      if (this.inFlight === 0 && this.received >= this.length) {
        await this.run.turn("count-and-parse");
        this.hasParseTurn = true;
      }
    }
  }

  /** True once the whole answer is here and its parse turn has come: what fails next is its. */
  get isParseTurnGranted(): boolean {
    return this.hasParseTurn;
  }
}

/** The characters one staged part holds; 0 for a failed or malformed part. */
function partLength(part: RuntimeRpcResponse<unknown>): number {
  if (!part.ok) {
    return 0;
  }
  const text = (part.result as { readonly text?: unknown } | undefined)?.text;
  return typeof text === "string" ? text.length : 0;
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
      throw new ReplyTooLargeError();
    }
    return JSON.parse(text);
  };
}
