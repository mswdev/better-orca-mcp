/**
 * The server's one budget for answer text: what Orca has answered and this server has not
 * finished reading, from every target, paired, `local` and CLI alike. It is counted in
 * characters (a string's `length`), taken before the text is parsed and given back once, when the
 * call's run closes, however the call ends.
 *
 * - **Size.** One sixteenth of the heap the process really has (`heap_size_limit`), and never
 *   less than twice the most one answer holds ({@link MIN_BUDGET_CHARACTERS},
 *   {@link budgetForHeap}).
 * - **Small answers.** Text of at most {@link NEVER_REFUSED_CHARACTERS} is counted and never
 *   refused, so a fleet of small calls goes on as it would without a budget.
 * - **Fairness.** One target holds at most half the budget. With the floor, that half always
 *   holds the largest answer, so a lone largest answer on an idle server is always read.
 * - **Never waits.** A charge is admitted or refused at once: the budget cannot hold up a slot or
 *   a turn, so it cannot deadlock with them.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { getHeapStatistics } from "node:v8";
import { MAX_ANSWER_BYTES } from "./answer-limits.js";
import type { AnswerRun } from "./answer-turns.js";

/**
 * The heap's share for answer text: the budget is the heap limit divided by this. It bounds text,
 * not the heap the text becomes. Parsed in the image, real answers took 1.0 to 1.2 times their
 * text, generated file listings 1.5 to 2.9 times, and the costliest shape (one object of 110,000
 * small values) 3.6 to 4.5 times, about 6 while a redaction pass holds the answer and its copy;
 * each pass also leaves garbage that V8 frees against its own heap limit, not the container's. So
 * one ratio on characters cannot fit every shape: at 1 GiB (35 MiB) it admits about ten of the
 * largest real answers at once, and the README says what each memory size holds beside a full CLI
 * pool.
 */
export const HEAP_TO_BUDGET_RATIO = 16;

/**
 * Text of at most this many characters, in one frame, one line or one staged answer, is counted
 * and never refused. Chosen from answers measured on the pinned runtime with twelve agents whose
 * last messages were at Orca's cap of 8,000 characters: status about 16,000 to 20,000, a terminal
 * read of Orca's default 120 lines about 33,000, `agent list` about 103,000 and `worktree ps`,
 * the largest, 127,000 over RPC and 146,000 from the CLI (about 12,000 more for each such agent).
 * This size holds those reads for about twenty such agents a target.
 */
export const NEVER_REFUSED_CHARACTERS = 256 * 1024;

/**
 * Room for the envelope of one staged part's frame: a staged answer reserves its length and this,
 * so every honest part's frame fits the reservation.
 *
 * At the pinned commit, Orca's runtime stages a reply whose JSON text is over 4 MiB of UTF-8
 * (`limitRuntimeRpcReplySize`, `src/main/runtime/rpc/server/runtime-rpc-reply-size-limit.ts`,
 * which asks `mobileE2EETextPayloadAdmissionBytes` in
 * `src/main/runtime/rpc/mobile/e2ee/mobile-e2ee-outbound-admission.ts` against
 * `REMOTE_RUNTIME_MAX_OUTBOUND_JSON_BYTES` in
 * `src/shared/remote-runtime/remote-runtime-memory-limits.ts`),
 * and the handle names that text's length in UTF-16 units. A part is at most
 * `RUNTIME_RPC_STAGED_REPLY_PART_CHARS` (1,048,576) units of the text
 * (`src/shared/remote-runtime/rpc/runtime-rpc-staged-reply.ts`), sent as the JSON of
 * `{ id, ok, result: { text }, _meta: { runtimeId } }`
 * (`src/main/runtime/rpc/server/runtime-rpc-staged-replies.ts`): 137 characters besides the part,
 * with Orca's UUID request and runtime ids.
 *
 * Escaping can double a part (only quotes and backslashes expand, to two each), so a part's frame
 * can be longer than the shortest staged answer (1,398,102), but not longer than its own answer
 * by as much as its envelope. Each escaped unit is one UTF-8 byte and any other at most three, so
 * an answer of length L whose part holds q escaped units is staged only if 3L - 2q > 4 MiB, and
 * the frame passes L by less than the envelope + 4/3 x 1,048,576 - 4 MiB / 3, which is the
 * envelope. A lower threshold would let an honest part's frame pass its answer's length by more.
 * In Orca's envelope, a reply of 524,255 backslashes and then 1,048,556 three-byte
 * characters (4 MiB and 2 bytes) is 2,097,194 long, and its first part's frame 2,097,232: 38 over.
 *
 * `npm run vendor:check` watches those five files. The envelope's other inputs are not watched,
 * because their files change most weeks for other reasons: `successResponse`'s fields
 * (`src/main/runtime/rpc/responses/rpc-response.ts`) and the UUID runtime id
 * (`src/main/runtime/construction/runtime-identity-state.ts`).
 */
