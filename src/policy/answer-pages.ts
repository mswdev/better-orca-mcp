/**
 * The rest of a long answer, kept for the client that asked so it can read on in pages: the only
 * place this server keeps an answer after its call. The policy gate owns the one store; a run
 * tool keeps a remainder through the keeper the gate puts on that call's execution, and a page is
 * read through the gate (`PolicyGate.readPage`), which decides and records the read.
 *
 * - **What is kept** is the rest of the answer's final text: the JSON of the answer after the
 *   backend's redaction pass, the gate's own pass, the method's answer secrets and the call's own
 *   secrets, cut where the first page ended. A page is a slice of it: reading one runs nothing.
 * - **Who may read it**: the client that ran the call ({@link clientKeyOf}), for the same target
 *   and operation. A cursor anyone else presents is unknown to them, and changes nothing.
 * - **Bounds**: per client and server-wide, by count and bytes; a client's new remainder pushes
 *   out only that client's oldest. The bytes are held against the server's answer budget.
 */
import { randomBytes } from "node:crypto";
import type { AnswerBudget, KeptHolding } from "../backend/_shared/answer-budget.js";
import { cutAtByteLimit } from "../backend/_shared/output-cut.js";
import type { BackendKind } from "../backend/backend.js";
import {
  formatOperationAddress,
  type OperationAddress,
  type OperationClass,
} from "../catalog/operation.js";
import type { TargetName } from "../fleet/target.js";
import type { AuthContext } from "./auth-context.js";

const MIB = 1024 * 1024;
/**
 * How long a remainder is kept, from the call that produced it: every cursor of its chain expires
 * then, however recently it was minted. Ten minutes reads a remainder at the per-client bound in
 * pages of the smallest output limit with time to spare, and bounds how long any one is held.
 */
export const REMAINDER_TTL_MS = 10 * 60 * 1000;
/** The most remainders one client keeps; its oldest goes first. */
export const MAX_REMAINDERS_PER_CLIENT = 8;
/**
 * The most bytes one client's remainders hold together, and so the largest remainder kept. At the
 * default output limit a page shows about 20 KiB of an answer, so this is about a hundred pages.
 */
export const MAX_REMAINDER_BYTES_PER_CLIENT = 2 * MIB;
/** The most remainders kept across the server. */
export const MAX_REMAINDERS = 64;
/**
 * The most bytes all remainders hold together: a quarter of the smallest answer budget
 * (`MIN_BUDGET_CHARACTERS`), so a full store still leaves the budget room for the largest answer.
 */
export const MAX_REMAINDER_BYTES = 8 * MIB;
/** Random bytes in a cursor: unguessable, so a cursor cannot be forged. */
const CURSOR_BYTES = 16;
/** A cursor's length: its random bytes in hex. Every cursor has it. */
export const CURSOR_LENGTH = 2 * CURSOR_BYTES;
/** The first and last units of a UTF-16 high surrogate, which a cut must not end after. */
const HIGH_SURROGATE_FIRST = 0xd800;
const HIGH_SURROGATE_LAST = 0xdbff;

/** What the gate decides a page read on, and what a page says of the call it came from. */
export interface RemainderFacts {
  /** The target the call ran on. */
  readonly target: TargetName;
  /** The operation as the caller named it. */
  readonly operation: OperationAddress;
  /** The class the gate applied to the call; undefined when it had none. */
  readonly operationClass: OperationClass | undefined;
  /** True when a person confirmed the call. */
  readonly confirmedByHuman: boolean;
  /** The backend that answered. */
  readonly backend: BackendKind;
  /** Every command path the call could run: what the operator's deny patterns are matched with. */
  readonly commandPaths: readonly OperationAddress[];
  /** The call's audit id, so a page read's record names the call whose answer it shows. */
  readonly callId: string;
}

/** Who may read a remainder: one client, for one target and operation. */
export interface PageOwner {
  readonly clientKey: string;
  readonly target: string;
  readonly operation: OperationAddress;
}

/** A window of a remainder: what one page may show at most. */
export interface RemainderWindow {
  /** The text, cut at a byte limit and never inside a character. */
  readonly text: string;
  /** True when the window holds everything left. */
  readonly isRest: boolean;
}

