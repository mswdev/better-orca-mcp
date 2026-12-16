import { REDACTED } from "./marker.js";

/**
 * Carries a removal across a row break. A screen read returns one string per rendered row, and a
 * secret that wraps leaves part of itself in each row: per row, the part with the `orca://` prefix
 * is removed and a long enough piece after it is too (`encoded-pieces.ts`), but the last piece of a
 * wrapped link can be a few characters, and a registered secret cut by row breaks matches in no row.
 *
 * Where a row break makes the end of a secret uncertain, these rules remove too much rather than
 * too little: a row that ends inside a removed secret takes the first word of the next row with
 * it, whatever that word is, and a row that starts inside a removed piece takes the last word of
 * the row before. A row that starts with an `orca://` link (raw or percent-encoded) does not reach
 * back: the start of a link is certain. Each rule looks at one break at a time and only at what
 * the redaction removed (the registered secrets, the row's own patterns and the rule for narrow
 * rows), so a removal made here never spreads further, and the work is linear in the size of the
 * rows.
 */

/**
 * Every character that ends a row, one list for this whole server: Unicode's mandatory line
 * breaks (UAX #14 classes BK, CR, LF and NL), line feed, carriage return, vertical tab, form feed,
 * next line, line separator and paragraph separator. A carriage return just before a line feed is
 * one break with it (see {@link ROW_BREAK_SOURCE}). The redactor's patterns are built from this
 * list, and the answer count (`backend/_shared/json-text-count.ts`) counts each of these
 * characters inside a JSON string, so an answer cannot hold rows the count does not see.
 *
 * Line feed ends a row everywhere. A screen read's rows come from the terminal, where vertical tab,
 * form feed and next line already start a new row, but a transcript or a tool's raw output can
 * hold any of them, and a viewer shows each as a line end. Orca's stream read keeps a lone carriage
 * return (`normalizeTerminalChunk` in
 * `src/main/runtime/terminal/output/terminal-ansi-normalization.ts` at the pinned commit), and the
 * line and paragraph separators pass every source unchanged.
 */
export const ROW_BREAK_CHARACTERS: readonly string[] = [
  "\n",
  "\r",
  "\v",
  "\f",
  "\u0085",
  "\u2028",
  "\u2029",
];

/** The line feed, which ends a row everywhere. */
export const LINE_FEED = "\n";

/** The carriage return, which is one break with a line feed just after it. */
export const CARRIAGE_RETURN = "\r";

/** The width of a code unit's hex digits in a `\u` escape. */
const ESCAPE_HEX_DIGITS = 4;
/** Hex digits are base 16. */
const HEX_RADIX = 16;

/** A character as a pattern's `\u` escape, which reads the same inside a class and outside one. */
function asPatternEscape(character: string): string {
  return `\\u${character.charCodeAt(0).toString(HEX_RADIX).padStart(ESCAPE_HEX_DIGITS, "0")}`;
}

/**
 * The row breaks other than a line feed, as the inside of a pattern's character class (see
 * {@link ROW_BREAK_CHARACTERS}). A pattern that must tell them from a line feed builds its class
 * from this, so the list stays in one place.
 */
export const BREAKS_BESIDE_LINE_FEED = ROW_BREAK_CHARACTERS.filter(
  (character) => character !== LINE_FEED,
)
  .map(asPatternEscape)
  .join("");

/** Every row break, as a pattern's source: each of the list's characters, and `\r\n` as one. */
const ROW_BREAK_SOURCE = `${asPatternEscape(CARRIAGE_RETURN)}${asPatternEscape(LINE_FEED)}|[${ROW_BREAK_CHARACTERS.map(asPatternEscape).join("")}]`;

/** One row break, captured: splitting a text at it gives its rows and the breaks between them. */
const CAPTURED_ROW_BREAK = new RegExp(`(${ROW_BREAK_SOURCE})`);

/** Every row break, for counting them. */
const ROW_BREAKS = new RegExp(ROW_BREAK_SOURCE, "g");

/** A text cut into rows, with the break that ended each row but the last. */
export interface RowsOfText {
  readonly rows: readonly string[];
  readonly breaks: readonly string[];
}

