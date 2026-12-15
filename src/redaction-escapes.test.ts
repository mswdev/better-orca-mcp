import { describe, expect, it } from "vitest";
import { REDACTED, type RedactionLevel, redactLines } from "./redaction.js";
import {
  FAKE_OFFERS,
  type FakeOffer,
  FOREIGN_CHARACTER_OFFERS,
  FOREIGN_OFFER_REMOVED_CUT_LENGTH,
  fakePairingCode,
  fakePairingLink,
  findKeptPiece,
  KEPT_PIECE_LENGTH,
  wrapRows,
} from "./test-support/redaction/fake-offers.js";

const LEVELS: readonly RedactionLevel[] = ["strict", "content"];

/** Colour codes a terminal writes before text: green, bold green, reset, and a 256-colour one. */
const COLOUR_CODES: readonly string[] = [
  "\u001b[32m",
  "\u001b[1;32m",
  "\u001b[0m",
  "\u001b[38;5;10m",
];

/** The widths a wrapped link is tried at. */
const NARROWEST_LINK_WIDTH = 20;
const WIDEST_LINK_WIDTH = 120;

/** The longest short cut tried straight after a bare escape: past the longest sequence tail. */
const SHORT_CUT_LONGEST = 16;

/** Time for a test that redacts every suffix cut or every width: well under this on a laptop. */
const MANY_CUTS_TIMEOUT_MS = 30_000;

/** An offer and the shortest suffix cut of its code that both levels remove. */
interface OfferCase {
  readonly fake: FakeOffer;
  readonly shortestRemovedCut: number;
}

const OFFER_CASES: readonly OfferCase[] = [
  ...FAKE_OFFERS.map((fake) => ({ fake, shortestRemovedCut: KEPT_PIECE_LENGTH })),
  ...FOREIGN_CHARACTER_OFFERS.map((fake) => ({
    fake,
    shortestRemovedCut: FOREIGN_OFFER_REMOVED_CUT_LENGTH,
  })),
];

/** Every suffix of a code at least `shortest` characters long, each after the colour code. */
function colouredSuffixCuts(code: string, shortest: number, colour: string): string[] {
  const cuts: string[] = [];
  for (let length = shortest; length <= code.length; length += 1) {
    cuts.push(`${colour}${code.slice(code.length - length)}`);
  }
  return cuts;
}

/** The widths from 20 to 120 at which a link with a colour code before each row keeps a piece. */
function widthsKeepingAPiece(fake: FakeOffer, colour: string, level: RedactionLevel): number[] {
  const text = `Pair with: ${fakePairingLink(fake)} to pair`;
  const code = fakePairingCode(fake);
  const failures: number[] = [];
  for (let width = NARROWEST_LINK_WIDTH; width <= WIDEST_LINK_WIDTH; width += 1) {
    const rows = wrapRows(text, width).map((row) => `${colour}${row}`);
    if (findKeptPiece(redactLines(rows, level), code) !== undefined) {
      failures.push(width);
    }
  }
  return failures;
}

describe.each(OFFER_CASES)("$fake.name after a colour code", ({ fake, shortestRemovedCut }) => {
  const code = fakePairingCode(fake);

  describe.each(COLOUR_CODES.map((colour) => ({ colour, shown: JSON.stringify(colour) })))(
    "$shown",
    ({ colour }) => {
      it.each(LEVELS)(
        "removes the whole bare code and keeps the colour code, at the %s level",
        (level) => {
          const redacted = redactLines([`ok ${colour}${code} done`], level);

          expect(redacted).toEqual([`ok ${colour}${REDACTED} done`]);
        },
      );

      it.each(LEVELS)(
        "removes every suffix cut that the level removes without one, at the %s level",
        (level) => {
          const cuts = colouredSuffixCuts(code, shortestRemovedCut, colour);

          const redacted = redactLines([cuts.join(" ")], level);

          expect(findKeptPiece(redacted, code)).toBeUndefined();
        },
        MANY_CUTS_TIMEOUT_MS,
      );

      it.each(LEVELS)(
        "removes a wrapped link with the colour code at the start of each row, at the %s level",
        (level) => {
          expect(widthsKeepingAPiece(fake, colour, level)).toEqual([]);
        },
        MANY_CUTS_TIMEOUT_MS,
      );
    },
  );
});

describe.each(FAKE_OFFERS)("short cuts of $name after a bare escape", (fake) => {
  const code = fakePairingCode(fake);

  it.each(["\u001b", "\u001b[", "\u001b("])(
    "removes every cut of 12 to 16 characters straight after %j, whose first bytes could end it",
    (prefix) => {
      const cuts: string[] = [];
      for (let length = KEPT_PIECE_LENGTH; length <= SHORT_CUT_LONGEST; length += 1) {
        for (let start = 0; start + length <= code.length; start += 1) {
          cuts.push(`${prefix}${code.slice(start, start + length)}`);
        }
      }

      for (const level of LEVELS) {
        expect(findKeptPiece(redactLines([cuts.join(" ")], level), code)).toBeUndefined();
      }
    },
    MANY_CUTS_TIMEOUT_MS,
  );
});

describe("base64 JSON straight after an escape sequence", () => {
  const encoded = Buffer.from(JSON.stringify({ note: "an ordinary note" })).toString("base64url");

  it.each(COLOUR_CODES)("is removed at the strict level after %j", (colour) => {
    const redacted = redactLines([`${colour}${encoded}`], "strict");

    expect(redacted).toEqual([`${colour}${REDACTED}`]);
  });

  it("is kept at the content level when it holds no credential", () => {
    const row = `\u001b[32m${encoded}`;

    expect(redactLines([row], "content")).toEqual([row]);
  });

  it.each([
    ["an escape", "\u001b"],
    ["a control sequence introducer", "\u001b["],
    ["a control sequence with parameters", "\u001b[1;2"],
    ["an escape with an intermediate byte", "\u001b("],
  ])(
    "is removed when its first character could end %s before it, at both levels",
    (_name, prefix) => {
      const jwt = `${encoded}.${Buffer.from(JSON.stringify({ sub: "fake-user" })).toString("base64url")}.${"x".repeat(43)}`;

      expect(redactLines([`${prefix}${encoded}`], "strict")).toEqual([`${prefix}${REDACTED}`]);
      expect(redactLines([`${prefix}${jwt}`], "content")).toEqual([`${prefix}${REDACTED}`]);
    },
  );

  it("is still not base64 JSON straight after a letter that ends no sequence", () => {
    const row = `m${encoded}`;

    expect(redactLines([row], "strict")).toEqual([row]);
  });
});