/** Clock, cursors and the timer, injectable for tests. */
export interface AnswerPageStoreOptions {
  /** The server's budget for answer text, which kept remainders are held against. */
  readonly budget: AnswerBudget;
  readonly now?: () => number;
  readonly createCursor?: () => string;
  /** Runs a callback after a delay, without keeping the process alive; returns nothing. */
  readonly schedule?: (delayMs: number, callback: () => void) => void;
}

/**
 * The client a caller is, for owning remainders: the stdio client, the bearer token's principal
 * (every holder of the token is one client: over stateless HTTP nothing else tells them apart),
 * or one OAuth grant. A caller with no identity (scheme `none`, or an OAuth caller without its
 * grant) owns none, so nothing is kept for it.
 *
 * @param auth - The caller.
 * @returns A key for the client, or `undefined` when nothing may be kept for it.
 */
export function clientKeyOf(auth: AuthContext): string | undefined {
  if (auth.scheme === "stdio" || auth.scheme === "bearer") {
    return JSON.stringify([auth.scheme, auth.clientId]);
  }
  if (auth.scheme === "oauth" && auth.grantId !== undefined) {
    return JSON.stringify([auth.scheme, auth.clientId, auth.grantId]);
  }
  return undefined;
}

/**
 * Where a page of text ends: at most `fitted` characters in, never between the two halves of a
 * surrogate pair, and never before the first character while there is one, so reading pages
 * always ends.
 *
 * @param text - The text a page is cut from.
 * @param fitted - How many characters of it fit the page.
 * @returns The page's length.
 */
export function pageEnd(text: string, fitted: number): number {
  let end = Math.min(Math.max(Math.floor(fitted), 0), text.length);
  if (end > 0 && end < text.length && isHighSurrogate(text.charCodeAt(end - 1))) {
    end -= 1;
  }
  if (end > 0 || text.length === 0) {
    return end;
  }
  return isHighSurrogate(text.charCodeAt(0)) && text.length > 1 ? 2 : 1;
}

/** True for the first half of a surrogate pair. */
function isHighSurrogate(unit: number): boolean {
  return unit >= HIGH_SURROGATE_FIRST && unit <= HIGH_SURROGATE_LAST;
}

/** One kept remainder. */
class StoredRemainder {
  /** Bytes already shown. */
  offset = 0;
  /** `stored` under its cursor, `claimed` by a read in progress, `gone` once dropped. */
  state: "stored" | "claimed" | "gone" = "stored";

  constructor(
    public cursor: string,
    readonly keys: { readonly owner: string; readonly client: string },
    readonly kept: {
      readonly facts: RemainderFacts;
      readonly bytes: Buffer;
      readonly expiresAt: number;
      readonly holding: KeptHolding;
    },
  ) {}
}

/**
 * The server's store of remainders, owned by the policy gate. See the module comment.
 */
export class AnswerPageStore {
  private readonly byCursor = new Map<string, StoredRemainder>();
  /** Every remainder in the order it was kept, which is the order it expires. */
  private readonly kept = new Set<StoredRemainder>();
  private readonly byClient = new Map<string, Set<StoredRemainder>>();
  private keptBytes = 0;
  private isSweepArmed = false;
  private readonly now: () => number;
  private readonly createCursor: () => string;
  private readonly schedule: (delayMs: number, callback: () => void) => void;

  /**
   * @param options - The answer budget, and the clock, cursor source and timer.
   */
  constructor(private readonly options: AnswerPageStoreOptions) {
    this.now = options.now ?? Date.now;
    this.createCursor = options.createCursor ?? (() => randomBytes(CURSOR_BYTES).toString("hex"));
    this.schedule = options.schedule ?? scheduleUnref;
  }

  /** The remainders kept now. */
  get size(): number {
    return this.kept.size;
  }

  /** The bytes they hold. */
  get bytes(): number {
    return this.keptBytes;
  }