/**
 * Cuts a text into rows at every row break (see the module's breaks above): the one place the
 * redactor decides where a row ends, beside {@link countRows}, which the call budget counts with.
 *
 * @param text - Any text.
 * @returns Its rows, and the breaks between them, one fewer.
 * @example splitRows("a\r\nb\u2028c") // { rows: ["a", "b", "c"], breaks: ["\r\n", "\u2028"] }
 */
export function splitRows(text: string): RowsOfText {
  const parts = text.split(CAPTURED_ROW_BREAK);
  return {
    rows: parts.filter((_part, index) => index % 2 === 0),
    breaks: parts.filter((_part, index) => index % 2 === 1),
  };
}

/**
 * Joins rows with the breaks that were between them: the inverse of {@link splitRows}.
 *
 * @param rows - Rows, in order.
 * @param breaks - The break after each row but the last.
 * @returns The text.
 */
export function rejoinRows(rows: readonly string[], breaks: readonly string[]): string {
  return rows.map((row, index) => row + (breaks[index] ?? "")).join("");
}

/**
 * How many rows a text has, as {@link splitRows} cuts it, counted up to a limit: one, and one more
 * for each row break.
 *
 * @param text - Any text.
 * @param limit - The count to stop at.
 * @returns The rows, at most `limit`.
 */
export function countRows(text: string, limit: number): number {
  let rows = 1;
  ROW_BREAKS.lastIndex = 0;
  while (rows < limit && ROW_BREAKS.test(text)) {
    rows += 1;
  }
  return rows;
}

/**
 * A character that ends a link or a token: whitespace, a quote, `<`, `>`, a backtick or a
 * backslash, where the redactor's `orca://` pattern ends a link. Every other character can continue
 * a secret into the next row.
 */
