import { afterEach, describe, expect, it } from "vitest";
import {
  clearSecretValues,
  REDACTED,
  type RedactionLevel,
  ROW_BUDGET,
  redactLines,
  redactValue,
  registerSecretValues,
  WITHHELD,
} from "./redaction.js";
import { FAKE_OFFERS, fakePairingCode } from "./test-support/redaction/fake-offers.js";

const LEVELS: readonly RedactionLevel[] = ["strict", "content"];

/**
 * Every row break the redactor splits at, `\r\n` as one: line feed, carriage return, vertical tab,
 * form feed, next line, line separator and paragraph separator.
 */
const ROW_BREAKS = ["\n", "\r\n", "\r", "\v", "\f", "\u0085", "\u2028", "\u2029"] as const;

/** A break's name in a test's title: its code points, since some print as nothing. */
function nameOf(rowBreak: string): string {
  return [...rowBreak]
    .map((character) => `U+${character.codePointAt(0)?.toString(16).padStart(4, "0")}`)
    .join(" ");
}

/** Each break with each level. */
const CASES = ROW_BREAKS.flatMap((rowBreak) =>
  LEVELS.map((level) => [nameOf(rowBreak), rowBreak, level] as const),
);

/**
 * The breaks a quoted value goes on past: all but those with a line feed, which ends a line (a
 * JSON string cannot hold a raw line feed). A value a line feed cuts loses its row from the open
 * quote on and the next row's first word, but not the rest of that row.
 */
const BREAKS_INSIDE_QUOTES = ROW_BREAKS.filter((rowBreak) => !rowBreak.includes("\n"));

/** A credential's quoted value cut by a break, in each kind of quote, with a word after it. */
const QUOTED_VALUES = [
  (rowBreak: string) => `{"deviceToken": "fakeFront${rowBreak}fakeBack more"}`,
  (rowBreak: string) => `password='fakeFront${rowBreak}fakeBack more' then`,
];

/** A fake registered secret, cut in two by each break. */
const FAKE_SECRET = "fake-secret-front-half:fake-secret-back-half";
const FRONT_HALF = "fake-secret-front-half";
const BACK_HALF = ":fake-secret-back-half";

/** A fake pairing link, cut so that this many code characters follow the break. */
const CODE = fakePairingCode(FAKE_OFFERS[0] ?? { name: "", offer: {} });
const TAIL_LENGTHS = [4, 8, 11] as const;

/** A text with each way of reading it: one line, and a string value inside an object. */
function readings(text: string, level: RedactionLevel): string[] {
  const [line] = redactLines([text], level);
  const value = redactValue({ note: text }, level) as { note: string };
  return [line ?? "", value.note];
}

afterEach(() => {
  clearSecretValues();
});

describe.each(CASES)("the row break %s at the %s level", (_name, rowBreak, level) => {
  it("removes both halves of a registered secret it cuts", () => {
    registerSecretValues([FAKE_SECRET]);

    const shown = readings(`before ${FRONT_HALF}${rowBreak}${BACK_HALF} after`, level);

    expect(
      shown.filter((text) => text.includes("front-half") || text.includes("back-half")),
    ).toEqual([]);
  });

  it.each(TAIL_LENGTHS)("removes the last %i characters of a code it cuts off a link", (tail) => {
    const cut = CODE.length - tail;
    const text = `pair with orca://pair?code=${CODE.slice(0, cut)}${rowBreak}${CODE.slice(cut)} done`;

    const shown = readings(text, level);

    expect(shown.filter((line) => line.includes(CODE.slice(cut)))).toEqual([]);
  });

  it("withholds a text of one more row than the budget", () => {
    const text = rowBreak.repeat(ROW_BUDGET);

    const shown = [redactLines([text], level)[0], redactValue(text, level)];

    // Compared as flags, so a failure does not print a diff of a million characters.
    expect(shown.map((result) => result === WITHHELD)).toEqual([true, true]);
  });
});

describe.each(BREAKS_INSIDE_QUOTES.map((rowBreak) => [nameOf(rowBreak), rowBreak] as const))(
  "a credential's quoted value holding %s, at the strict level",
  (_name, rowBreak) => {
    it.each(QUOTED_VALUES)("is removed whole, from both rows: %#", (quoted) => {
      const shown = readings(quoted(rowBreak), "strict");

      expect(shown.filter((text) => /fakeFront|fakeBack|more/.test(text))).toEqual([]);
    });
  },
);

describe.each(BREAKS_INSIDE_QUOTES.map((rowBreak) => [nameOf(rowBreak), rowBreak] as const))(
  "a credential header's value holding %s, at the strict level (a named hole, pinned)",
  (_name, rowBreak) => {
    it("loses the value up to the break and the first word after it, and keeps the rest", () => {
      const header = `Authorization: Bearer fakeFront${rowBreak}fakeBack fakeRest`;

      const shown = readings(header, "strict");

      const expected = `Authorization: ${REDACTED}${rowBreak}${REDACTED} fakeRest`;
      expect(shown).toEqual([expected, expected]);
    });

    it("is left to the other rules when the break comes straight after the colon", () => {
      const header = `Cookie:${rowBreak}session=fakeSession fakeRest`;

      expect(readings(header, "strict")).toEqual([header, header]);
    });
  },
);
