import { MIN_PIECE_LENGTH } from "./encoded-pieces.js";
import { startAfterEscapeSequence } from "./escape-sequences.js";
import {
  endOfPadding,
  endOfSegment,
  findLongRun,
  isRunCode,
  type RunSpan,
} from "./run-characters.js";

/**
 * Finds the base64 runs in one row that the redactor must judge, and replaces each with what a
 * judge returns. It reads a row as three kinds of token, tried in this order at each position:
 *
 * 1. A percent escape (`%3D`), kept as it is, so the hex digits of `pair%3Fcode%3D<code>` do not
 *    join the code's run.
 * 2. Base64 or base64url text of a JSON object: `eyJ` (the encoding of `{"`) and at least
 *    {@link MIN_ENCODED_JSON_BODY_LENGTH} more run characters, then any `=` padding and any
 *    `.`-separated segments. That is a bare Orca pairing code, a JWT, or one of Orca's page
 *    cursors. It may follow any character but a letter or digit, or follow a percent escape, so a
 *    code straight after `=`, `/` or `-` is caught.
 * 3. Any other run of base64 or base64url characters. A `+`, `/`, `_` or `-` just before `eyJ`
 *    ends the run there, so the second kind gets that text.
 *
 * A run that starts inside a terminal escape sequence, such as the `32m` of the colour code
 * `ESC[32m`, starts its tokens after the sequence's final byte, and base64 JSON may start straight
 * after it (`escape-sequences.ts`). The sequence's bytes join no token.
 *
 * Only a token of the second kind, or of the third kind with at least {@link MIN_PIECE_LENGTH}
 * characters, goes to the judge: a shorter run is never a piece of a pairing code, and is kept.
 * So a row with no run that long costs one sparse read (`findLongRun`) and no call, match object
 * or string.
 *
 * No pattern here repeats a group over a run, so no run is too long to read (see
 * `run-characters.ts`). A judge may call the redactor again, so every shared pattern sets its
 * start before each search.
 */

/** Replaces one token: the run's text, and whether it is base64 JSON (the second kind). */
export type RunJudge = (run: string, isEncodedJson: boolean) => string;

/** How base64 of a JSON object starts: the encoding of `{"`. */
export const ENCODED_JSON_START = "eyJ";

/**
 * The fewest run characters after `eyJ` that base64 JSON takes, as the pattern before this code
 * counted them: 19 characters in all, about 14 bytes, room for `{"`, a short key and a value.
 */
const MIN_ENCODED_JSON_BODY_LENGTH = 16;

/** The fewest run characters base64 JSON takes, `eyJ` included. */
const MIN_ENCODED_JSON_LENGTH = ENCODED_JSON_START.length + MIN_ENCODED_JSON_BODY_LENGTH;

/** A `+`, `/`, `_` or `-` just before `eyJ`, where a run of the third kind ends. */
const SEPARATOR_BEFORE_JSON = /[+/_-]eyJ/g;

/** A letter or a digit, the characters base64 JSON may not follow. */
const LETTER_OR_DIGIT = /[A-Za-z0-9]/;

/** A percent escape, `%` and two hex digits. */
const PERCENT_ESCAPE = /^%[0-9A-Fa-f]{2}$/;

/** The length of a percent escape. */
const PERCENT_ESCAPE_LENGTH = 3;

/** The two hex digits of a percent escape, which a run may start with. */
const PERCENT_ESCAPE_DIGITS = PERCENT_ESCAPE_LENGTH - 1;

/** What starts each `.`-separated segment of a JWT. */
const SEGMENT_START = ".";

/** Base64 padding, which a JWT segment may also hold. */
const PADDING = "=";

/** One replaced token. */
interface Edit {
  readonly start: number;
  readonly end: number;
  readonly text: string;
}

/**
 * Replaces each base64 run the redactor judges with what `judge` returns for it.
 *
 * @param row - One row of text.
 * @param judge - Decides each judged run.
 * @returns The row with every judged run replaced; the same string when nothing changed.
 * @example
 * replaceBase64Runs("see eyJ2IjoyLCJlbmRwb2lu ok", () => "[redacted]"); // "see [redacted] ok"
 */
export function replaceBase64Runs(row: string, judge: RunJudge): string {
  const first = findLongRun(row, 0);
  if (first === undefined) {
    return row;
  }
  return new RunScanner(row, judge).replaceFrom(first);
}

/** Reads the tokens of one row's long runs, from left to right, judging each that needs it. */
class RunScanner {
  private readonly edits: Edit[] = [];
  /** Where the last escape sequence a run started inside ends; base64 JSON may start there. */
  private sequenceEnd = -1;
  /** The first separator before `eyJ` at or after {@link separatorSearchStart}. */
  private nextSeparator = -1;
  private separatorSearchStart = Number.POSITIVE_INFINITY;

  constructor(
    private readonly row: string,
    private readonly judge: RunJudge,
  ) {}

  /** Judges every token from the run `first` on, and returns the row with the replacements. */
  replaceFrom(first: RunSpan): string {
    let run: RunSpan | undefined = first;
    while (run !== undefined) {
      run = findLongRun(this.row, this.scanRun(run));
    }
    return this.applyEdits();
  }

  /**
   * Reads the tokens of one long run and returns where its last token ends: the run's end, or
   * past it when base64 JSON takes padding or JWT segments after the run.
   */
  private scanRun(run: RunSpan): number {
    let index = this.tokensStart(run.start);
    if (this.leavesTooFewAfterSequence(run, index)) {
      index = run.start;
    }
    while (index < run.end) {
      index = this.scanToken(index, run.end);
    }
    return index;
  }

