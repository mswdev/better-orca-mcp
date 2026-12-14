import { z } from "zod";
import { isValidTargetName, type TargetName } from "../fleet/target.js";
import { CursorError } from "../policy/access/item-pages.js";

/**
 * The journal's cursor: opaque to a client, base64url JSON holding this process's epoch and a
 * position per target read. It is validated like the listing cursors in `item-pages.ts`: a
 * malformed or forged cursor is an argument error, and one from another run of the server is
 * reported as a gap, never trusted.
 */

/**
 * The longest cursor accepted. A cursor holds one position per target read, and a read reaches at
 * most `ORCA_MCP_EVENTS_MAX_TARGETS` (256 at most) targets of up to 63 characters each.
 */
export const MAX_JOURNAL_CURSOR_LENGTH = 32_768;

/** The cursor format's version, so a later format can refuse an older cursor cleanly. */
const CURSOR_VERSION = 1;

/** The longest epoch: a UUID. */
const MAX_EPOCH_LENGTH = 64;

/** What a cursor decodes to. */
const JournalCursorSchema = z.strictObject({
  v: z.literal(CURSOR_VERSION),
  e: z.string().min(1).max(MAX_EPOCH_LENGTH),
  p: z.record(z.string(), z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER)),
});

/** The message for a cursor that is not one this server made. */
export const INVALID_CURSOR_MESSAGE = "The cursor is not valid; call again without one.";

/** What a cursor says. */
export interface JournalPositions {
  /** False when the cursor came from another run of the server: its positions mean nothing here. */
  readonly isFromThisProcess: boolean;
  /** Each target's position: events after it are new to the reader. Empty for another run's. */
  readonly positions: ReadonlyMap<TargetName, number>;
}

/** The journal a cursor is read against: its epoch and its newest sequence. */
export interface CursorScope {
  readonly epoch: string;
  readonly latest: number;
}

/**
 * Reads a cursor.
 *
 * @param cursor - The cursor a previous read returned, or `undefined` for none.
 * @param scope - This process's epoch and the journal's newest sequence.
 * @returns The positions, or `undefined` without a cursor.
 * @throws CursorError when the cursor is malformed, names an invalid target, or points past the
 *   newest event of this process.
 */
export function readJournalCursor(
  cursor: string | undefined,
  scope: CursorScope,
): JournalPositions | undefined {
  if (cursor === undefined) {
    return undefined;
  }
  const decoded = cursor.length <= MAX_JOURNAL_CURSOR_LENGTH ? decode(cursor) : undefined;
  if (decoded === undefined || !Object.keys(decoded.p).every(isValidTargetName)) {
    throw new CursorError(INVALID_CURSOR_MESSAGE);
  }
  if (decoded.e !== scope.epoch) {
    return { isFromThisProcess: false, positions: new Map() };
  }
  const entries = Object.entries(decoded.p) as [TargetName, number][];
  if (entries.some(([, position]) => position > scope.latest)) {
    throw new CursorError(INVALID_CURSOR_MESSAGE);
  }
  return { isFromThisProcess: true, positions: new Map(entries) };
}

/**
 * Makes a cursor.
 *
 * @param epoch - This process's epoch.
 * @param positions - Each target's position: the reader has seen everything up to it.
 * @returns The opaque cursor.
 */
export function createJournalCursor(
  epoch: string,
  positions: ReadonlyMap<TargetName, number>,
): string {
  const payload = { v: CURSOR_VERSION, e: epoch, p: Object.fromEntries(positions) };
  return Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
}

/** The cursor's payload, or `undefined` when it is not one. */
function decode(cursor: string): z.infer<typeof JournalCursorSchema> | undefined {
  try {
    const json: unknown = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
    const parsed = JournalCursorSchema.safeParse(json);
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}
