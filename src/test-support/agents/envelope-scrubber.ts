/**
 * TEST SUPPORT ONLY: turns a recorded CLI envelope into a fixture that is stable and safe to
 * commit. Secrets are removed by the shared redactor (`src/redaction.ts`, strict level); this
 * module only replaces values that change from run to run (ids, handles, times, hashes) with
 * placeholders, and decodes the terminal stub's base64 records so their ids are replaced too.
 *
 * Placeholders are numbered by first appearance within one fixture, so a value that appears twice
 * (a handle that is also an `address`) gets the same placeholder both times.
 */
import { redactValue } from "../../redaction.js";
import { decodeStubPayload, STUB_RECORD_PREFIX } from "./stub-records.js";

/** Replaces every epoch-milliseconds number (a time between 2001 and 5138). */
export const EPOCH_MS_PLACEHOLDER = "<epoch-ms>";
/** Replaces every ISO 8601 timestamp. */
export const ISO_TIME_PLACEHOLDER = "<iso-time>";
/** Smallest and largest number read as epoch milliseconds: 13 or 14 digits. */
const EPOCH_MS_MIN = 1_000_000_000_000;
const EPOCH_MS_MAX = 99_999_999_999_999;

/** A kind of changing value and the pattern that finds it in a string, most specific first. */
const NUMBERED_PATTERNS: ReadonlyArray<{ kind: string; pattern: RegExp }> = [
  // Orca's launch operation ids: epoch milliseconds, a dash and 32 hex digits.
  { kind: "operation", pattern: /(?<![0-9a-zA-Z])\d{13}-[0-9a-f]{32}(?![0-9a-zA-Z])/g },
  // Not `\b`: a handle such as `term_<uuid>` has a word character right before the id.
  {
    kind: "uuid",
    pattern:
      /(?<![0-9a-zA-Z])[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?![0-9a-zA-Z])/gi,
  },
  // Git hashes, fingerprints and the random suffix of test workspace names.
  { kind: "hex", pattern: /(?<![0-9a-zA-Z])[0-9a-f]{7,64}(?![0-9a-zA-Z])/g },
];
const ISO_TIME_PATTERN = /\b\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})/g;
const LINE_BREAK = "\n";
/** A stub record line: prefix, label and base64 payload, in groups or not (`stub-records.ts`). */
const STUB_RECORD_PATTERN = /^\[stub-agent\] (\w+)(?: ([A-Za-z0-9+/=.]*))?$/;

/** Gives each distinct value of a kind the next number, the first time it is seen. */
class PlaceholderTable {
  private readonly placeholders = new Map<string, string>();
  private readonly counts = new Map<string, number>();

  /** The placeholder for one value, such as `<uuid-2>`. */
  placeholderFor(kind: string, value: string): string {
    const key = `${kind}:${value.toLowerCase()}`;
    const known = this.placeholders.get(key);
    if (known !== undefined) {
      return known;
    }
    const next = (this.counts.get(kind) ?? 0) + 1;
    this.counts.set(kind, next);
    const placeholder = `<${kind}-${next}>`;
    this.placeholders.set(key, placeholder);
    return placeholder;
  }
}

/**
 * Makes a recorded value safe and stable to commit: stub records decoded first (their base64 of
 * plain text would otherwise be removed as a piece of a pairing code), then strict redaction, then
 * placeholders.
 *
 * @param value - A parsed envelope, or any JSON-like value.
 * @returns A new value; the input is not changed.
 * @example
 * scrubEnvelope({ id: "6f1c…", result: { handle: "term_6f1c…" } });
 * // { id: "<uuid-1>", result: { handle: "term_<uuid-1>" } }
 */
export function scrubEnvelope(value: unknown): unknown {
  return scrubValue(redactValue(decodeStubRecordsIn(value)), new PlaceholderTable());
}

/** Decodes the stub records in every string of a value, at any depth. */
function decodeStubRecordsIn(value: unknown): unknown {
  if (typeof value === "string") {
    return value.split(LINE_BREAK).map(decodeStubRecord).join(LINE_BREAK);
  }
  if (Array.isArray(value)) {
    return value.map(decodeStubRecordsIn);
  }
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, decodeStubRecordsIn(item)]),
    );
  }
  return value;
}

/** Walks the value, scrubbing strings and epoch-millisecond numbers. */
function scrubValue(value: unknown, table: PlaceholderTable): unknown {
  if (typeof value === "string") {
    return scrubString(value, table);
  }
  if (typeof value === "number") {
    return isEpochMilliseconds(value) ? EPOCH_MS_PLACEHOLDER : value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => scrubValue(item, table));
  }
  if (value !== null && typeof value === "object") {
    const entries = Object.entries(value).map(([key, item]) => [key, scrubValue(item, table)]);
    return Object.fromEntries(entries);
  }
  return value;
}

/**
 * Scrubs one string whose stub records are already decoded: replaces times and numbered values.
 * A record can be a whole string (a `terminal read` line) or one line of a longer one (a
 * `worktree ps` preview).
 *
 * @param text - Any string from an envelope.
 * @param table - The fixture's placeholder numbering.
 * @returns The scrubbed string.
 */
function scrubString(text: string, table: PlaceholderTable): string {
  const withoutTimes = text.replace(ISO_TIME_PATTERN, ISO_TIME_PLACEHOLDER);
  return NUMBERED_PATTERNS.reduce(
    (current, { kind, pattern }) =>
      current.replace(pattern, (match) => table.placeholderFor(kind, match)),
    withoutTimes,
  );
}

/**
 * Rewrites a terminal stub record line with its payload decoded and quoted, so the ids it holds
 * can be replaced. Any other string comes back unchanged.
 *
 * @param text - One terminal line.
 * @returns For example `[stub-agent] prompt (decoded) "hello"`.
 */
export function decodeStubRecord(text: string): string {
  const match = STUB_RECORD_PATTERN.exec(text.trim());
  if (match === null) {
    return text;
  }
  const payload = decodeStubPayload(match[2] ?? "");
  return `${STUB_RECORD_PREFIX} ${match[1]} (decoded) ${JSON.stringify(payload)}`;
}

/** True for a whole number in the epoch-milliseconds range. */
function isEpochMilliseconds(value: number): boolean {
  return Number.isInteger(value) && value >= EPOCH_MS_MIN && value <= EPOCH_MS_MAX;
}