  /**
   * Where the tokens of a run that starts at `start` begin: after the hex digits of a percent
   * escape before it, after an escape sequence it starts inside, or at `start`.
   */
  private tokensStart(start: number): number {
    if (this.followsPercentEscape(start)) {
      return start + PERCENT_ESCAPE_DIGITS;
    }
    const afterSequence = startAfterEscapeSequence(this.row, start);
    if (afterSequence === start) {
      return start;
    }
    // `ESC` or `ESC[` straight before `eyJ` reads as a sequence whose final byte is the `e`.
    // That `e` is read as base64 JSON's first character instead: removing too much is safe.
    const finalByte = afterSequence - 1;
    this.sequenceEnd = this.row.startsWith(ENCODED_JSON_START, finalByte)
      ? finalByte
      : afterSequence;
    return this.sequenceEnd;
  }

  /**
   * Whether a run that starts inside an escape sequence leaves too few characters after the
   * sequence to be judged, while its first token from its own start has enough. Then the run is
   * read from its own start: a piece whose first characters read as a sequence's last bytes
   * (`ESC[` and then `12m…`) would otherwise show whole, those bytes as the sequence and the rest
   * too short to judge.
   */
  private leavesTooFewAfterSequence(run: RunSpan, tokensStart: number): boolean {
    if (tokensStart === run.start) {
      return false;
    }
    const ownEnd = Math.min(this.separatorAt(run.start + 1), run.end);
    const afterEnd = Math.min(this.separatorAt(tokensStart + 1), run.end);
    return afterEnd - tokensStart < MIN_PIECE_LENGTH && ownEnd - run.start >= MIN_PIECE_LENGTH;
  }

  /** Whether the run's first two characters are the hex digits of a percent escape before it. */
  private followsPercentEscape(start: number): boolean {
    const escapeBefore = this.row.slice(start - 1, start + PERCENT_ESCAPE_DIGITS);
    return start > 0 && PERCENT_ESCAPE.test(escapeBefore);
  }

  /** Reads the token at `index`, inside a run that ends at `end`, and returns where it ends. */
  private scanToken(index: number, end: number): number {
    if (this.separatorAt(index) === index) {
      return index + 1;
    }
    if (this.startsEncodedJson(index, end)) {
      const tokenEnd = this.encodedJsonEnd(end);
      this.judgeToken(index, tokenEnd, true);
      return tokenEnd;
    }
    const tokenEnd = Math.min(this.separatorAt(index + 1), end);
    if (tokenEnd - index >= MIN_PIECE_LENGTH) {
      this.judgeToken(index, tokenEnd, false);
    }
    return tokenEnd;
  }

  /**
   * The first separator before `eyJ` at or after `from` (the row's length when there is none).
   * Searches again only when `from` has passed the last answer, so the row is searched once.
   */
  private separatorAt(from: number): number {
    if (from < this.separatorSearchStart || from > this.nextSeparator) {
      SEPARATOR_BEFORE_JSON.lastIndex = from;
      const match = SEPARATOR_BEFORE_JSON.exec(this.row);
      this.nextSeparator = match === null ? this.row.length : match.index;
      this.separatorSearchStart = from;
    }
    return this.nextSeparator;
  }

  /**
   * Whether base64 JSON starts at `index`: `eyJ` and enough run characters after it, after
   * anything but a letter or digit, after a percent escape, or straight after an escape sequence.
   */
  private startsEncodedJson(index: number, end: number): boolean {
    if (!this.row.startsWith(ENCODED_JSON_START, index)) {
      return false;
    }
    if (end - index < MIN_ENCODED_JSON_LENGTH) {
      return false;
    }
    const before = this.row.charAt(index - 1);
    const escapeBefore = this.row.slice(Math.max(0, index - PERCENT_ESCAPE_LENGTH), index);
    return (
      !LETTER_OR_DIGIT.test(before) ||
      PERCENT_ESCAPE.test(escapeBefore) ||
      index === this.sequenceEnd
    );
  }

  /**
   * Where base64 JSON ends when it starts in a run that ends at `end`: after the whole run, its
   * `=` padding, and each `.`-separated segment after it.
   */
  private encodedJsonEnd(end: number): number {
    let tokenEnd = endOfPadding(this.row, end);
    while (this.startsSegment(tokenEnd)) {
      tokenEnd = endOfSegment(this.row, tokenEnd + SEGMENT_START.length);
    }
    return tokenEnd;
  }

  /** Whether a JWT segment starts at `index`: a `.` and then a run character or `=`. */
  private startsSegment(index: number): boolean {
    const next = this.row.charAt(index + SEGMENT_START.length);
    return (
      this.row.startsWith(SEGMENT_START, index) &&
      (next === PADDING || isRunCode(next.charCodeAt(0)))
    );
  }

  /** Judges one token and keeps the replacement when it differs. */
  private judgeToken(start: number, end: number, isEncodedJson: boolean): void {
    const run = this.row.slice(start, end);
    const text = this.judge(run, isEncodedJson);
    if (text !== run) {
      this.edits.push({ start, end, text });
    }
  }

  /** The row with every replacement made. */
  private applyEdits(): string {
    if (this.edits.length === 0) {
      return this.row;
    }
    let result = "";
    let copied = 0;
    for (const edit of this.edits) {
      result += this.row.slice(copied, edit.start) + edit.text;
      copied = edit.end;
    }
    return result + this.row.slice(copied);
  }
}
