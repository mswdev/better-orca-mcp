/**
 * Opaque cursors for lists that are paged by item. Every list tool takes `limit` and `cursor` and
 * answers `nextCursor` while more items remain; see the developer note at the top of
 * `curated-operation.ts`.
 *
 * A cursor holds the offset of the next item and a fingerprint of the listing it belongs to (the
 * tool and its filters), so it cannot be replayed against a different listing. It holds no
 * secret and needs no signature: a forged cursor can only choose an offset into a listing the
 * caller may read anyway. Each page is read afresh from Orca, so items added or removed between
 * pages can shift what the next page starts with.
 */
import { createHash } from "node:crypto";
import { z } from "zod";

/** The listing a cursor belongs to: the tool's name and every filter that shapes the list. */
export type PageQuery = Readonly<Record<string, string | number | boolean | null>>;

/** The longest cursor accepted; real ones are far shorter. */
export const MAX_CURSOR_LENGTH = 256;
/** The cursor format's version, so a later format can refuse an older cursor cleanly. */
const CURSOR_VERSION = 1;
/** Hex characters of the query's SHA-256 kept in the cursor. */
const FINGERPRINT_LENGTH = 16;

/** What a cursor decodes to. */
const CursorSchema = z.strictObject({
  v: z.literal(CURSOR_VERSION),
  o: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  q: z.string().length(FINGERPRINT_LENGTH),
});

/** A cursor that is malformed or belongs to another listing. */
export class CursorError extends Error {
  /**
   * @param message - Client-safe: why the cursor was refused.
   */
  constructor(message: string) {
    super(message);
    this.name = "CursorError";
  }
}

/**
 * Where a page starts.
 *
 * @param cursor - The cursor a previous page returned, or `undefined` for the first page.
 * @param query - The listing being paged, exactly as the cursor was made for it.
 * @returns The offset of the page's first item.
 * @throws CursorError when the cursor is malformed or was made for another listing.
 */
export function readPageStart(cursor: string | undefined, query: PageQuery): number {
  if (cursor === undefined) {
    return 0;
  }
  const decoded = cursor.length <= MAX_CURSOR_LENGTH ? decodeCursor(cursor) : undefined;
  if (decoded === undefined) {
    throw new CursorError("The cursor is not valid; start again without one.");
  }
  if (decoded.q !== fingerprintOf(query)) {
    throw new CursorError(
      "The cursor belongs to a different listing; repeat the call that returned it, or start again without one.",
    );
  }
  return decoded.o;
}

/**
 * Makes the cursor for the page starting at an offset.
 *
 * @param offset - The offset of the next page's first item.
 * @param query - The listing being paged.
 * @returns An opaque cursor.
 */
export function createPageCursor(offset: number, query: PageQuery): string {
  const payload = { v: CURSOR_VERSION, o: offset, q: fingerprintOf(query) };
  return Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
}

/** Decodes a cursor, or `undefined` when it is not one this server made. */
function decodeCursor(cursor: string): z.infer<typeof CursorSchema> | undefined {
  try {
    const decoded: unknown = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
    const parsed = CursorSchema.safeParse(decoded);
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}

/** A short hash of the query, independent of its keys' order. */
function fingerprintOf(query: PageQuery): string {
  const entries = Object.entries(query).sort(([first], [second]) => first.localeCompare(second));
  const digest = createHash("sha256").update(JSON.stringify(entries)).digest("hex");
  return digest.slice(0, FINGERPRINT_LENGTH);
}
