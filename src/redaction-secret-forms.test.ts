import { afterEach, describe, expect, it } from "vitest";
import {
  clearSecretValues,
  REDACTED,
  type RedactionLevel,
  redactLines,
  registerSecretValues,
} from "./redaction.js";
import { wrapRows } from "./test-support/redaction/fake-offers.js";

const LEVELS: readonly RedactionLevel[] = ["strict", "content"];

/** The narrowest and widest rows a written form is wrapped at. */
const NARROWEST_WIDTH = 3;
const WIDEST_WIDTH = 60;

/**
 * A fake secret with every character the forms escape: a space, both quotes, `&`, `=`, `/`, `+`,
 * a backslash and a letter outside ASCII.
 */
const FAKE_SECRET = `fake o'reilly "pass" & key=1/2+3 ü\\ end`;

/** Each form as an operator or a program writes it, by name. */
const WRITTEN_FORMS: readonly (readonly [string, string])[] = [
  ["as written", FAKE_SECRET],
  ["inside a JSON string", JSON.stringify(FAKE_SECRET).slice(1, -1)],
  ["percent-encoded", encodeURIComponent(FAKE_SECRET)],
  ["form-encoded", new URLSearchParams({ v: FAKE_SECRET }).toString().slice("v=".length)],
  ["between shell single quotes", FAKE_SECRET.replaceAll("'", "'\\''")],
  ["as base64", Buffer.from(FAKE_SECRET).toString("base64")],
  ["as base64url", Buffer.from(FAKE_SECRET).toString("base64url")],
];

/** The widths at which a wrapped form leaves any row with something other than the marker. */
function widthsLeavingText(form: string, level: RedactionLevel): number[] {
  const failures: number[] = [];
  for (let width = NARROWEST_WIDTH; width <= WIDEST_WIDTH; width += 1) {
    const redacted = redactLines(wrapRows(form, width), level);
    if (redacted.some((row) => row !== REDACTED)) {
      failures.push(width);
    }
  }
  return failures;
}

afterEach(() => {
  clearSecretValues();
});

describe.each(WRITTEN_FORMS)("a registered secret %s", (_name, form) => {
  it.each(LEVELS)("is removed alone on a row, at the %s level", (level) => {
    registerSecretValues([FAKE_SECRET]);

    expect(redactLines([`before ${form} after`], level)).toEqual([`before ${REDACTED} after`]);
  });

  it.each(LEVELS)(
    "is removed from every row when wrapped at widths 3 to 60, at the %s level",
    (level) => {
      registerSecretValues([FAKE_SECRET]);

      expect(widthsLeavingText(form, level)).toEqual([]);
    },
  );
});

describe("the forms that are not covered", () => {
  it.each([
    ["the first half", FAKE_SECRET.slice(0, FAKE_SECRET.length / 2)],
    ["upper case", FAKE_SECRET.toUpperCase()],
    ["hex", Buffer.from(FAKE_SECRET).toString("hex")],
    ["HTML escapes", FAKE_SECRET.replaceAll('"', "&quot;").replaceAll("&", "&amp;")],
    ["JSON escaping applied twice", JSON.stringify(JSON.stringify(FAKE_SECRET)).slice(1, -1)],
    ["base64 inside Basic credentials", Buffer.from(`user:${FAKE_SECRET}`).toString("base64")],
  ])("keeps %s at the content level: a named hole, pinned", (_name, form) => {
    registerSecretValues([FAKE_SECRET]);

    expect(redactLines([form], "content")).toEqual([form]);
  });
});

/** A fake secret made only of characters a pairing offer's JSON holds: letters, digits and `-`. */
const OFFER_CHARACTER_SECRET = "fake-basic-secret-0001";

/** A user part of six bytes: two whole base64 groups, so the secret's own base64 follows intact. */
const WHOLE_GROUPS_USER = "admin:";

describe("the uncovered forms another rule removes", () => {
  it("removes Basic credentials made only of letters, digits and JSON punctuation, as a piece of a pairing code", () => {
    registerSecretValues([OFFER_CHARACTER_SECRET]);
    const form = Buffer.from(`user:${OFFER_CHARACTER_SECRET}`).toString("base64");

    expect(redactLines([`seen ${form} end`], "content")).toEqual([`seen ${REDACTED} end`]);
  });

  it("removes the secret's own base64 from Basic credentials whose user part fills whole groups", () => {
    registerSecretValues([FAKE_SECRET]);
    const form = Buffer.from(`${WHOLE_GROUPS_USER}${FAKE_SECRET}`).toString("base64");

    const user = Buffer.from(WHOLE_GROUPS_USER).toString("base64");
    expect(redactLines([`seen ${form} end`], "content")).toEqual([`seen ${user}${REDACTED} end`]);
  });
});
