import { describe, expect, it } from "vitest";
import { ConcurrencyLimiter } from "./backend/_shared/concurrency-limiter.js";
import { clientSafeMessage } from "./backend/_shared/error-shaping.js";
import { type CliInvocation, CliInvoker } from "./backend/cli/cli-invocation.js";
import { longWaitSlotsFor } from "./backend/cli/long-waits.js";
import { OrcaBackendError } from "./backend/errors.js";
import { parseTargetName } from "./fleet/target.js";
import { fromBackendError } from "./policy/access/gated-call.js";
import {
  isWithheldValue,
  REDACTED,
  REDACTION_BUDGET,
  type RedactionBudget,
  ROW_BUDGET,
  redactContentText,
  redactLines,
  redactText,
  redactValue,
  STRICT_CHARACTER_BUDGET,
  WITHHELD,
  WITHHELD_TOO_LONG,
} from "./redaction.js";
import { replayingProcessRunner } from "./test-support/cli-fakes.js";
import {
  FAKE_OFFERS,
  fakePairingCode,
  fakePairingLink,
  findKeptPiece,
  wrapRows,
} from "./test-support/redaction/fake-offers.js";

/** A row budget small enough for the boundary to fall inside short inputs. */
const SMALL_BUDGET: RedactionBudget = { ...REDACTION_BUDGET, rows: 3 };

/** A strict character budget small enough for the boundary to fall inside short inputs. */
const SHORT_BUDGET: RedactionBudget = { ...REDACTION_BUDGET, strictCharacters: 40 };

/** Text of 40 characters, with a link in it: at {@link SHORT_BUDGET}. */
const FORTY_CHARACTERS = "see orca://pair?code=eyJ2IjoyfQ for it..";

/** Both levels. */
const LEVELS = ["strict", "content"] as const;

/** A pairing link wrapped into more rows than {@link SMALL_BUDGET}. */
const WRAPPED_LINK_ROWS = wrapRows(fakePairingLink(FAKE_OFFERS[0]), 60);

/** The rows of an error message from a runtime that floods it with line feeds. */
const FLOODED_ROWS = 6 * 1_048_576;

/** A call of the CLI, as the backend makes one. */
const INVOCATION: CliInvocation = {
  context: { target: parseTargetName("alpha"), operation: { surface: "cli", name: "status" } },
  argv: ["status", "--json", "--environment=alpha"],
  queueKey: "alpha",
  timeoutMs: 5000,
};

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

