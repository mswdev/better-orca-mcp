import { describe, expect, it } from "vitest";
import { ROW_BREAK_CHARACTERS, splitRows } from "../../redaction/row-breaks.js";
import { type RandomSource, seededRandom } from "../../test-support/redaction/random-text.js";
import { findJsonTextExcess, type JsonTextLimits } from "./json-text-count.js";

const ROOMY: JsonTextLimits = { maxTokens: 100, maxDepth: 10, maxTokensWithLineBreaks: 100 };

/** The limits with one changed. */
function limitsWith(change: Partial<JsonTextLimits>): JsonTextLimits {
  return { ...ROOMY, ...change };
}

describe("findJsonTextExcess", () => {
  it("finds no excess in text within every limit", () => {
    const text = '{"a":[1,2,{"b":"c"}],"d":null}';

    const excess = findJsonTextExcess(text, ROOMY);

    expect(excess).toBeUndefined();
  });

  it("counts each structural token outside strings", () => {
    const text = "[0,0,0]";

    expect(findJsonTextExcess(text, limitsWith({ maxTokens: 4 }))).toBeUndefined();
    expect(findJsonTextExcess(text, limitsWith({ maxTokens: 3 }))).toBe("tokens");
  });

  it("counts nothing inside a string, however much it holds", () => {
    const text = `"${"{[,:]}".repeat(1000)}"`;

    const excess = findJsonTextExcess(text, limitsWith({ maxTokens: 0, maxDepth: 0 }));

    expect(excess).toBeUndefined();
  });

  it("refuses nesting deeper than the limit", () => {
    const text = "[[[]]]";

    expect(findJsonTextExcess(text, limitsWith({ maxDepth: 3 }))).toBeUndefined();
    expect(findJsonTextExcess(text, limitsWith({ maxDepth: 2 }))).toBe("depth");
  });

  it("counts depth over objects and arrays alike, and lowers it as they close", () => {
    const text = '[{"a":[]},{"b":[]}]';

    const excess = findJsonTextExcess(text, limitsWith({ maxDepth: 3 }));

    expect(excess).toBeUndefined();
  });

  it.each([
    ["\\n", '"a\\nb\\nc"'],
    ["\\u000a", '"a\\u000ab\\u000ac"'],
    ["\\u000A", '"a\\u000Ab\\u000Ac"'],
    ["\\r", '"a\\rb\\rc"'],
    ["\\u000d", '"a\\u000db\\u000Dc"'],
    ["\\f", '"a\\fb\\fc"'],
    ["\\u000b", '"a\\u000bb\\u000Bc"'],
    ["\\u000c", '"a\\u000cb\\u000Cc"'],
    ["\\u0085", '"a\\u0085b\\u0085c"'],
    ["\\u2028", '"a\\u2028b\\u2028c"'],
    ["\\u2029", '"a\\u2029b\\u2029c"'],
    ["an unescaped next line", '"a\u0085b\u0085c"'],
    ["an unescaped line separator", '"a\u2028b\u2028c"'],
    ["an unescaped paragraph separator", '"a\u2029b\u2029c"'],
  ])("counts each %s in a string as a line break", (_label, text) => {
    expect(findJsonTextExcess(text, limitsWith({ maxTokensWithLineBreaks: 2 }))).toBeUndefined();
    expect(findJsonTextExcess(text, limitsWith({ maxTokensWithLineBreaks: 1 }))).toBe(
      "line breaks",
    );
  });

  it("counts tokens and line breaks together", () => {
    const text = '["\\n","\\n"]';

    expect(findJsonTextExcess(text, limitsWith({ maxTokensWithLineBreaks: 5 }))).toBeUndefined();
    expect(findJsonTextExcess(text, limitsWith({ maxTokensWithLineBreaks: 4 }))).toBe(
      "line breaks",
    );
  });

  it("does not count an escaped backslash before an n as a line break", () => {
    const text = '"\\\\n\\\\n"';

    const excess = findJsonTextExcess(text, limitsWith({ maxTokensWithLineBreaks: 0 }));

    expect(excess).toBeUndefined();
  });

  it.each([
    ["\\t", '"a\\tb"'],
    ["\\b", '"a\\bb"'],
    ["\\/", '"a\\/b"'],
    ["\\u0009", '"a\\u0009b"'],
    ["\\u2027", '"a\\u2027b"'],
    ["\\u000a written after an escaped backslash", '"a\\\\u000ab"'],
    ["a \\u escape with three hex digits", '"a\\u00ab"'],
    ["a \\u escape with a letter that is no hex digit", '"a\\u000gb"'],
    ["a \\u escape cut off at the end of the text", '"a\\u000'],
  ])("does not count %s as a line break", (_label, text) => {
    expect(findJsonTextExcess(text, limitsWith({ maxTokensWithLineBreaks: 0 }))).toBeUndefined();
  });

  it.each([
    ["\\r\\n", '"a\\r\\nb"'],
    ["\\u000d\\u000a", '"a\\u000d\\u000ab"'],
    ["\\u000D\\n", '"a\\u000D\\nb"'],
    ["\\r\\u000A", '"a\\r\\u000Ab"'],
  ])("counts a carriage return and the line feed just after it, %s, as one break", (_l, text) => {
    expect(findJsonTextExcess(text, limitsWith({ maxTokensWithLineBreaks: 1 }))).toBeUndefined();
    expect(findJsonTextExcess(text, limitsWith({ maxTokensWithLineBreaks: 0 }))).toBe(
      "line breaks",
    );
  });

  it.each([
    ["a line feed before a carriage return", '"a\\n\\rb"'],
    ["a carriage return and a line feed with a tab between", '"a\\r\\t\\nb"'],
    ["two carriage returns before a line feed, as `\\r` and `\\r\\n`", '"a\\r\\r\\nb"'],
    [
      "a carriage return at the end of one string and a line feed at the start of the next",
      '["a\\r","\\nb"]',
    ],
  ])("counts %s as two breaks", (_label, text) => {
    const tokens = text.startsWith("[") ? 3 : 0;

    expect(
      findJsonTextExcess(text, limitsWith({ maxTokensWithLineBreaks: tokens + 2 })),
    ).toBeUndefined();
    expect(findJsonTextExcess(text, limitsWith({ maxTokensWithLineBreaks: tokens + 1 }))).toBe(
      "line breaks",
    );
  });

  it("does not count an unescaped next line or separator outside any string", () => {
    const text = '[\u2028"a",\u0085"b"\u2029]';

    const excess = findJsonTextExcess(text, limitsWith({ maxTokensWithLineBreaks: 3 }));

    expect(excess).toBeUndefined();
  });

  it("counts unescaped breaks in each string after strings without them", () => {
    const text = '["a","b\u2028","c","d\u2028\u2029"]';

    expect(findJsonTextExcess(text, limitsWith({ maxTokensWithLineBreaks: 8 }))).toBeUndefined();
    expect(findJsonTextExcess(text, limitsWith({ maxTokensWithLineBreaks: 7 }))).toBe(
      "line breaks",
    );
  });

  it("reads past an escaped quote to the string's real end", () => {
    const text = '["a\\",[,b",[]]';

    expect(findJsonTextExcess(text, limitsWith({ maxTokens: 5 }))).toBeUndefined();
    expect(findJsonTextExcess(text, limitsWith({ maxDepth: 1 }))).toBe("depth");
  });

  it("reads past several escaped quotes in one string", () => {
    const text = '"\\"\\"\\"{"';

    const excess = findJsonTextExcess(text, limitsWith({ maxTokens: 0 }));

    expect(excess).toBeUndefined();
  });

  it("finds a backslash in a later string after strings with none", () => {
    const text = '["a","b","c\\n"]';

    const excess = findJsonTextExcess(text, limitsWith({ maxTokensWithLineBreaks: 4 }));

    expect(excess).toBe("line breaks");
  });

  it("counts a backslash outside any string without losing its place", () => {
    const text = '[\\,"a\\nb"]';

    const excess = findJsonTextExcess(text, limitsWith({ maxTokensWithLineBreaks: 3 }));

    expect(excess).toBe("line breaks");
  });

  it.each([
    ["a string that never closes", '["abc'],
    ["a string that never closes after an escape", '["a\\nb'],
    ["a string ending in a backslash", '["a\\'],
  ])("stops at the end of %s", (_label, text) => {
    expect(findJsonTextExcess(text, ROOMY)).toBeUndefined();
  });

  it("stops at the first limit it breaks", () => {
    const text = `[${"[".repeat(5)}${"0,".repeat(50)}`;

    const excess = findJsonTextExcess(text, limitsWith({ maxDepth: 2, maxTokens: 3 }));

    expect(excess).toBe("depth");
  });
});

