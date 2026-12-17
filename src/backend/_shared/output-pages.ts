import { randomBytes } from "node:crypto";
import type { OperationAddress } from "../../catalog/operation.js";
import type { TargetName } from "../../fleet/target.js";

/** How long an unread remainder is kept. */
export const OUTPUT_PAGE_TTL_MS = 5 * 60 * 1000;
/** The most remainders kept at once; the oldest goes first. */
export const MAX_STORED_PAGES = 64;
/**
 * The most bytes all remainders may hold together; a larger remainder is not kept at all. They are
 * kept as UTF-8 bytes, outside the JavaScript heap, so this is what they hold in memory.
 */
export const MAX_STORED_PAGE_BYTES = 64 * 1024 * 1024;
/** Random bytes in a cursor: unguessable, so a cursor cannot be forged. */
const CURSOR_BYTES = 16;
/** Bits 10xxxxxx mark a UTF-8 continuation byte, which no cut may start at. */
const UTF8_CONTINUATION_MASK = 0b1100_0000;
const UTF8_CONTINUATION_BITS = 0b1000_0000;

/** Who may read a remainder: the same target and operation that produced it. */
export interface PageOwner {
  readonly target: TargetName;
  readonly operation: OperationAddress;
}

/** One page of a long result. */
export interface OutputPage {
  /** The page's text: a slice of the result's JSON. */
  readonly text: string;
  /** True when more of the result follows this page. */
  readonly truncated: boolean;
  /** Pass back to read the next page; absent on the last page, or when the rest was not kept. */
  readonly nextCursor?: string;
}

/** A stored remainder, as UTF-8. */
interface StoredRemainder {
  readonly owner: string;
  readonly bytes: Buffer;
  readonly expiresAt: number;
}

/** Clock and randomness, injectable for tests. */
export interface OutputPageStoreOptions {
  readonly now?: () => number;
  readonly createCursor?: () => string;
}

/**
 * Splits text into a first page of at most `limitBytes` UTF-8 bytes and the rest, never cutting a
 * character in two.
 *
 * @param text - Any text.
 * @param limitBytes - The most bytes in the first page; at least 4, the longest UTF-8 character.
 * @returns The first page and the remainder (empty when everything fits).
 */
export function splitAtByteLimit(text: string, limitBytes: number): { head: string; rest: string } {
  const bytes = Buffer.from(text, "utf8");
  const cut = cutAtByteLimit(bytes, limitBytes);
  return {
    head: bytes.subarray(0, cut).toString("utf8"),
    rest: bytes.subarray(cut).toString("utf8"),
  };
}

/**
 * Where the first page of UTF-8 text ends: at most `limitBytes` in, never inside a character.
 *
 * @param bytes - UTF-8 encoded from a JavaScript string.
 * @param limitBytes - The most bytes in the first page; at least 4, the longest UTF-8 character.
 * @returns The length of the first page; `bytes.length` when everything fits.
 */
function cutAtByteLimit(bytes: Buffer, limitBytes: number): number {
  if (bytes.length <= limitBytes) {
    return bytes.length;
  }
  let cut = limitBytes;
  // `cut` stays inside the buffer, which is longer than the limit here, and the loop stops at 0 at
  // the latest: UTF-8 encoded from a JavaScript string never starts with a continuation byte. A
  // limit under 4 can leave the head empty, so the backend refuses one (MIN_PAGE_BYTES).
  while ((bytes.readUInt8(cut) & UTF8_CONTINUATION_MASK) === UTF8_CONTINUATION_BITS) {
    cut -= 1;
  }
  return cut;
}

/**
 * Keeps the unread rest of truncated results in memory, each under an opaque random cursor that
 * is single-use and valid only for the target and operation that produced it. Bounded by count,
 * total size and age: at most {@link MAX_STORED_PAGES} remainders and {@link MAX_STORED_PAGE_BYTES}
 * of UTF-8, each for at most {@link OUTPUT_PAGE_TTL_MS}. The server keeps one store for both
 * backends, so that is what all remainders hold together.
 *
 * WARNING: no MCP call reaches this store today. Every gated caller asks the backend for the
 * whole answer (`CURATED_ANSWER_LIMIT_BYTES`, the answer cap) and passes no cursor, so an answer
 * is returned whole or refused and no remainder is stored or read; only the `doctor` command, a
 * process of its own, can store one, and it never reads it. Before any caller passes a cursor:
 * - a remainder must be bound to the client that asked, not only to its target and operation;
 * - it must be stored only after the gate's steps over the whole answer: stored here, it has had
 *   only the backend's redaction pass, not the gate's, nor the removal of the method's answer
 *   secrets (`RPC_ANSWER_SECRET_PATHS`) or of the secrets the call sent;
 * - a cursor must be forgotten only when its owner reads it: {@link OutputPageStore.nextPage}
 *   uses it up on any read, so a wrong owner's read now throws the owner's remainder away.
 */