describe("isWithheldValue", () => {
  it.each([
    ["the marker", WITHHELD, true],
    ["a list of the marker alone", [WITHHELD], true],
    ["an object of the marker under withheld alone", { withheld: WITHHELD }, true],
    ["the marker with more around it", `${WITHHELD} `, false],
    ["a list of the marker and more", [WITHHELD, ""], false],
    ["an object of the marker and more", { withheld: WITHHELD, note: "x" }, false],
    ["the marker under another key", { note: WITHHELD }, false],
    ["the marker for a text too long", WITHHELD_TOO_LONG, false],
    ["an empty list", [], false],
    ["null", null, false],
    ["a number", 7, false],
  ])("takes %s as a stand-in: %s", (_name, value, expected) => {
    expect(isWithheldValue(value)).toBe(expected);
  });

  it("takes every stand-in the redactor gives for rows", () => {
    for (const value of ["a\nb\nc\nd", ["a", "b", "c"], { note: "a\nb\nc" }]) {
      expect(isWithheldValue(redactValue(value, "content", SMALL_BUDGET))).toBe(true);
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

describe("a strict call over the character budget", () => {
  it("is withheld whole as too long, and one at the budget is not", () => {
    expect(FORTY_CHARACTERS).toHaveLength(SHORT_BUDGET.strictCharacters);

    expect(redactText(FORTY_CHARACTERS, SHORT_BUDGET)).toBe(`see ${REDACTED} for it..`);
    expect(redactText(`${FORTY_CHARACTERS}.`, SHORT_BUDGET)).toBe(WITHHELD_TOO_LONG);
  });

  it("counts every line and every string and key of a value together", () => {
    const half = "twenty characters ok";

    expect(redactLines([half, half], "strict", SHORT_BUDGET)).toEqual([half, half]);
    expect(redactLines([half, `${half}.`], "strict", SHORT_BUDGET)).toEqual([
      WITHHELD_TOO_LONG,
      "",
    ]);
    expect(redactValue({ [half]: `${half}.` }, "strict", SHORT_BUDGET)).toEqual({
      withheld: WITHHELD_TOO_LONG,
    });
    expect(redactValue([half, `${half}.`], "strict", SHORT_BUDGET)).toEqual([WITHHELD_TOO_LONG]);
  });

  it("does not bound the content level", () => {
    const longer = `${FORTY_CHARACTERS} and more`;

    expect(redactContentText(longer, SHORT_BUDGET)).toBe(`see ${REDACTED} for it.. and more`);
    expect(redactValue({ note: longer }, "content", SHORT_BUDGET)).toEqual({
      note: `see ${REDACTED} for it.. and more`,
    });
  });

  it("gives a marker no rule changes, and no stand-in a typed reader takes for an answer", () => {
    expect(WITHHELD_TOO_LONG).not.toContain(REDACTED);
    expect(redactText(WITHHELD_TOO_LONG)).toBe(WITHHELD_TOO_LONG);
    expect(isWithheldValue({ withheld: WITHHELD_TOO_LONG })).toBe(false);
  });
});

describe("a content call with a character budget of its own", () => {
  const contentShort: RedactionBudget = { ...REDACTION_BUDGET, contentCharacters: 40 };

  it("is withheld whole as too long, and one at the budget is redacted as before", () => {
    expect(redactContentText(FORTY_CHARACTERS, contentShort)).toBe(`see ${REDACTED} for it..`);
    expect(redactContentText(`${FORTY_CHARACTERS}.`, contentShort)).toBe(WITHHELD_TOO_LONG);
  });

  it("counts a value's keys with its strings", () => {
    expect(redactValue({ note: FORTY_CHARACTERS }, "content", contentShort)).toEqual({
      withheld: WITHHELD_TOO_LONG,
    });
  });

  it("leaves the strict level's own character budget as it was", () => {
    const longer = `${FORTY_CHARACTERS} and more`;

    expect(redactText(longer, contentShort)).toBe(`see ${REDACTED} for it.. and more`);
  });
});

describe("the default strict character budget", () => {
  it("is withheld only past it", () => {
    const atBudget = "a ".repeat(STRICT_CHARACTER_BUDGET / 2);

    expect(redactText(atBudget)).toBe(atBudget);
    expect(redactText(`${atBudget}a`)).toBe(WITHHELD_TOO_LONG);
  });

  it("keeps this server's sentence for Orca's error, with the marker as Orca's words", async () => {
    const long = await orcaFailureSaying("token=x ".repeat(STRICT_CHARACTER_BUDGET / 4));
    const short = await orcaFailureSaying("no such worktree");

    expect(long).toEqual({ ...short, untrustedMessage: WITHHELD_TOO_LONG });
    expect(short.untrustedMessage).toBe("no such worktree");
  });
});

/** The gated failure for a CLI call that Orca answers with an error saying `message`. */
async function orcaFailureSaying(message: string) {
  const stdout = JSON.stringify({ ok: false, error: { code: "x_failed", message } });
  const { runner } = replayingProcessRunner({ exitCode: 1, stdout, stderr: "" });
  return fromBackendError(await failureOf(invokerWith(runner)));
}

/** An invoker over a fake process runner, one call at a time. */
function invokerWith(runProcess: ConstructorParameters<typeof CliInvoker>[0]["runProcess"]) {
  return new CliInvoker({
    executable: "/path/to/orca-ide",
    environment: { PATH: "/usr/bin" },
    workingDirectory: "/",
    limiter: new ConcurrencyLimiter(1),
    longWaitLimiter: new ConcurrencyLimiter(longWaitSlotsFor(1)),
    runProcess,
  });
}

/** The error an invocation throws. */
async function failureOf(invoker: CliInvoker): Promise<OrcaBackendError> {
  const error = await invoker.invoke(INVOCATION).catch((caught: unknown) => caught);
  if (!(error instanceof OrcaBackendError)) {
    throw new Error("expected an OrcaBackendError");
  }
  return error;
}