export const STAGED_PART_ENVELOPE_ALLOWANCE = 1024;

/**
 * The smallest budget: twice the most one answer holds, the largest answer staged with its
 * allowance, so one target's half always holds one. An answer's characters never outnumber its
 * UTF-8 bytes.
 */
export const MIN_BUDGET_CHARACTERS = 2 * (MAX_ANSWER_BYTES + STAGED_PART_ENVELOPE_ALLOWANCE);

/**
 * Whether a value is a length of text: a whole, non-negative number of characters the budget counts
 * exactly. A fraction, a negative number, NaN, an unsafe integer or a value that is not a number
 * at all is not.
 */
function isLength(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 0;
}

/**
 * The budget for a heap of this size.
 *
 * @param heapSizeLimit - The heap's limit in bytes (`v8.getHeapStatistics().heap_size_limit`).
 * @returns The budget, in characters.
 * @example budgetForHeap(560 * 1024 * 1024) // 36_700_160: 35 MiB, for the image at 1 GiB
 */
export function budgetForHeap(heapSizeLimit: number): number {
  return Math.max(MIN_BUDGET_CHARACTERS, Math.floor(heapSizeLimit / HEAP_TO_BUDGET_RATIO));
}

/** What the budget needs of a call's run: to keep a release until the run closes. */
export type AccountedRun = Pick<AnswerRun, "keep">;

/** A change in what one account holds. */
interface Holding {
  readonly from: number;
  readonly to: number;
}

/** Text the budget holds outside any call's run, until it is given back. */
export interface KeptHolding {
  /** Gives the holding back to the budget; a later call does nothing. */
  release(): void;
}

/**
 * The server's budget for answer text. Made once, beside the answer slots and turns, and shared
 * by every backend.
 */
export class AnswerBudget {
  /** The budget, in characters. */
  readonly capacity: number;
  /** The most one target may hold: half the budget. */
  readonly targetCapacity: number;
  private held = 0;
  private readonly heldByTarget = new Map<string, number>();
  private readonly accounts = new WeakMap<AccountedRun, AnswerAccount>();

  /**
   * @param capacity - The budget in characters; from the process's heap by default.
   */
  constructor(capacity: number = budgetForHeap(getHeapStatistics().heap_size_limit)) {
    this.capacity = capacity;
    this.targetCapacity = Math.floor(capacity / 2);
  }

  /** The characters held across the server now. */
  get heldCharacters(): number {
    return this.held;
  }

  /**
   * The characters one target holds now.
   *
   * @param target - The target.
   * @returns Its holding; 0 when it holds none.
   */
  heldBy(target: string): number {
    return this.heldByTarget.get(target) ?? 0;
  }

  /**
   * The account of one call's run: made on first use, and closed when the run closes, which gives
   * back what it holds.
   *
   * @param run - The call's run.
   * @param target - The target its answers come from.
   * @returns The run's one account; the same one on every later use.
   */
  accountFor(run: AccountedRun, target: string): AnswerAccount {
    const existing = this.accounts.get(run);
    if (existing !== undefined) {
      return existing;
    }
    const account = new AnswerAccount(this, target);
    this.accounts.set(run, account);
    run.keep(() => account.close());
    return account;
  }