/**
 * The breaks the count found in a JSON text of strings only: the least line-break limit it is
 * within, less its tokens.
 */
function countedBreaks(text: string, tokens: number): number {
  const within = (limit: number) =>
    findJsonTextExcess(text, { maxTokens: tokens, maxDepth: 1, maxTokensWithLineBreaks: limit }) ===
    undefined;
  let low = tokens;
  let high = tokens + text.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (within(middle)) {
      high = middle;
    } else {
      low = middle + 1;
    }
  }
  return low - tokens;
}

/** The pieces random strings are made of: every break, a CR before a non-LF, astral, escapes. */
const PIECES = [
  ...ROW_BREAK_CHARACTERS,
  "\r\n",
  "\r\r\n",
  "\rx",
  "\n\r",
  "a",
  "bc",
  " ",
  "\t",
  "\\",
  '"',
  "\\n",
  "u000a",
  "\u2027",
  "\u00a0",
  "😀",
];

/** How many random strings, how many pieces at most in one, and their seed. */
const RANDOM_TEXTS = 2_000;
const MOST_PIECES = 24;
const RANDOM_SEED = 15;
/** Hex digits are base 16, and a code unit has four of them. */
const HEX_RADIX = 16;
const HEX_DIGITS = 4;
/** One chance in two. */
const HALF = 0.5;
/** The breaks a JSON string may hold unescaped. */
const UNESCAPED = new Set(["\u0085", "\u2028", "\u2029"]);
/** The short escapes JSON writes for breaks. */
const SHORT_ESCAPES = new Map([
  ["\n", "\\n"],
  ["\r", "\\r"],
  ["\f", "\\f"],
]);

