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
 * A string's length costs nothing here, but its line breaks do: this server's redactor reads text
 * in rows, and holds each row as a string of its own while it reads them, so a 16 MiB string of
 * line feeds takes more heap than a 560 MiB heap has. A line feed escape inside a string (`\n`,
 * or `\u000a` in either case) is counted, and limited together with the tokens, because the
 * strings of an array are rows too.
 *
 * The count reads each character outside strings once, and inside a string only its escapes: it
 * finds the closing quote and the next backslash with `indexOf`. On 64 MiB of text it takes at
 * most about 0.35 seconds (a run of spaces or digits outside strings), and a few milliseconds for
 * one long string without escapes.
 */

/** How many structural tokens and line breaks, and how deep a nesting, a text may hold. */
export interface JsonTextLimits {
  /** The most structural tokens (`{ } [ ] , :` outside strings). */
  readonly maxTokens: number;
  /** The deepest nesting of objects and arrays; a top-level object or array is depth 1. */
  readonly maxDepth: number;
  /** The most structural tokens and line breaks inside strings, counted together. */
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
/** The escapes of a line feed inside a JSON string: `\n`, and `\u000a` in either case. */
const LINE_FEED_ESCAPES = ["n", "u000a", "u000A"];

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

  /**
   * @param text - The text.
   * @param limits - Its limits.
   */
  constructor(
    private readonly text: string,
    private readonly limits: JsonTextLimits,
  ) {}

  /** Reads the text to its end, or to the first limit it breaks. */
  run(): JsonTextExcess | undefined {
    for (; this.index < this.text.length; this.index += 1) {
      const code = this.text.charCodeAt(this.index);
      const excess = code === QUOTE ? this.skipString() : this.countCharacter(code);
      if (excess !== undefined) {
        return excess;
      }
    }
    return undefined;
  }

  /** Counts one character outside a string. */
  private countCharacter(code: number): JsonTextExcess | undefined {
    if (!isStructural(code)) {
      return undefined;
    }
    this.tokens += 1;
    this.depth += depthChange(code);
    return this.excess();
  }

  /**
   * Moves to the quote that closes the string opened here, or to the text's end, counting the
   * line breaks in it. The string's next quote closes it unless an escape reaches it; only the
   * escapes are visited, so a long string costs two `indexOf` calls.
   */
  private skipString(): JsonTextExcess | undefined {
    let quote = indexOrEnd(this.text, this.text.indexOf('"', this.index + 1));
    let backslash = this.nextBackslash(this.index + 1);
    while (backslash < quote) {
      this.lineBreaks += isLineFeedEscape(this.text, backslash) ? 1 : 0;
      const afterEscape = backslash + SHORTEST_ESCAPE_LENGTH;
      if (afterEscape > quote) {
        quote = indexOrEnd(this.text, this.text.indexOf('"', afterEscape));
      }
      backslash = this.nextBackslash(afterEscape);
    }
    this.index = quote;
    return this.excess();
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

/** True when the escape at `backslash` is a line feed. */
function isLineFeedEscape(text: string, backslash: number): boolean {
  return LINE_FEED_ESCAPES.some((sequence) => text.startsWith(sequence, backslash + 1));
}
