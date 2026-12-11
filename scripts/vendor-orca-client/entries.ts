/**
 * The checked-in list of what is vendored from Orca (`entries.json`): for each defining module,
 * its named exports and each one's expected signature fingerprint.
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

const EntriesSchema = z.strictObject({
  /** Runtime exports bundled into the client. */
  bundled: z.array(EntryGroupSchema).min(1),
  /** Types the facade mirrors: fingerprinted, never bundled. */
  typesOnly: z.array(EntryGroupSchema),
});

/** One defining module and the names taken from it, with their expected fingerprints. */
export type EntryGroup = z.infer<typeof EntryGroupSchema>;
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
