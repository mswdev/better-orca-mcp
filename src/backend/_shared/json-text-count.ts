import { CARRIAGE_RETURN, LINE_FEED, ROW_BREAK_CHARACTERS } from "../../redaction/row-breaks.js";

/**
 * Counts what JSON text will cost to read, without parsing it. What an answer costs in memory
 * once parsed depends on how many values it holds, not on its length: 64 MiB of `[{},{},...]`
 * takes about 21 bytes of heap per byte of text, more than a 560 MiB heap holds, while 64 MiB of
 * one string takes one. So an answer is counted before it is parsed, and refused when it holds
 * too many values, too many line breaks or nests too deep.
 *
 * The unit is Orca's own: a structural token is one of `{ } [ ] , :` outside a string, and the
 * depth is how many `{` and `[` are open (`assertJsonTextStructureWithinLimits` in
 * `src/shared/json-stream/json-text-structure-limit.ts`, which Orca's clients run on every paired
 * runtime's answer: `REMOTE_RUNTIME_JSON_STRUCTURE_LIMITS`,
 * `src/shared/remote-runtime/requests/remote-runtime-request-frames.ts:13-16` at the pinned
 * commit). Every value but the first follows a `,`, `:`, `[` or `{`, so the tokens bound the values.
 *
 * A string's length costs nothing here, but its row breaks do: this server's redactor reads text
 * in rows, and holds each row as a string of its own while it reads them, so a 16 MiB string of
 * line feeds takes more heap than a 560 MiB heap has, and each row costs the redactor time. Every
 * row break the redactor splits at (`ROW_BREAK_CHARACTERS` in `redaction/row-breaks.ts`, the one
 * list) is counted inside a string, in each way JSON can write it: a short escape (`\n`, `\r`,
 * `\f`), a `\u` escape in either case of hex, and, for the breaks JSON lets a string hold
 * unescaped (next line, line separator and paragraph separator), the character itself. A carriage
 * return just before a line feed is one break, in any mix of those forms, as the redactor reads it.
 * Breaks are limited together with the tokens, because the strings of an array are rows too.
 *
 * The count reads each character outside strings once, and inside a string only its escapes and
 * the unescaped breaks: it finds the closing quote, the next backslash and the next of each
 * unescaped break with `indexOf`. On 64 MiB of text it takes at most about 0.35 seconds (a run of
 * spaces or digits outside strings), and a few milliseconds for one long string without escapes.
 */

/** How many structural tokens and line breaks, and how deep a nesting, a text may hold. */
export interface JsonTextLimits {
  /** The most structural tokens (`{ } [ ] , :` outside strings). */
  readonly maxTokens: number;
  /** The deepest nesting of objects and arrays; a top-level object or array is depth 1. */
  readonly maxDepth: number;
  /**
   * The most structural tokens and line breaks inside strings, counted together. A line break is
   * any row break the redactor splits at, `\r\n` as one.
   */
  readonly maxTokensWithLineBreaks: number;
}

/** Which limit a text broke. */
export type JsonTextExcess = "tokens" | "depth" | "line breaks";

const QUOTE = 0x22;
const OPEN_BRACE = 0x7b;
const OPEN_BRACKET = 0x5b;
const CLOSE_BRACE = 0x7d;
const CLOSE_BRACKET = 0x5d;
const COMMA = 0x2c;
const COLON = 0x3a;
/**
 * The shortest escape: a backslash and the character it escapes. The rest of a longer escape
 * (`\u000a`) is hex digits, never a quote or a backslash, so the scan may go on from here.
 */
const SHORTEST_ESCAPE_LENGTH = 2;
/** The length of a `\u` escape: the backslash, the `u` and four hex digits. */
const UNICODE_ESCAPE_LENGTH = 6;
/** Where a `\u` escape's hex digits start, after its backslash and its `u`. */
const UNICODE_ESCAPE_DIGITS_OFFSET = 2;
/** How many hex digits a `\u` escape has. */
const ESCAPE_HEX_DIGITS = 4;
/** Hex digits are base 16. */
const HEX_RADIX = 16;
/** The letter of a `\u` escape. */
const UNICODE_ESCAPE_LETTER = "u".charCodeAt(0);
/** The first character JSON lets a string hold unescaped. */
const FIRST_UNESCAPED = 0x20;
/** The number of UTF-16 code units: a `\u` escape writes one of them. */
const CODE_UNITS = 0x10000;
/** The number of ASCII characters, among which every escape's letter and hex digit is. */
const ASCII_CHARACTERS = 0x80;
/** Not a hex digit, in {@link HEX_DIGIT_VALUES}. */
const NOT_A_HEX_DIGIT = -1;

/** What a character is to the count: no break, a break, or one of the two that pair. */
const NO_BREAK = 0;
const OTHER_BREAK = 1;
const CARRIAGE_RETURN_BREAK = 2;
const LINE_FEED_BREAK = 3;

/** Each code unit's kind of break, from {@link ROW_BREAK_CHARACTERS}: a table, read per escape. */
const BREAK_KINDS = breakKinds();