  /**
   * Holds text the server keeps after its call has finished: the rest of a long answer, kept for
   * the client that asked (`AnswerPageStore`), for as long as it is kept. It counts toward the
   * server's total, so while it is held a live answer has that much less room; it counts toward
   * no target's half, so a target's own answers keep their half. It is admitted only when the
   * whole of it fits the total: unlike a live answer, no small holding is always admitted.
   *
   * @param characters - What the kept text holds: its UTF-8 bytes, never fewer than its characters.
   * @returns The holding, or `undefined` when it does not fit or is not a length.
   */
  holdKept(characters: number): KeptHolding | undefined {
    if (!isLength(characters) || this.held + characters > this.capacity) {
      return undefined;
    }
    this.held += characters;
    let isHeld = true;
    return {
      release: () => {
        if (!isHeld) {
          return;
        }
        isHeld = false;
        this.held -= characters;
      },
    };
  }

  /**
   * @internal Moves one account's holding, when the rules allow it. Giving back is always
   *   allowed, and so is growing to at most {@link NEVER_REFUSED_CHARACTERS}. A new holding that
   *   is not a whole, non-negative number of characters is refused, so no amount a runtime names
   *   can lower what the server counts as held.
   *
   * @param target - The account's target.
   * @param holding - What the account holds now, and what it would hold.
   * @returns True when the holding moved.
   */
  move(target: string, holding: Holding): boolean {
    if (!isLength(holding.to)) {
      return false;
    }
    const growth = holding.to - holding.from;
    const isAlwaysAllowed = growth <= 0 || holding.to <= NEVER_REFUSED_CHARACTERS;
    if (!isAlwaysAllowed && !this.fits(target, growth)) {
      return false;
    }
    this.held += growth;
    this.setHeldBy(target, this.heldBy(target) + growth);
    return true;
  }

  /** Whether growth fits both the budget and the target's half of it. */
  private fits(target: string, growth: number): boolean {
    return (
      this.held + growth <= this.capacity && this.heldBy(target) + growth <= this.targetCapacity
    );
  }

  /** Records a target's holding; a target holding nothing is forgotten. */
  private setHeldBy(target: string, characters: number): void {
    if (characters === 0) {
      this.heldByTarget.delete(target);
      return;
    }
    this.heldByTarget.set(target, characters);
  }
}

/**
 * What one call's run holds of the budget. It stores one amount, which every charge, reservation
 * and close moves in the budget, so the server's total is always the sum of its accounts'.
 *
 * - **Frames and lines.** A frame or line is charged in place of the one before it, because
 *   Orca's client and the local reader drop a frame once it is read (a keep-alive, a protocol
 *   check's answer): only the last, the answer, is kept.
 * - **A staged answer.** It is reserved before any part is read: the account then holds the
 *   larger of the reservation and the charge of the handle that named it, and never less while
 *   the reservation stands. Each part's frame takes the larger of that and its own length. An
 *   honest part's frame fits the reservation ({@link STAGED_PART_ENVELOPE_ALLOWANCE}), so an
 *   honest staged answer, once reserved, is never refused; a frame past it is charged, and refused
 *   when the budget cannot hold it. The handle's reply is not kept: the paired channel hands
 *   Orca's reader a minimal copy of it and drops it before the reservation, so a handle's charge
 *   that is the larger counts text the server no longer holds. Not counted, for each staged read:
 *   the first reply of a two-part batch while the second arrives, whose charge the second's
 *   replaces, so at most one frame.
 * - **Closing** gives everything back, once.
 */
export class AnswerAccount {
  /** What the account holds now: the one amount it stores. */
  private held = 0;
  /**
   * The least the account holds while a staged answer's reservation stands: the larger of the
   * reservation and the handle's charge; 0 before any.
   */
  private reserved = 0;
  private closed = false;
  private refused = false;

  /**
   * @param budget - The server's budget.
   * @param target - The target the run's answers come from.
   */
  constructor(
    private readonly budget: AnswerBudget,
    readonly target: string,
  ) {}