const SECRET_END = /[\s"'<>`\\]/;

/** The run of secret characters a row starts with, after any whitespace. Anchored: linear-time. */
const LEADING_RUN = /^(\s*)([^\s"'<>`\\]+)/;

/** A row that starts, after any whitespace, with an `orca://` link, raw or percent-encoded. */
const LINK_START = /^\s*orca(?::\/\/|%3A%2F%2F)/i;

/** Rows joined end to end, with where each row starts and which characters a cut secret covers. */
interface JoinedRows {
  readonly text: string;
  readonly starts: readonly number[];
  readonly covered: Uint8Array;
}

/**
 * Removes every match of the registered secrets from rows read as one text: a secret whole in one
 * row and one that row breaks cut alike, each part replaced in its own row, and a row wholly inside
 * a secret becoming the marker. Every match of every secret is marked before anything is replaced,
 * so secrets that overlap in the text go as one stretch and none leaves a part of another behind.
 * A match that overlaps a {@link REDACTED} marker already in the rows is not removed, so a second
 * pass leaves the text as it is. The rows are joined once and each secret is searched for once, so
 * the work is linear in the size of the rows for each secret.
 *
 * @param rows - Rows of text, in order.
 * @param secrets - The registered secrets.
 * @returns A copy of the rows with each secret's parts replaced by {@link REDACTED}.
 */
export function removeSecretsFromRows(
  rows: readonly string[],
  secrets: readonly string[],
): string[] {
  if (secrets.length === 0) {
    return [...rows];
  }
  const joined = joinRows(rows);
  const markers = markerStarts(joined.text);
  for (const secret of secrets) {
    markMatches(joined, secret, markers);
  }
  return rows.map((row, index) => replaceCovered(row, joined, index));
}

/** Joins the rows with nothing between them, noting where each row starts. */
function joinRows(rows: readonly string[]): JoinedRows {
  const starts: number[] = [];
  let length = 0;
  for (const row of rows) {
    starts.push(length);
    length += row.length;
  }
  return { text: rows.join(""), starts, covered: new Uint8Array(length) };
}

/** Where each {@link REDACTED} marker in a text starts, in order; markers never overlap. */
function markerStarts(text: string): number[] {
  const starts: number[] = [];
  let found = text.indexOf(REDACTED);
  while (found >= 0) {
    starts.push(found);
    found = text.indexOf(REDACTED, found + REDACTED.length);
  }
  return starts;
}

/** Marks every match of a secret in the joined rows that overlaps no marker. */
function markMatches(joined: JoinedRows, secret: string, markers: readonly number[]): void {
  let found = joined.text.indexOf(secret);
  while (found >= 0) {
    const end = found + secret.length;
    if (overlapsMarker(markers, found, end)) {
      found = joined.text.indexOf(secret, found + 1);
      continue;
    }
    joined.covered.fill(1, found, end);
    found = joined.text.indexOf(secret, end);
  }
}

/** Whether the stretch from `start` to `end` overlaps a marker (binary search over their starts). */
function overlapsMarker(markers: readonly number[], start: number, end: number): boolean {
  let low = 0;
  let high = markers.length;
  // The first marker that starts at or after `end`; only the one before it can overlap.
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (markers[middle] < end) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }
  return low > 0 && markers[low - 1] + REDACTED.length > start;
}

/** One row with each stretch a cut secret covers replaced by the marker. */
function replaceCovered(row: string, joined: JoinedRows, index: number): string {
  const start = joined.starts[index];
  const covered = joined.covered.subarray(start, start + row.length);
  if (covered.indexOf(1) < 0) {
    return row;
  }
  let result = "";
  for (let at = 0; at < row.length; at += 1) {
    const isCoveredStart = covered[at] === 1 && (at === 0 || covered[at - 1] === 0);
    if (covered[at] === 0) {
      result += row.charAt(at);
    } else if (isCoveredStart) {
      result += REDACTED;
    }
  }
  return result;
}

/**
 * Carries each row's removals across its row breaks: when a row's redaction removed text up to
 * its end, the run of secret characters the next row starts with is removed too, and when a row's
 * redaction removed text from its start (not an `orca://` link), the run the row before ends with
 * is removed. Whitespace at the break is kept.
 *
 * @param inputs - The rows before any rule removed anything from them.
 * @param outputs - The same rows after it, one for one.
 * @returns A copy of `outputs` with the removals carried across row breaks.
 */
export function extendRemovalsAcrossRowBreaks(
  inputs: readonly string[],
  outputs: readonly string[],
): string[] {
  const extended = [...outputs];
  for (let index = 0; index + 1 < inputs.length; index += 1) {
    if (endsInsideRemoval(inputs[index], outputs[index])) {
      extended[index + 1] = removeLeadingRun(extended[index + 1]);
    }
    if (startsInsidePiece(inputs[index + 1], outputs[index + 1])) {
      extended[index] = removeTrailingRun(extended[index]);
    }
  }
  return extended;
}

/** Whether a row's own redaction removed text up to its end (trailing whitespace aside). */
function endsInsideRemoval(input: string, output: string): boolean {
  return output.trimEnd().endsWith(REDACTED) && !input.trimEnd().endsWith(REDACTED);
}

/**
 * Whether a row's own redaction removed text from its start (leading whitespace aside), and that
 * text was not an `orca://` link, whose start is certain.
 */
function startsInsidePiece(input: string, output: string): boolean {
  return (
    output.trimStart().startsWith(REDACTED) &&
    !input.trimStart().startsWith(REDACTED) &&
    !LINK_START.test(input)
  );
}

/** Replaces the run a row starts with, unless that run already starts with the marker. */
function removeLeadingRun(row: string): string {
  const match = LEADING_RUN.exec(row);
  if (match === null || match[2].startsWith(REDACTED)) {
    return row;
  }
  return `${match[1]}${REDACTED}${row.slice(match[0].length)}`;
}

/** Replaces the run a row ends with, unless that run already ends with the marker. */
function removeTrailingRun(row: string): string {
  const end = row.trimEnd().length;
  let start = end;
  while (start > 0 && !SECRET_END.test(row.charAt(start - 1))) {
    start -= 1;
  }
  if (start === end || row.slice(start, end).endsWith(REDACTED)) {
    return row;
  }
  return `${row.slice(0, start)}${REDACTED}${row.slice(end)}`;
}
