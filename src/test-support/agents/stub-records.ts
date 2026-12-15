/**
 * TEST SUPPORT ONLY: reads what the terminal stub recorded. The stub prints one line per event,
 * `[stub-agent] <label> <base64 text>`: `ready` (its session id), `typed` (every chunk of input
 * exactly as it arrived), `prompt` (each submitted prompt) and `exit`. Base64 keeps the input off
 * the screen as text, so Orca's screen heuristics never react to it. It is printed in groups of
 * {@link STUB_RECORD_GROUP_LENGTH} characters joined by {@link STUB_RECORD_GROUP_SEPARATOR}.
 */

import { waitFor } from "../_shared/wait-for.js";
import { resultOf } from "./harness-client.js";

/** What every stub record line starts with (`integration/agents/terminal-agent.ts`). */
export const STUB_RECORD_PREFIX = "[stub-agent]";
/**
 * What the stub puts in front of every record's text before encoding it
 * (`integration/agents/terminal-agent.ts`), so a record that starts with `~` reads back whole.
 * Records the stub printed before the guard existed have none.
 */
export const STUB_RECORD_GUARD = "~";
/**
 * The stub prints a record's base64 in groups of this many characters
 * (`integration/agents/terminal-agent.ts`). Every harness CLI read runs through the shared
 * redactor, which never judges a run of base64 shorter than 12 characters, so no record can read
 * as a piece of a pairing code; the base64 of a bare UUID, whole, does. Records the stub printed
 * before groups existed are one run.
 */
export const STUB_RECORD_GROUP_LENGTH = 8;
/** Joins a record's groups. */
export const STUB_RECORD_GROUP_SEPARATOR = ".";
/** Enough terminal lines for a whole test's records; Orca allows up to 2000. */
const RECORD_READ_LIMIT = 1_000;

/** The kinds of record the terminal stub prints. */
export type StubRecordLabel = "ready" | "typed" | "prompt" | "exit";

/** One decoded record. */
export interface StubRecord {
  label: StubRecordLabel;
  text: string;
}

/**
 * Decodes the stub's record lines out of a terminal tail, ignoring every other line.
 *
 * @param tail - Lines from `terminal read`.
 * @returns The records, oldest first.
 */
export function parseStubRecords(tail: readonly string[]): StubRecord[] {
  return tail.flatMap((line) => {
    const [prefix, label, encoded] = line.trim().split(" ");
    if (prefix !== STUB_RECORD_PREFIX || label === undefined) {
      return [];
    }
    // An empty payload prints no base64 at all, and the terminal trims the trailing space.
    return [{ label: label as StubRecordLabel, text: decodeStubPayload(encoded ?? "") }];
  });
}

/**
 * Encodes a record's text as the stub prints it: guarded, as base64, in groups.
 *
 * @param text - The text the stub records.
 * @returns The payload after the record's label.
 * @example encodeStubPayload("hi"); // "fmhp"
 */
export function encodeStubPayload(text: string): string {
  const encoded = Buffer.from(`${STUB_RECORD_GUARD}${text}`, "utf8").toString("base64");
  const groups: string[] = [];
  for (let start = 0; start < encoded.length; start += STUB_RECORD_GROUP_LENGTH) {
    groups.push(encoded.slice(start, start + STUB_RECORD_GROUP_LENGTH));
  }
  return groups.join(STUB_RECORD_GROUP_SEPARATOR);
}

/**
 * Decodes one record's payload and drops the stub's guard. A payload recorded before groups or
 * the guard existed has none and comes back whole.
 *
 * @param encoded - The base64 after the record's label, in groups or not.
 * @returns The text the stub recorded.
 * @example
 * decodeStubPayload(Buffer.from("~hi").toString("base64")); // "hi"
 */
export function decodeStubPayload(encoded: string): string {
  const base64 = encoded.replaceAll(STUB_RECORD_GROUP_SEPARATOR, "");
  const decoded = Buffer.from(base64, "base64").toString("utf8");
  return decoded.startsWith(STUB_RECORD_GUARD) ? decoded.slice(STUB_RECORD_GUARD.length) : decoded;
}

/**
 * Everything typed into the stub so far, joined in arrival order.
 *
 * @param records - From {@link readStubRecords}.
 * @returns The input bytes as text.
 */
export function typedText(records: readonly StubRecord[]): string {
  return records
    .filter((record) => record.label === "typed")
    .map((record) => record.text)
    .join("");
}

/**
 * Reads the stub's records from its terminal.
 *
 * @param handle - The stub's terminal handle.
 * @returns The records, oldest first.
 */
export async function readStubRecords(handle: string): Promise<StubRecord[]> {
  const read = await resultOf<{ terminal: { tail: string[] } }>([
    "terminal",
    "read",
    `--terminal=${handle}`,
    `--limit=${RECORD_READ_LIMIT}`,
  ]);
  return parseStubRecords(read.terminal.tail);
}

/**
 * Waits until the stub has printed a record that matches.
 *
 * @param handle - The stub's terminal handle.
 * @param matches - Picks the record.
 * @param waitingFor - Says what the record means, for the timeout message.
 * @returns All records at the time the match appeared.
 */
export function waitForStubRecord(
  handle: string,
  matches: (record: StubRecord) => boolean,
  waitingFor: string,
): Promise<StubRecord[]> {
  return waitFor(
    async () => {
      const records = await readStubRecords(handle);
      return records.some(matches) ? records : undefined;
    },
    { waitingFor },
  );
}
