/**
 * TEST SUPPORT ONLY: reads what the terminal stub recorded. The stub prints one line per event,
 * `[stub-agent] <label> <base64 text>`: `ready` (its session id), `typed` (every chunk of input
 * exactly as it arrived), `prompt` (each submitted prompt) and `exit`. Base64 keeps the input off
 * the screen as text, so Orca's screen heuristics never react to it.
 */

import { waitFor } from "../_shared/wait-for.js";
import { resultOf } from "./harness-client.js";

/** What every stub record line starts with (`integration/agents/terminal-agent.ts`). */
export const STUB_RECORD_PREFIX = "[stub-agent]";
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
    const text = Buffer.from(encoded ?? "", "base64").toString("utf8");
    return [{ label: label as StubRecordLabel, text }];
  });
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
