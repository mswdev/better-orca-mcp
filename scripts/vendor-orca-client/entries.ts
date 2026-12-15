/**
 * The checked-in list of what is vendored from Orca (`entries.json`): for each defining module,
 * its named exports and each one's expected signature fingerprint, and the Orca files this server
 * copies code from or relies on the inner workings of, each with the hash of its whole text.
 */
import { readFileSync } from "node:fs";
import { z } from "zod";

/** A path under the Orca checkout's `src/`, as `entries.json` names it. */
const ORCA_MODULE_PATH = /^src\/[a-z0-9/-]+\.ts$/;
/** A JavaScript identifier. */
const EXPORT_NAME = /^[A-Za-z_$][A-Za-z0-9_$]*$/;
/** A SHA-256 hex digest, or empty while a new entry awaits its first review. */
const FINGERPRINT = /^([0-9a-f]{64})?$/;

const EntryGroupSchema = z.strictObject({
  module: z.string().regex(ORCA_MODULE_PATH),
  exports: z.record(z.string().regex(EXPORT_NAME), z.string().regex(FINGERPRINT)),
});

/** A path under this repository's `src/`. */
const REPOSITORY_SOURCE_PATH = /^src\/[a-z0-9/-]+\.ts$/;
/** The longest note on a watched file. */
const MAX_NOTE_LENGTH = 200;

const WatchedSourceSchema = z.strictObject({
  module: z.string().regex(ORCA_MODULE_PATH),
  /** This server's file that copies from it or relies on it. */
  dependent: z.string().regex(REPOSITORY_SOURCE_PATH),
  /** What the dependent takes from it, for whoever compares the two after a change. */
  note: z.string().min(1).max(MAX_NOTE_LENGTH),
  /** The SHA-256 of the Orca file's whole text, or empty while it awaits its first review. */
  sha256: z.string().regex(FINGERPRINT),
});

const EntriesSchema = z.strictObject({
  /** Runtime exports bundled into the client. */
  bundled: z.array(EntryGroupSchema).min(1),
  /** Types the facade mirrors: fingerprinted, never bundled. */
  typesOnly: z.array(EntryGroupSchema),
  /** Orca files this server copies from or relies on, each pinned by its whole text. */
  watched: z.array(WatchedSourceSchema),
});

/** One defining module and the names taken from it, with their expected fingerprints. */
export type EntryGroup = z.infer<typeof EntryGroupSchema>;
/** One Orca file this server copies from or relies on, with the file that depends on it. */
export type WatchedSource = z.infer<typeof WatchedSourceSchema>;
/** The whole entry list. */
export type Entries = z.infer<typeof EntriesSchema>;

/** Where the entry list lives. */
export const ENTRIES_FILE = new URL("./entries.json", import.meta.url);

/**
 * Reads and validates the entry list.
 *
 * @returns The entries.
 * @throws Error when the file does not match the schema.
 */
export function loadEntries(): Entries {
  return EntriesSchema.parse(JSON.parse(readFileSync(ENTRIES_FILE, "utf8")));
}