/** A random string of {@link PIECES}. */
function randomString(random: RandomSource): string {
  const count = Math.floor(random() * MOST_PIECES);
  return Array.from({ length: count }, () => PIECES[Math.floor(random() * PIECES.length)]).join("");
}

/** A character as a `\u` escape, each hex letter in a random case. */
function unicodeEscape(character: string, random: RandomSource): string {
  const hex = character.charCodeAt(0).toString(HEX_RADIX).padStart(HEX_DIGITS, "0");
  const digits = [...hex].map((digit) => (random() < HALF ? digit.toUpperCase() : digit));
  return `\\u${digits.join("")}`;
}

/** A string as JSON, each break written by `writeBreak` and every other character as JSON does. */
function writtenWith(value: string, writeBreak: (character: string) => string): string {
  const characters = [...value].map((character) =>
    ROW_BREAK_CHARACTERS.includes(character)
      ? writeBreak(character)
      : JSON.stringify(character).slice(1, -1),
  );
  return `"${characters.join("")}"`;
}

/** A break in any of its forms: a short escape, a `\u` escape, or itself where JSON allows it. */
function anyForm(character: string, random: RandomSource): string {
  const forms = [unicodeEscape(character, random)];
  forms.push(SHORT_ESCAPES.get(character) ?? unicodeEscape(character, random));
  forms.push(UNESCAPED.has(character) ? character : unicodeEscape(character, random));
  return forms[Math.floor(random() * forms.length)];
}

/** The three ways a list of strings is written as a JSON array. */
const WRITINGS: readonly (readonly [string, (values: string[], random: RandomSource) => string])[] =
  [
    ["as JSON.stringify writes it", (values) => JSON.stringify(values)],
    [
      "every break as a \\u escape in mixed case",
      (values, random) =>
        `[${values.map((value) => writtenWith(value, (c) => unicodeEscape(c, random))).join(",")}]`,
    ],
    [
      "each break in a random form, the unescaped ones among them",
      (values, random) =>
        `[${values.map((value) => writtenWith(value, (c) => anyForm(c, random))).join(",")}]`,
    ],
  ];

describe("findJsonTextExcess on random strings", () => {
  it.each(WRITINGS)("counts the breaks the redactor finds, written %s", (_name, write) => {
    const random = seededRandom(RANDOM_SEED);
    const mismatches: string[] = [];

    for (let text = 0; text < RANDOM_TEXTS; text += 1) {
      const values = [randomString(random), randomString(random), randomString(random)];
      const json = write(values, random);
      const found = JSON.parse(json).flatMap((value: string) => splitRows(value).breaks).length;
      if (countedBreaks(json, values.length + 1) !== found) {
        mismatches.push(json);
      }
    }

    expect(mismatches).toEqual([]);
  });
});

/** Every UTF-16 code unit. */
const CODE_UNITS = 0x10000;

describe("the count and the redactor", () => {
  it("break at the same characters: a character in the redactor's list is in the count's", () => {
    const counted: string[] = [];
    const split: string[] = [];

    for (let code = 0; code < CODE_UNITS; code += 1) {
      const character = String.fromCharCode(code);
      if (countedBreaks(`"${unicodeEscape(character, () => 0)}"`, 0) === 1) {
        counted.push(character);
      }
      if (splitRows(`a${character}b`).breaks.length === 1) {
        split.push(character);
      }
    }

    expect(counted).toEqual(split);
    expect(split.sort()).toEqual([...ROW_BREAK_CHARACTERS].sort());
  });
});
