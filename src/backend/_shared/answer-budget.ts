/**
 * The server's one budget for answer text: what Orca has answered and this server has not
 * finished reading, from every target, paired, `local` and CLI alike. It is counted in
 * characters (a string's `length`), taken before the text is parsed and given back once, when the
 * call's run closes, however the call ends.
 *
 * - **Size.** One sixteenth of the heap the process really has (`heap_size_limit`), and never
 *   less than twice the largest answer this server reads ({@link budgetForHeap}).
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
 * The smallest budget: twice the largest answer, so one target's half always holds one. An
 * answer's characters never outnumber its UTF-8 bytes.
 */
export const MIN_BUDGET_CHARACTERS = 2 * MAX_ANSWER_BYTES;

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
    if (!Number.isSafeInteger(holding.to) || holding.to < 0) {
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
 * What one call's run holds of the budget: its latest frame or line, or a staged answer's whole
 * length once reserved. A later frame replaces the earlier one's charge, because Orca's client
 * and the local reader drop a frame once it is read (a keep-alive, a protocol check's answer):
 * only the last, the answer, is kept. Closing gives everything back, once.
 */
export class AnswerAccount {
  private frame = 0;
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
   * Covered without a charge once a staged answer is reserved: its parts are that answer.
   *
   * @param characters - The text's length.
   * @returns True to parse it; false when it is refused, or the run has closed.
   */
  charge(characters: number): boolean {
    if (this.closed) {
      return false;
    }
    if (this.reserved > 0) {
      return true;
    }
    if (!this.budget.move(this.target, { from: this.frame, to: characters })) {
      this.refused = true;
      return false;
    }
    this.frame = characters;
    return true;
  }

  /**
   * Reserves a staged answer's whole length before any part is read, in place of everything the
   * account holds: the frame that named it is read and dropped by then. Once reserved, the parts
   * and the joined text take nothing more and are never refused: Orca's reader keeps no part that
   * would take the parts past the length (`readRuntimeRpcStagedReply` in Orca's
   * `src/shared/remote-runtime/requests/runtime-rpc-staged-reply-read.ts`). A refused reservation
   * leaves the account as it was.
   *
   * @param characters - The length the staged answer's handle names.
   * @returns True to read it; false when it is refused, or the run has closed.
   */
  reserve(characters: number): boolean {
    if (this.closed) {
      return false;
    }
    if (!this.budget.move(this.target, { from: this.frame + this.reserved, to: characters })) {
      this.refused = true;
      return false;
    }
    this.frame = 0;
    this.reserved = characters;
    return true;
  }

  /** Gives back everything the account holds, once; later charges are refused. */
  close(): void {
    if (this.closed) {
      return;
    }
    this.closed = true;
    this.budget.move(this.target, { from: this.frame + this.reserved, to: 0 });
    this.frame = 0;
    this.reserved = 0;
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