/** The kind of break each short escape writes, by its letter's code: `\n`, `\r` and `\f`. */
const SHORT_ESCAPE_KINDS = shortEscapeKinds();

/** Each ASCII character's value as a hex digit, or {@link NOT_A_HEX_DIGIT}. */
const HEX_DIGIT_VALUES = hexDigitValues();

/** The row breaks a JSON string may hold unescaped: those from {@link FIRST_UNESCAPED} up. */
const UNESCAPED_ROW_BREAKS = ROW_BREAK_CHARACTERS.filter(
  (character) => character.charCodeAt(0) >= FIRST_UNESCAPED,
);

/** The table behind {@link BREAK_KINDS}. */
function breakKinds(): Uint8Array {
  const kinds = new Uint8Array(CODE_UNITS);
  for (const character of ROW_BREAK_CHARACTERS) {
    kinds[character.charCodeAt(0)] = OTHER_BREAK;
  }
  kinds[CARRIAGE_RETURN.charCodeAt(0)] = CARRIAGE_RETURN_BREAK;
  kinds[LINE_FEED.charCodeAt(0)] = LINE_FEED_BREAK;
  return kinds;
}

/** The table behind {@link SHORT_ESCAPE_KINDS}: JSON's short escapes, `\b \f \n \r \t`. */
function shortEscapeKinds(): Uint8Array {
  const kinds = new Uint8Array(ASCII_CHARACTERS);
  const written = [
    ["b", "\b"],
    ["f", "\f"],
    ["n", "\n"],
    ["r", "\r"],
    ["t", "\t"],
  ];
  for (const [letter, character] of written) {
    kinds[letter.charCodeAt(0)] = BREAK_KINDS[character.charCodeAt(0)];
  }
  return kinds;
}

/** The table behind {@link HEX_DIGIT_VALUES}. */
function hexDigitValues(): Int8Array {
  const values = new Int8Array(ASCII_CHARACTERS).fill(NOT_A_HEX_DIGIT);
  for (const digit of "0123456789abcdefABCDEF") {
    values[digit.charCodeAt(0)] = Number.parseInt(digit, HEX_RADIX);
  }
  return values;
}

/**
 * Finds the first limit a JSON text breaks, reading it once. Text that is not JSON is counted the
 * same way; parsing it fails later.
 *
 * @param text - The text, as it will be parsed.
 * @param limits - The most tokens, line breaks and the deepest nesting allowed.
 * @returns The limit broken first, or `undefined` when the text is within all of them.
 * @example
 * findJsonTextExcess("[[1]]", { maxTokens: 10, maxDepth: 1, maxTokensWithLineBreaks: 10 });
 * // "depth"
 */
export function findJsonTextExcess(
  text: string,
  limits: JsonTextLimits,
): JsonTextExcess | undefined {
  return new JsonTextScan(text, limits).run();
}

/** One reading of one text: where it is, and what it has counted so far. */
class JsonTextScan {
  private index = 0;
  private tokens = 0;
  private lineBreaks = 0;
  private depth = 0;
  /** The next backslash found so far: each is found once, however many strings come before it. */
  private backslash = -1;
  /** Where the last carriage return escape ended: a line feed escape that starts there is its pair. */
  private carriageReturnEnd = -1;
  /** Where the next of each unescaped row break is, each found once, as for the backslash. */
  private readonly unescapedBreaks: { readonly character: string; next: number }[];
  /** The first of {@link unescapedBreaks}: a string that ends before it holds none of them. */
  private nextUnescapedBreak: number;

  /**
   * @param text - The text.
   * @param limits - Its limits.
   */
  constructor(
    private readonly text: string,
    private readonly limits: JsonTextLimits,
  ) {
    this.unescapedBreaks = UNESCAPED_ROW_BREAKS.map((character) => ({
      character,
      next: indexOrEnd(text, text.indexOf(character)),
    }));
    this.nextUnescapedBreak = Math.min(
      text.length,
      ...this.unescapedBreaks.map(({ next }) => next),
    );
  }

  /** Reads the text to its end, or to the first limit it breaks. */
  run(): JsonTextExcess | undefined {
    for (; this.index < this.text.length; this.index += 1) {
      const code = this.text.charCodeAt(this.index);
      if (code !== QUOTE && !isStructural(code)) {
        continue;
      }
      const excess = code === QUOTE ? this.skipString() : this.countToken(code);
      if (excess !== undefined) {
        return excess;
      }
    }
    return undefined;
  }

  /** Counts one structural token. */
  private countToken(code: number): JsonTextExcess | undefined {
    this.tokens += 1;
    this.depth += depthChange(code);
    return this.excess();
  }

  /**
   * Moves to the quote that closes the string opened here, or to the text's end, counting the
   * row breaks in it. The string's next quote closes it unless an escape reaches it; only the
   * escapes and the unescaped breaks are visited, so a long string without them costs a few
   * `indexOf` calls.
   */
  private skipString(): JsonTextExcess | undefined {
    const start = this.index + 1;
    let quote = indexOrEnd(this.text, this.text.indexOf('"', start));
    let backslash = this.nextBackslash(start);
    while (backslash < quote) {
      this.countEscape(backslash);
      const afterEscape = backslash + SHORTEST_ESCAPE_LENGTH;
      if (afterEscape > quote) {
        quote = indexOrEnd(this.text, this.text.indexOf('"', afterEscape));
      }
      backslash = this.nextBackslash(afterEscape);
    }
    if (this.nextUnescapedBreak < quote) {
      this.countUnescapedBreaks(start, quote);
    }
    this.index = quote;
    return this.excess();
  }