  /**
   * Keeps a remainder for its owner, pushing out that client's oldest when its bounds or the
   * server's need room. Never pushes out another client's.
   *
   * @param owner - Who may read it.
   * @param facts - What a read is decided on.
   * @param text - The rest of the answer's final text; not empty.
   * @returns The cursor to its first page, or `undefined` when it is not kept: larger than a
   *   client may keep, no room once the client's own are gone, or the budget is full.
   */
  keep(owner: PageOwner, facts: RemainderFacts, text: string): string | undefined {
    this.sweepExpired();
    // A text has at least as many UTF-8 bytes as characters: one too long is refused unmeasured.
    if (text.length > MAX_REMAINDER_BYTES_PER_CLIENT) {
      return undefined;
    }
    const length = Buffer.byteLength(text, "utf8");
    const evicted = this.evictionsFor(owner.clientKey, length);
    // Held before any of the client's own is pushed out: a remainder the budget has no room for
    // costs the client nothing it keeps.
    const holding = evicted === undefined ? undefined : this.options.budget.holdKept(length);
    if (evicted === undefined || holding === undefined) {
      return undefined;
    }
    for (const remainder of evicted) {
      this.drop(remainder);
    }
    const kept = { facts, bytes: Buffer.from(text, "utf8"), holding };
    return this.add(owner, kept);
  }

  /**
   * Takes a remainder out of reach for one read, at once, before anything waits: a second read of
   * the same cursor finds nothing until the claim is put back. A cursor that is unknown, expired
   * or another owner's gives `undefined`, and nothing changes.
   *
   * @param cursor - The cursor presented.
   * @param owner - Who presents it.
   * @returns The claim, or `undefined`.
   */
  claim(cursor: string, owner: PageOwner): RemainderClaim | undefined {
    this.sweepExpired();
    const remainder = this.byCursor.get(cursor);
    if (remainder === undefined || remainder.keys.owner !== ownerKey(owner)) {
      return undefined;
    }
    this.byCursor.delete(cursor);
    remainder.state = "claimed";
    return new RemainderClaim(this, remainder);
  }

  /**
   * @internal Puts a claimed remainder back under its cursor, unless it is gone or expired.
   *
   * @returns True when it is kept under its cursor again.
   */
  putBack(remainder: StoredRemainder): boolean {
    if (remainder.state !== "claimed") {
      return false;
    }
    if (remainder.kept.expiresAt <= this.now()) {
      this.drop(remainder);
      return false;
    }
    remainder.state = "stored";
    this.byCursor.set(remainder.cursor, remainder);
    return true;
  }

  /**
   * @internal Moves a claimed remainder past a page that was shown, and puts the rest back under
   * a fresh cursor; drops it after the last page, or when it went or expired meanwhile.
   */
  advance(remainder: StoredRemainder, shownBytes: number): string | undefined {
    remainder.offset += shownBytes;
    const isFinished = remainder.offset >= remainder.kept.bytes.length;
    if (isFinished || remainder.state !== "claimed") {
      this.drop(remainder);
      return undefined;
    }
    remainder.cursor = this.createCursor();
    return this.putBack(remainder) ? remainder.cursor : undefined;
  }

  /**
   * The client's oldest remainders to push out so a new one of `length` bytes fits its bounds and
   * the server's, or `undefined` when even all of them would not make room.
   */
  private evictionsFor(client: string, length: number): StoredRemainder[] | undefined {
    if (length > MAX_REMAINDER_BYTES_PER_CLIENT) {
      return undefined;
    }
    const own = [...(this.byClient.get(client) ?? [])];
    const room = { count: own.length, bytes: sumBytes(own), evicted: 0, freed: 0 };
    while (!this.fits(room, length)) {
      const oldest = own[room.evicted];
      if (oldest === undefined) {
        return undefined;
      }
      room.evicted += 1;
      room.freed += oldest.kept.bytes.length;
    }
    return own.slice(0, room.evicted);
  }

  /** Whether a new remainder fits once some of its client's are pushed out. */
  private fits(
    room: { count: number; bytes: number; evicted: number; freed: number },
    length: number,
  ): boolean {
    const isClientRoom =
      room.count - room.evicted < MAX_REMAINDERS_PER_CLIENT &&
      room.bytes - room.freed + length <= MAX_REMAINDER_BYTES_PER_CLIENT;
    const isServerRoom =
      this.kept.size - room.evicted < MAX_REMAINDERS &&
      this.keptBytes - room.freed + length <= MAX_REMAINDER_BYTES;
    return isClientRoom && isServerRoom;
  }

