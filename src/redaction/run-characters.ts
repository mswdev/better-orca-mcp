import { MIN_PIECE_LENGTH } from "./encoded-pieces.js";

/**
 * Finds runs of base64 and base64url characters (`A-Z`, `a-z`, `0-9`, `+`, `/`, `_`, `-`).
 *
 * A run of {@link MIN_PIECE_LENGTH} characters or more is found by reading every twelfth character
 * code, so a text of short words costs about one read per word and no match. The rest of a long
 * run, and the padding and segments after base64 JSON, are matched by a plain `*` over one
 * character class, which the regular-expression engine reads faster than a loop.
 *
 * Only that form repeats over a run. Measured on Node 24 and 26, a plain `*` over a class matches
 * a run of 32 Mi characters, while `[A-Za-z0-9+/_-]{12,}` and the repeated group the redactor used
 * before (`(?:[A-Za-z0-9]|[+/_-](?!eyJ))+`) throw `RangeError` on a run of 8 Mi characters. The
 * redactor's bounds test reads runs of 16 Mi and 32 Mi characters.
 */

/** Character codes at or above this are never run characters. */
const ASCII_LIMIT = 128;

/** The characters of a run. */
const RUN_CHARACTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/_-";

/** For each code below {@link ASCII_LIMIT}, whether it is a run character. */
const IS_RUN_CODE: readonly boolean[] = Array.from({ length: ASCII_LIMIT }, (_unused, code) =>
  RUN_CHARACTERS.includes(String.fromCharCode(code)),
);

/** The rest of a run, from where it is known to go on. */
const RUN_REST = /[A-Za-z0-9+/_-]*/y;

/** Base64 padding. */
const PADDING = /=*/y;

/** The characters of a JWT segment after its `.`: run characters and `=`. */
const SEGMENT_REST = /[A-Za-z0-9+/=_-]*/y;

/** Where a run starts and ends in a text: `text.slice(start, end)` is the run. */
export interface RunSpan {
  readonly start: number;
  readonly end: number;
}

/**
 * Whether one character code is a base64 or base64url character.
 *
 * @param code - A UTF-16 code unit, as `charCodeAt` returns it; `NaN` past a text's end.
 * @returns True for `A-Z`, `a-z`, `0-9`, `+`, `/`, `_` and `-`.
 */
export function isRunCode(code: number): boolean {
  return code < ASCII_LIMIT && IS_RUN_CODE[code];
}

/**
 * The first run of at least {@link MIN_PIECE_LENGTH} run characters at or after `from`, the first
 * of which may be `from` itself even when a run character comes before it.
 *
 * Every run that long holds one of the characters it reads (every {@link MIN_PIECE_LENGTH}th),
 * so it measures a run only where one of them is a run character.
 *
 * @param text - The text to search.
 * @param from - Where the search starts.
 * @returns The leftmost such run, whole, or `undefined` when there is none.
 * @example
 * findLongRun("a short word, then QUJDREVGR0hJSktM.", 0); // { start: 19, end: 35 }
 */
export function findLongRun(text: string, from: number): RunSpan | undefined {
  for (let probe = from + MIN_PIECE_LENGTH - 1; probe < text.length; probe += MIN_PIECE_LENGTH) {
    if (!isRunCode(text.charCodeAt(probe))) {
      continue;
    }
    const start = startOfRun(text, probe, from);
    if (isRunUpTo(text, probe, start + MIN_PIECE_LENGTH)) {
      return { start, end: endOfRun(text, start + MIN_PIECE_LENGTH) };
    }
  }
  return undefined;
}

/**
 * Where the run that goes on at `from` ends.
 *
 * @param text - The text to read.
 * @param from - A position inside a run, or just past its end.
 * @returns The first position at or after `from` that is not a run character.
 */
export function endOfRun(text: string, from: number): number {
  return endOfMatch(RUN_REST, text, from);
}

/**
 * Where the `=` padding that starts at `from` ends.
 *
 * @param text - The text to read.
 * @param from - Where padding may start.
 * @returns The first position at or after `from` that is not `=`.
 */
export function endOfPadding(text: string, from: number): number {
  return endOfMatch(PADDING, text, from);
}

/**
 * Where a JWT segment whose characters start at `from` ends.
 *
 * @param text - The text to read.
 * @param from - Just after the segment's `.`.
 * @returns The first position at or after `from` that is neither a run character nor `=`.
 */
export function endOfSegment(text: string, from: number): number {
  return endOfMatch(SEGMENT_REST, text, from);
}

/** Where a sticky `*` pattern's match at `from` ends; `from` itself when it is past the text. */
function endOfMatch(pattern: RegExp, text: string, from: number): number {
  if (from > text.length) {
    return from;
  }
  pattern.lastIndex = from;
  pattern.test(text);
  return pattern.lastIndex;
}

/** Where the run that holds `index` starts, looking back no further than `floor`. */
function startOfRun(text: string, index: number, floor: number): number {
  let start = index;
  while (start > floor && isRunCode(text.charCodeAt(start - 1))) {
    start -= 1;
  }
  return start;
}

/** Whether every character from `from` up to `end` (at most a piece's length) is a run character. */
function isRunUpTo(text: string, from: number, end: number): boolean {
  for (let index = from; index < end; index += 1) {
    if (!isRunCode(text.charCodeAt(index))) {
      return false;
    }
  }
  return true;
}
