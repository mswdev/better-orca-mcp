import { describe, expect, it } from "vitest";
import { REDACTED, redactContentText, redactLines, redactText, redactValue } from "./redaction.js";

/**
 * A credential's quoted value at the strict level ends at its closing quote or at the end of its
 * row, at every row break alike, so a quote left open never pairs with a quote in another row,
 * where that quote may open or close a value of that row's own. After every row's own rules have
 * read it, the open value goes from its quote on, with what it holds in the rows after it up to a
 * closing quote, but never past a line feed or the end of its string.
 */

/** A fake credential, the value each shape must lose. */
const VALUE = "fakeCredential0001";

/** Every row break the redactor splits at, by name, `\r\n` as one. */
const ROW_BREAKS = [
  ["LF", "\n"],
  ["CR", "\r"],
  ["VT", "\v"],
  ["FF", "\f"],
  ["NEL", "\u0085"],
  ["LS", "\u2028"],
  ["PS", "\u2029"],
  ["CRLF", "\r\n"],
] as const;

/**
 * Seven ways a quote left open before a break can sit beside a credential written after it: the
 * next quote opens that credential's own value, closes a word before it, or closes the open value
 * itself.
 */
const SHAPES = [
  (rowBreak: string) => `password:'${rowBreak}password='${VALUE}'`,
  (rowBreak: string) => `password: '${rowBreak}password='${VALUE}'`,
  (rowBreak: string) => `token="${rowBreak}token="${VALUE}"`,
  (rowBreak: string) => `api_key: "${rowBreak}x" api_key="${VALUE}"`,
  (_rowBreak: string) => `password='${VALUE}'`,
  (rowBreak: string) => `secret: '${rowBreak}'; secret='${VALUE}'; done`,
  (rowBreak: string) => `password='${rowBreak}${VALUE}'`,
];

/** The breaks a value goes on past: every break but a line feed, with or without `\r` before it. */
const BREAKS_INSIDE_A_LINE = ROW_BREAKS.filter(([, rowBreak]) => !rowBreak.includes("\n"));

/** The breaks that end a line, which a value never goes on past. */
const LINE_BREAKS = ROW_BREAKS.filter(([, rowBreak]) => rowBreak.includes("\n"));

/** Each break with each shape. */
const CASES = ROW_BREAKS.flatMap(([name, rowBreak]) =>
  SHAPES.map((shape, index) => [name, index, shape(rowBreak)] as const),
);

/** A text read each way the strict level reads one: a text, one line, and a string in an object. */
function strictReadings(text: string): string[] {
  const [line] = redactLines([text], "strict");
  const value = redactValue({ note: text }) as { note: string };
  return [redactText(text), line ?? "", value.note];
}

describe("a quote left open before a row break, at the strict level", () => {
  it.each(CASES)("loses the credential written after it: %s, shape %i", (_name, _index, text) => {
    const shown = strictReadings(text);

    expect(shown.filter((reading) => reading.includes(VALUE))).toEqual([]);
  });
});

describe.each(ROW_BREAKS)("a credential's quoted value and the row break %s", (_name, rowBreak) => {
  it("leaves the next row's key to that row's own rules, when the next quote ends that key", () => {
    const text = `password="${rowBreak}token": "${VALUE}"`;

    const shown = strictReadings(text);

    expect(shown.filter((reading) => reading.includes(VALUE))).toEqual([]);
  });

  it("removes an open value with no closing quote after it to its row's end and one word after (a named hole, pinned)", () => {
    const text = `token="front${rowBreak}back rest`;

    const redacted = redactText(text);

    expect(redacted).toBe(`token="${REDACTED}${rowBreak}${REDACTED} rest`);
  });

  it("adds no quote the text did not have, when the value is open", () => {
    const text = `token="front${rowBreak}`;

    const redacted = redactText(text);

    expect(redacted).toBe(`token="${REDACTED}${rowBreak}`);
  });
});

describe.each(BREAKS_INSIDE_A_LINE)("a credential's quoted value holding %s", (_name, rowBreak) => {
  it("is removed whole, every row of it, and what follows is kept", () => {
    const text = `{"token": "front${rowBreak}middle${rowBreak}back more"} after`;

    const shown = strictReadings(text);

    const expected = `{"token": "${REDACTED}${rowBreak}${REDACTED}${rowBreak}${REDACTED}"} after`;
    expect(shown).toEqual([expected, expected, expected]);
  });

  it("keeps an empty row inside the value empty", () => {
    const text = `token="front${rowBreak}${rowBreak}back" after`;

    const redacted = redactText(text);

    expect(redacted).toBe(`token="${REDACTED}${rowBreak}${rowBreak}${REDACTED}" after`);
  });

  it("is removed whole when an earlier rule of its row took its key, as a header's value does", () => {
    const text = `Cookie: a=b; token="front${rowBreak}back" tail`;

    const redacted = redactText(text);

    expect(redacted).toBe(`Cookie: ${REDACTED}"${REDACTED}${rowBreak}${REDACTED}" tail`);
  });
});

describe.each(LINE_BREAKS)("a credential's quoted value cut by %s", (_name, rowBreak) => {
  it("goes no further than its line: the next line loses only its first word", () => {
    const text = `{"token": "front${rowBreak}back more"} after`;

    const shown = strictReadings(text);

    const expected = `{"token": "${REDACTED}${rowBreak}${REDACTED} more"} after`;
    expect(shown).toEqual([expected, expected, expected]);
  });
});

describe.each([
  ["NEL", "\u0085"],
  ["LS", "\u2028"],
  ["PS", "\u2029"],
])("a JSON string that holds a raw %s", (_name, rowBreak) => {
  it("stays JSON when its credential's value is removed", () => {
    const text = `{"deviceToken": "front${rowBreak}back", "count": 1}`;

    const parsed = JSON.parse(redactText(text)) as { deviceToken: string; count: number };

    expect(parsed).toEqual({ deviceToken: `${REDACTED}${rowBreak}${REDACTED}`, count: 1 });
  });
});

describe("an open quoted value's rest", () => {
  it("stops at the end of a string of a list: the next string loses only its first word", () => {
    const lines = ['token="front', 'back more" ok'];

    const redacted = redactLines(lines, "strict");

    expect(redacted).toEqual([`token="${REDACTED}`, `${REDACTED} more" ok`]);
  });

  it("stops at a line feed when the rows before it hold no closing quote", () => {
    const text = `token="front\rmiddle\nback more" ok`;

    const redacted = redactText(text);

    // The rest is not taken: the removal that reaches the first row's end takes the next row's
    // first word, and no more (a named hole, pinned).
    expect(redacted).toBe(`token="${REDACTED}\r${REDACTED}\nback more" ok`);
  });

  it("takes a row whole when an earlier value's rest already took its closing quote", () => {
    const text = `token="front\rpassword='middle\rback' more" after`;

    const redacted = redactText(text);

    // The first value's rest takes the middle row whole and the last row up to its double quote,
    // the single quote with it; the second value's rest then finds no quote and takes the rest.
    expect(redacted).toBe(`token="${REDACTED}\r${REDACTED}\r${REDACTED}`);
  });

  it("is left alone when the row's last credential value is closed", () => {
    const text = `token="front" and "open\nnext row`;

    const redacted = redactText(text);

    expect(redacted).toBe(`token="${REDACTED}" and "open\nnext row`);
  });

  it("is left alone at the content level, which reads no key-value pairs", () => {
    const text = `token="front\rback" ok`;

    const redacted = redactContentText(text);

    expect(redacted).toBe(text);
  });
});
