import { findPieceCharacters, MIN_PIECE_LENGTH } from "./encoded-pieces.js";
import { REDACTED } from "./marker.js";

/**
 * Removes a pairing code wrapped in a terminal narrower than the shortest piece the redactor
 * judges (`MIN_PIECE_LENGTH`). At such a width no row holds enough of the code to judge on its
 * own, so a run of base64 characters is read across rows instead: a chain of rows that are each
 * wholly one short run and look wrapped (every row but the last as long as the first), with the
 * run the row before ends with and the run the row after starts with. Short lines of different
 * lengths, such as a list of names one per line, are not wrapped text and do not chain. Any piece of a pairing code inside that run (`findPieceCharacters`) removes every part of
 * the chain it touches: the run at the end of the row before, a whole row, or the run at the start
 * of the row after. Text glued to the code, such as the first word of the line after it, cannot
 * hide the code, and is removed with it when the code reaches it.
 *
 * Each row is looked at once and each chain is decoded once per alignment, so the work is linear
 * in the size of the rows. A row of 12 or more characters ends a chain: it is judged on its own.
 */

/** Characters of a base64 or base64url run, as the redactor's run pattern reads them. */
const RUN_CHARACTER = "[A-Za-z0-9+/_-]";
/** A row that is wholly one run, too short to be judged on its own. */
const NARROW_RUN_ROW = new RegExp(`^${RUN_CHARACTER}{1,${MIN_PIECE_LENGTH - 1}}$`);
/** One character of a run. */
const IS_RUN_CHARACTER = new RegExp(`^${RUN_CHARACTER}$`);
/** The run a row starts with. */
const LEADING_RUN = new RegExp(`^${RUN_CHARACTER}+`);

/** A chain of narrow rows: the first row in it and the row after the last. */
interface Chain {
  readonly first: number;
  readonly end: number;
}

/** Which part of a row a chain's run holds. */
type Part = "trailing" | "whole" | "leading";

/** One part of a chain's run, in the row that holds it. */
interface Segment {
  readonly row: number;
  readonly part: Part;
  readonly text: string;
}

/** Replaces one part of a row with the marker. */
const PART_REMOVERS: Readonly<Record<Part, (row: string) => string>> = {
  trailing: (row) => {
    const start = trailingRunStart(row);
    return start === row.length ? row : `${row.slice(0, start)}${REDACTED}`;
  },
  whole: () => REDACTED,
  leading: (row) => row.replace(LEADING_RUN, REDACTED),
};

/**
 * Removes every piece of a pairing code that a narrow terminal wrapped over rows too short to
 * judge one at a time.
 *
 * @param rows - Rows of text, in order.
 * @returns A copy of the rows with each part that holds such a piece replaced by {@link REDACTED}.
 * @example
 * // A code wrapped at 8 columns, after "code=" on the row before.
 * removePiecesAcrossNarrowRows(["code=eyJ2", "IjoyLCJl", "bmRwb2lu"]);
 * // ["code=[redacted]", "[redacted]", "[redacted]"]
 */
export function removePiecesAcrossNarrowRows(rows: readonly string[]): string[] {
  const result = [...rows];
  let index = 0;
  while (index < rows.length) {
    if (!NARROW_RUN_ROW.test(rows[index])) {
      index += 1;
      continue;
    }
    const chain = { first: index, end: endOfChain(rows, index) };
    removeChainPieces(rows, result, chain);
    index = chain.end;
  }
  return result;
}

/**
 * The index of the first row after a chain that starts at `first`. A wrapped line fills every row
 * but its last, so the chain goes on only past a row as long as its first, into a narrow row no
 * longer than that.
 */
function endOfChain(rows: readonly string[], first: number): number {
  const width = rows[first].length;
  let end = first + 1;
  while (end < rows.length && rows[end - 1].length === width && continuesChain(rows[end], width)) {
    end += 1;
  }
  return end;
}

/** Whether a row can continue a wrapped chain of the given width. */
function continuesChain(row: string, width: number): boolean {
  return row.length <= width && NARROW_RUN_ROW.test(row);
}

/** Judges one chain in the original rows and removes, in the result, each part a piece touches. */
function removeChainPieces(rows: readonly string[], result: string[], chain: Chain): void {
  const segments = chainSegments(rows, chain);
  const run = segments.map((segment) => segment.text).join("");
  if (run.length < MIN_PIECE_LENGTH) {
    return;
  }
  const marked = findPieceCharacters(run);
  let start = 0;
  for (const segment of segments) {
    const end = start + segment.text.length;
    if (marked.subarray(start, end).includes(1)) {
      result[segment.row] = PART_REMOVERS[segment.part](result[segment.row]);
    }
    start = end;
  }
}

/**
 * A chain's run in parts: the row before's last run, each row, and the row after's first run. The
 * row before counts only when it could have wrapped into the chain: it is no narrow row itself
 * (that would be another line) and is at least as long as the chain's first row. The row after
 * counts only when the chain's last row is full, so the line could go on into it.
 */
function chainSegments(rows: readonly string[], chain: Chain): Segment[] {
  const segments: Segment[] = [];
  const before = wrapsIntoChain(rows, chain) ? trailingRun(rows[chain.first - 1]) : "";
  if (before.length > 0) {
    segments.push({ row: chain.first - 1, part: "trailing", text: before });
  }
  for (let row = chain.first; row < chain.end; row += 1) {
    segments.push({ row, part: "whole", text: rows[row] });
  }
  const isLastRowFull = rows[chain.end - 1].length === rows[chain.first].length;
  const after = isLastRowFull && chain.end < rows.length ? LEADING_RUN.exec(rows[chain.end]) : null;
  if (after !== null) {
    segments.push({ row: chain.end, part: "leading", text: after[0] });
  }
  return segments;
}

/** Whether the row before a chain could have wrapped into it. */
function wrapsIntoChain(rows: readonly string[], chain: Chain): boolean {
  if (chain.first === 0) {
    return false;
  }
  const before = rows[chain.first - 1];
  return !NARROW_RUN_ROW.test(before) && before.length >= rows[chain.first].length;
}

/** The run a row ends with, or an empty string. */
function trailingRun(row: string): string {
  return row.slice(trailingRunStart(row));
}

/**
 * Where the run a row ends with starts, found by walking back from the end. A pattern anchored only
 * at the end (`[...]+$`) would try every start in a long run and take quadratic time.
 */
function trailingRunStart(row: string): number {
  let start = row.length;
  while (start > 0 && IS_RUN_CHARACTER.test(row.charAt(start - 1))) {
    start -= 1;
  }
  return start;
}
