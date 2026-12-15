import { describe, expect, it } from "vitest";
import { clientSafeMessage } from "./backend/_shared/error-shaping.js";
import {
  REDACTED,
  ROW_BUDGET,
  redactContentText,
  redactLines,
  redactText,
  redactValue,
  WITHHELD,
} from "./redaction.js";
import {
  FAKE_OFFERS,
  fakePairingCode,
  fakePairingLink,
  findKeptPiece,
  wrapRows,
} from "./test-support/redaction/fake-offers.js";

/** A budget small enough for the boundary to fall inside short inputs. */
const SMALL_BUDGET = 3;

/** Both levels. */
const LEVELS = ["strict", "content"] as const;

/** A pairing link wrapped into more rows than {@link SMALL_BUDGET}. */
const WRAPPED_LINK_ROWS = wrapRows(fakePairingLink(FAKE_OFFERS[0]), 60);

/** The rows of an error message from a runtime that floods it with line feeds. */
const FLOODED_ROWS = 6 * 1_048_576;

describe("a text over the row budget", () => {
  it("is withheld whole at both levels, and a text at the budget is not", () => {
    const atBudget = "a\nb\norca://pair?code=eyJ2IjoyfQ";
    const overBudget = `${atBudget}\nd`;

    expect(redactText(atBudget, SMALL_BUDGET)).toBe(`a\nb\n${REDACTED}`);
    expect(redactContentText(atBudget, SMALL_BUDGET)).toBe(`a\nb\n${REDACTED}`);
    expect(redactText(overBudget, SMALL_BUDGET)).toBe(WITHHELD);
    expect(redactContentText(overBudget, SMALL_BUDGET)).toBe(WITHHELD);
  });

  it("keeps no piece of a wrapped pairing code", () => {
    const text = WRAPPED_LINK_ROWS.join("\n");

    for (const redacted of [
      redactText(text, SMALL_BUDGET),
      redactContentText(text, SMALL_BUDGET),
    ]) {
      expect(findKeptPiece([redacted], fakePairingCode(FAKE_OFFERS[0]))).toBeUndefined();
    }
  });
});

describe("lines over the row budget", () => {
  it.each(LEVELS)("keep their count, the first saying why, at the %s level", (level) => {
    const redacted = redactLines(WRAPPED_LINK_ROWS, level, SMALL_BUDGET);

    expect(redacted).toEqual([WITHHELD, ...WRAPPED_LINK_ROWS.slice(1).map(() => "")]);
  });

  it("count the line feeds inside each line", () => {
    expect(redactLines(["a\nb", "c"], "strict", SMALL_BUDGET)).toEqual(["a\nb", "c"]);
    expect(redactLines(["a\nb", "c\nd"], "strict", SMALL_BUDGET)).toEqual([WITHHELD, ""]);
  });
});

describe("a value over the row budget", () => {
  it.each([
    ["a string", "a\nb\nc\nd", WITHHELD],
    ["an array", ["a", "b", "c"], [WITHHELD]],
    ["an object", { note: "a\nb\nc" }, { withheld: WITHHELD }],
    ["an object with many keys", { a: 1, b: 2, c: 3 }, { withheld: WITHHELD }],
  ] as const)("is withheld whole when it is %s", (_name, value, expected) => {
    for (const level of LEVELS) {
      expect(redactValue(value, level, SMALL_BUDGET)).toEqual(expected);
    }
  });

  it("is redacted as before at the budget", () => {
    const value = { a: "orca://pair?code=eyJ2IjoyfQ" };

    expect(redactValue(value, "content", SMALL_BUDGET)).toEqual({ a: REDACTED });
  });

  it("keeps no piece of a pairing code anywhere in it", () => {
    const value = { result: { rows: WRAPPED_LINK_ROWS, note: "ok" } };

    for (const level of LEVELS) {
      const redacted = JSON.stringify(redactValue(value, level, SMALL_BUDGET));
      expect(findKeptPiece([redacted], fakePairingCode(FAKE_OFFERS[0]))).toBeUndefined();
    }
  });
});

describe("the withheld marker", () => {
  it("is not the marker of a removed secret", () => {
    expect(WITHHELD).not.toContain(REDACTED);
  });

  it("comes back unchanged from both levels, as text, as rows and in a value", () => {
    for (const level of LEVELS) {
      expect(redactLines([WITHHELD], level)).toEqual([WITHHELD]);
      expect(redactValue({ withheld: WITHHELD }, level)).toEqual({ withheld: WITHHELD });
      expect(redactValue([WITHHELD], level)).toEqual([WITHHELD]);
    }
  });

  it("is what a second pass over a withheld value gives too", () => {
    const once = redactValue({ note: "a\nb\nc\nd" }, "content", SMALL_BUDGET);

    expect(redactValue(once, "content", SMALL_BUDGET)).toEqual(once);
  });
});

describe("the default row budget", () => {
  it("is withheld only past it", () => {
    const atBudget = "\n".repeat(ROW_BUDGET - 1);

    expect(redactContentText(atBudget)).toBe(atBudget);
    expect(redactContentText(`${atBudget}\n`)).toBe(WITHHELD);
  });

  it("withholds an error message flooded with rows, and its client-safe form says why", () => {
    const message = "a\n".repeat(FLOODED_ROWS);

    expect(clientSafeMessage(message)).toBe(WITHHELD);
  });
});
