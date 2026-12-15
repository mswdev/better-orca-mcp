/**
 * Orca files this server copies code from or relies on the inner workings of, rather than bundling
 * them (`watched` in `entries.json`). Each is pinned by the SHA-256 of its whole text at the pinned
 * commit, so any change to the file, not only to a declaration's head, fails vendoring until a
 * person has compared the file with what depends on it and recorded the new hash.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { WatchedSource } from "./entries.js";

/**
 * The SHA-256 hex digest of a file's whole text, byte for byte.
 *
 * @param text - The file's text.
 * @returns The digest.
 */
export function fileFingerprint(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

/**
 * Checks every watched Orca file against its recorded hash.
 *
 * @param checkout - The verified Orca checkout.
 * @param watched - The watched files with their recorded hashes.
 * @throws Error naming each file whose text changed, what depends on it, and its new hash.
 */
export function assertWatchedSources(checkout: string, watched: readonly WatchedSource[]): void {
  const changed = watched
    .map((source) => ({ source, current: currentFingerprint(checkout, source) }))
    .filter(({ source, current }) => current !== source.sha256)
    .map(({ source, current }) => `  ${source.module} (${source.note}): ${current}`);
  if (changed.length > 0) {
    throw new Error(
      "Orca files this server copies from or relies on changed; compare each with what depends " +
        `on it, then record the new hash in entries.json:\n${changed.join("\n")}`,
    );
  }
}

/** The hash of one watched file as it is in the checkout. */
function currentFingerprint(checkout: string, source: WatchedSource): string {
  return fileFingerprint(readFileSync(join(checkout, source.module), "utf8"));
}