  /**
   * Counts the escape at `backslash` when it writes a row break. A line feed escape that starts
   * where a carriage return escape ended is the same break as the carriage return.
   */
  private countEscape(backslash: number): void {
    const kind = escapeBreakKind(this.text, backslash);
    if (kind === NO_BREAK) {
      return;
    }
    const isPair = kind === LINE_FEED_BREAK && backslash === this.carriageReturnEnd;
    this.lineBreaks += isPair ? 0 : 1;
    this.carriageReturnEnd =
      kind === CARRIAGE_RETURN_BREAK ? backslash + escapeLength(this.text, backslash) : -1;
  }

  /**
   * Counts the unescaped row breaks from `start` up to `end`, the string's closing quote, and
   * moves past them; one before `start` lay outside any string and is passed over uncounted.
   */
  private countUnescapedBreaks(start: number, end: number): void {
    for (const found of this.unescapedBreaks) {
      if (found.next < start) {
        found.next = indexOrEnd(this.text, this.text.indexOf(found.character, start));
      }
      while (found.next < end) {
        this.lineBreaks += 1;
        found.next = indexOrEnd(this.text, this.text.indexOf(found.character, found.next + 1));
      }
    }
    this.nextUnescapedBreak = Math.min(...this.unescapedBreaks.map(({ next }) => next));
  }

  /** The first backslash at or after `from`, or the text's length when there is none. */
  private nextBackslash(from: number): number {
    if (this.backslash < from) {
      this.backslash = indexOrEnd(this.text, this.text.indexOf("\\", from));
    }
    return this.backslash;
  }

  /** The limit the counts so far break, if any. */
  private excess(): JsonTextExcess | undefined {
    if (this.tokens > this.limits.maxTokens) {
      return "tokens";
    }
    if (this.depth > this.limits.maxDepth) {
      return "depth";
    }
    const withLineBreaks = this.tokens + this.lineBreaks;
    return withLineBreaks > this.limits.maxTokensWithLineBreaks ? "line breaks" : undefined;
  }
}

/** True for `{ } [ ] , :`. */
function isStructural(code: number): boolean {
  return (
    code === COMMA ||
    code === COLON ||
    code === OPEN_BRACE ||
    code === CLOSE_BRACE ||
    code === OPEN_BRACKET ||
    code === CLOSE_BRACKET
  );
}

/** +1 for an opening bracket, -1 for a closing one, 0 for a separator. */
function depthChange(code: number): number {
  if (code === OPEN_BRACE || code === OPEN_BRACKET) {
    return 1;
  }
  return code === CLOSE_BRACE || code === CLOSE_BRACKET ? -1 : 0;
}

/** An `indexOf` result, with "not found" as the text's length. */
function indexOrEnd(text: string, index: number): number {
  return index === -1 ? text.length : index;
}

/**
 * The kind of row break the escape at `backslash` writes: a short escape's, a `\u` escape's, or
 * {@link NO_BREAK} for any other (`\"`, `\\`, `\/`, `\b`, `\t`, or a backslash at the text's
 * end).
 */
function escapeBreakKind(text: string, backslash: number): number {
  const letter = text.charCodeAt(backslash + 1);
  if (letter === UNICODE_ESCAPE_LETTER) {
    return unicodeEscapeBreakKind(text, backslash);
  }
  return letter < ASCII_CHARACTERS ? SHORT_ESCAPE_KINDS[letter] : NO_BREAK;
}

/**
 * The kind of row break the `\u` escape at `backslash` writes, read from its four hex digits
 * without a copy; {@link NO_BREAK} when it has fewer than four.
 */
function unicodeEscapeBreakKind(text: string, backslash: number): number {
  let codeUnit = 0;
  const digitsStart = backslash + UNICODE_ESCAPE_DIGITS_OFFSET;
  for (let index = digitsStart; index < digitsStart + ESCAPE_HEX_DIGITS; index += 1) {
    const code = text.charCodeAt(index);
    const value = code < ASCII_CHARACTERS ? HEX_DIGIT_VALUES[code] : NOT_A_HEX_DIGIT;
    if (value === NOT_A_HEX_DIGIT) {
      return NO_BREAK;
    }
    codeUnit = codeUnit * HEX_RADIX + value;
  }
  return BREAK_KINDS[codeUnit];
}

/** The length of the escape at `backslash`: six for a `\u` escape, two for any other. */
function escapeLength(text: string, backslash: number): number {
  const isUnicode = text.charCodeAt(backslash + 1) === UNICODE_ESCAPE_LETTER;
  return isUnicode ? UNICODE_ESCAPE_LENGTH : SHORTEST_ESCAPE_LENGTH;
}