export class OutputPageStore {
  private readonly remainders = new Map<string, StoredRemainder>();
  private storedBytes = 0;
  private readonly now: () => number;
  private readonly createCursor: () => string;

  /**
   * @param options - Clock and cursor source; the real ones by default.
   */
  constructor(options: OutputPageStoreOptions = {}) {
    this.now = options.now ?? Date.now;
    this.createCursor = options.createCursor ?? (() => randomBytes(CURSOR_BYTES).toString("hex"));
  }

  /**
   * Cuts a result into its first page, keeping the rest for later.
   *
   * @param text - The whole result as JSON text.
   * @param limitBytes - The most bytes in the page.
   * @param owner - The target and operation that produced it.
   * @returns The first page, with a cursor when there is more and it could be kept.
   */
  firstPage(text: string, limitBytes: number, owner: PageOwner): OutputPage {
    return this.pageOf(Buffer.from(text, "utf8"), limitBytes, owner);
  }

  /**
   * Reads the next page. The cursor is used up either way.
   *
   * @param cursor - A cursor from an earlier page.
   * @param limitBytes - The most bytes in this page.
   * @param owner - The target and operation asking.
   * @returns The page, or `undefined` when the cursor is unknown, expired or not the owner's.
   */
  nextPage(cursor: string, limitBytes: number, owner: PageOwner): OutputPage | undefined {
    this.dropExpired();
    const stored = this.remainders.get(cursor);
    if (stored === undefined) {
      return undefined;
    }
    this.forget(cursor, stored);
    if (stored.owner !== ownerKey(owner)) {
      return undefined;
    }
    return this.pageOf(stored.bytes, limitBytes, owner);
  }

  /** Cuts UTF-8 text into its first page, keeping the rest for later. */
  private pageOf(bytes: Buffer, limitBytes: number, owner: PageOwner): OutputPage {
    const cut = cutAtByteLimit(bytes, limitBytes);
    const isTruncated = cut < bytes.length;
    const nextCursor = isTruncated ? this.keep(bytes.subarray(cut), owner) : undefined;
    return {
      text: bytes.subarray(0, cut).toString("utf8"),
      truncated: isTruncated,
      ...(nextCursor === undefined ? {} : { nextCursor }),
    };
  }

  /** Stores a remainder, evicting the oldest to make room; `undefined` when it cannot fit. */
  private keep(rest: Buffer, owner: PageOwner): string | undefined {
    if (rest.length > MAX_STORED_PAGE_BYTES) {
      return undefined;
    }
    this.dropExpired();
    while (
      this.remainders.size >= MAX_STORED_PAGES ||
      this.storedBytes + rest.length > MAX_STORED_PAGE_BYTES
    ) {
      this.evictOldest();
    }
    const cursor = this.createCursor();
    const expiresAt = this.now() + OUTPUT_PAGE_TTL_MS;
    // A copy, so the page already sent does not stay in memory with the rest.
    const bytes = Buffer.from(rest);
    this.remainders.set(cursor, { owner: ownerKey(owner), bytes, expiresAt });
    this.storedBytes += bytes.length;
    return cursor;
  }

  /** Forgets every expired remainder. */
  private dropExpired(): void {
    const now = this.now();
    for (const [cursor, stored] of this.remainders) {
      if (stored.expiresAt <= now) {
        this.forget(cursor, stored);
      }
    }
  }

  /** Forgets the oldest remainder (maps iterate in insertion order). */
  private evictOldest(): void {
    const [cursor, stored] = this.remainders.entries().next().value as [string, StoredRemainder];
    this.forget(cursor, stored);
  }

  /** Removes one remainder and its bytes from the total. */
  private forget(cursor: string, stored: StoredRemainder): void {
    this.remainders.delete(cursor);
    this.storedBytes -= stored.bytes.length;
  }
}

/** One string per target and operation. */
function ownerKey(owner: PageOwner): string {
  return JSON.stringify([owner.target, owner.operation.surface, owner.operation.name]);
}