  /** True once a charge or a reservation was refused: the call's answer was dropped. */
  get isRefused(): boolean {
    return this.refused;
  }

  /** True once the run closed: the account holds nothing and admits nothing. */
  get isClosed(): boolean {
    return this.closed;
  }

  /**
   * Charges one frame's or line's text, before it is parsed, in place of the previous one's.
   * While a staged answer's reservation stands, the account holds the larger of the two, so a
   * part's frame within the reservation takes nothing more, and one past it takes the excess.
   *
   * @param characters - The text's length.
   * @returns True to parse it; false when it is refused, or the run has closed.
   */
  charge(characters: number): boolean {
    if (this.closed) {
      return false;
    }
    return this.holdNow(this.holdingFor(characters));
  }

  /**
   * Reserves a staged answer before any part is read. The account holds the larger of the
   * reservation and what it holds now, the charge of the handle that named the answer, and never
   * less while the reservation stands. The handle's reply itself is dropped by then (the paired
   * channel hands Orca's reader a minimal copy of it), so when its charge is the larger, the
   * account counts more than the server holds, never less. The two are not added, so one
   * target's half at the smallest budget still holds the largest staged answer. The channel reserves the answer's length and {@link STAGED_PART_ENVELOPE_ALLOWANCE},
   * which every honest part's frame fits, so this is the one point where an honest staged answer
   * can be refused. Orca's reader keeps no part that would take the parts past the length
   * (`readRuntimeRpcStagedReply` in Orca's
   * `src/shared/remote-runtime/requests/runtime-rpc-staged-reply-read.ts`), and joins them into
   * text of that length. A reservation that is not a length is refused, and a refused reservation
   * leaves the account as it was.
   *
   * @param characters - The reservation: the length the handle names, and the allowance.
   * @returns True to read it; false when it is refused, or the run has closed.
   */
  reserve(characters: number): boolean {
    if (this.closed) {
      return false;
    }
    const holding = isLength(characters) ? Math.max(this.held, characters) : characters;
    if (!this.holdNow(holding)) {
      return false;
    }
    this.reserved = holding;
    return true;
  }

  /** Gives back everything the account holds, once; later charges are refused. */
  close(): void {
    if (this.closed) {
      return;
    }
    this.closed = true;
    this.holdNow(0);
    this.reserved = 0;
  }

  /**
   * What a frame of this length makes the account hold: the reservation while the frame is a
   * length that fits it, and otherwise the value itself, which the budget refuses when it is not a
   * length.
   */
  private holdingFor(characters: number): number {
    const fitsReservation = isLength(characters) && characters <= this.reserved;
    return fitsReservation ? this.reserved : characters;
  }

  /** Moves what the account holds in the budget, and stores it; a refusal is remembered. */
  private holdNow(characters: number): boolean {
    if (!this.budget.move(this.target, { from: this.held, to: characters })) {
      this.refused = true;
      return false;
    }
    this.held = characters;
    return true;
  }
}

/**
 * The account of the native request being dialled: the paired channel sets it around each dial.
 *
 * Which call a native frame is charged to goes with the socket, not with the code that happens to
 * run: the socket Orca's client builds inside a dial takes this account once, at construction
 * (`native/socket/deferred-web-socket.ts`), and sets it as {@link frameAccounts} around the emit
 * of each of its messages, where the request router charges the frame before parsing it
 * (`native/socket/counted-request-frames.ts`). So neither a connection opened in another call's
 * context nor how Node carries async context through `net`, `tls`, `http` and `ws` can move a
 * frame to another call. A stream dials outside any account: its socket carries none, and its
 * frames are not answers.
 */
export const callAccounts = new AsyncLocalStorage<AnswerAccount>();

/** The account a native socket took when it was built; `undefined` for one built outside a dial. */
export interface SocketAccount {
  readonly account: AnswerAccount | undefined;
}

/** The account of the native socket whose message is being emitted: set around each `message`. */
export const frameAccounts = new AsyncLocalStorage<SocketAccount>();
