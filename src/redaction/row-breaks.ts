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
 * the row's redaction removed (its own patterns, and the rules for narrow rows and cut secrets),
 * so a removal made here never spreads further, and the work is linear in the size of the rows.
 */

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
 * Removes every registered secret that one or more row breaks cut: each part is replaced in its
 * own row, and a row wholly inside the secret becomes the marker. A secret that sits whole in one
 * row is left for that row's own redaction. The rows are joined once and each secret is searched
 * for once, so the work is linear in the size of the rows for each secret.
 *
 * @param rows - Rows of text, in order.
 * @param secrets - The registered secrets.
 * @returns A copy of the rows with each cut secret's parts replaced by {@link REDACTED}.
 */
export function removeSecretsAcrossRowBreaks(
  rows: readonly string[],
  secrets: readonly string[],
): string[] {
  if (rows.length < 2 || secrets.length === 0) {
    return [...rows];
  }
  const joined = joinRows(rows);
  for (const secret of secrets) {
    markCutMatches(joined, secret);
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

/** Marks every match of a secret that starts and ends in different rows. */
function markCutMatches(joined: JoinedRows, secret: string): void {
  let found = joined.text.indexOf(secret);
  while (found >= 0) {
    const end = found + secret.length;
    if (rowAt(joined.starts, found) !== rowAt(joined.starts, end - 1)) {
      joined.covered.fill(1, found, end);
    }
    found = joined.text.indexOf(secret, end);
  }
}

/** The index of the row that holds a position of the joined text (binary search). */
function rowAt(starts: readonly number[], position: number): number {
  let low = 0;
  let high = starts.length - 1;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (starts[middle] <= position) {
      low = middle;
    } else {
      high = middle - 1;
    }
  }
  return low;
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