  /** Records a new remainder everywhere, arms the sweep, and returns its first cursor. */
  private add(owner: PageOwner, kept: Omit<StoredRemainder["kept"], "expiresAt">): string {
    const keys = { owner: ownerKey(owner), client: owner.clientKey };
    const expiresAt = this.now() + REMAINDER_TTL_MS;
    const remainder = new StoredRemainder(this.createCursor(), keys, { ...kept, expiresAt });
    this.byCursor.set(remainder.cursor, remainder);
    this.kept.add(remainder);
    const own = this.byClient.get(remainder.keys.client) ?? new Set<StoredRemainder>();
    own.add(remainder);
    this.byClient.set(remainder.keys.client, own);
    this.keptBytes += remainder.kept.bytes.length;
    this.armSweep();
    return remainder.cursor;
  }

  /** Forgets a remainder everywhere and gives its bytes back to the budget; once. */
  private drop(remainder: StoredRemainder): void {
    if (remainder.state === "gone") {
      return;
    }
    remainder.state = "gone";
    this.byCursor.delete(remainder.cursor);
    this.kept.delete(remainder);
    const own = this.byClient.get(remainder.keys.client);
    own?.delete(remainder);
    if (own?.size === 0) {
      this.byClient.delete(remainder.keys.client);
    }
    this.keptBytes -= remainder.kept.bytes.length;
    remainder.kept.holding.release();
  }

  /** Drops every expired remainder: the oldest first, as they were kept. */
  private sweepExpired(): void {
    const now = this.now();
    for (const remainder of this.kept) {
      if (remainder.kept.expiresAt > now) {
        return;
      }
      this.drop(remainder);
    }
  }

  /** Sweeps when the oldest remainder expires, so its bytes go back without another call. */
  private armSweep(): void {
    const [oldest] = this.kept;
    if (this.isSweepArmed || oldest === undefined) {
      return;
    }
    this.isSweepArmed = true;
    this.schedule(Math.max(0, oldest.kept.expiresAt - this.now()), () => {
      this.isSweepArmed = false;
      this.sweepExpired();
      this.armSweep();
    });
  }
}

/**
 * One read's hold on a remainder: what the gate decides on, the window a page is cut from, and
 * the two ways the read ends. A claim that is neither advanced nor put back keeps the remainder
 * out of reach until it expires.
 */
export class RemainderClaim {
  /**
   * @param store - The store it came from.
   * @param remainder - The remainder claimed.
   */
  constructor(
    private readonly store: AnswerPageStore,
    private readonly remainder: StoredRemainder,
  ) {}

  /** What the read is decided on. */
  get facts(): RemainderFacts {
    return this.remainder.kept.facts;
  }

  /** The UTF-8 bytes of the remainder not shown yet. */
  get remainingBytes(): number {
    return this.remainder.kept.bytes.length - this.remainder.offset;
  }

  /**
   * The next window of the remainder: at most `limitBytes` of it, never cut inside a character.
   *
   * @param limitBytes - The most UTF-8 bytes it holds; at least 4.
   * @returns The window.
   */
  window(limitBytes: number): RemainderWindow {
    const rest = this.remainder.kept.bytes.subarray(this.remainder.offset);
    const end = cutAtByteLimit(rest, limitBytes);
    return { text: rest.subarray(0, end).toString("utf8"), isRest: end === rest.length };
  }

  /** The read was refused or failed: the remainder is as it was, under the same cursor. */
  putBack(): void {
    this.store.putBack(this.remainder);
  }

  /**
   * A page was shown: the rest gets a fresh cursor, or is dropped after the last page.
   *
   * @param page - The text the page showed: the start of the last window.
   * @returns The cursor to the rest, or `undefined` when nothing is left or it was dropped.
   */
  advance(page: string): string | undefined {
    return this.store.advance(this.remainder, Buffer.byteLength(page, "utf8"));
  }
}

/** One string for an owner. */
function ownerKey(owner: PageOwner): string {
  return JSON.stringify([owner.clientKey, owner.target, formatOperationAddress(owner.operation)]);
}

/** The bytes some remainders hold. */
function sumBytes(remainders: readonly StoredRemainder[]): number {
  return remainders.reduce((total, remainder) => total + remainder.kept.bytes.length, 0);
}

/** Runs a callback later on a timer that does not keep the process alive. */
function scheduleUnref(delayMs: number, callback: () => void): void {
  setTimeout(callback, delayMs).unref();
}
