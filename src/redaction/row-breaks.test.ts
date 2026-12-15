import { describe, expect, it } from "vitest";
import { seededRandom } from "../test-support/redaction/random-text.js";
import { REDACTED } from "./marker.js";
import {
  countRows,
  extendRemovalsAcrossRowBreaks,
  rejoinRows,
  removeSecretsFromRows,
  splitRows,
} from "./row-breaks.js";

/** Every row break, `\r\n` as one. */
const ROW_BREAKS = ["\n", "\r\n", "\r", "\v", "\f", "\u0085", "\u2028", "\u2029"] as const;

/** Pieces of the random texts the count and the split are compared on: breaks and ordinary text. */
const TEXT_PIECES = [...ROW_BREAKS, "a", "bc", " ", "\t", "\u00a0", "\u2027", "\r\r", "\n\r"];

/** Random texts compared, and the most pieces in one. */
const RANDOM_TEXTS = 2000;
const MOST_PIECES = 24;

/** A random text of the pieces above, made the same on every run. */
function randomText(random: () => number): string {
  const count = Math.floor(random() * MOST_PIECES);
  return Array.from(
    { length: count },
    () => TEXT_PIECES[Math.floor(random() * TEXT_PIECES.length)],
  ).join("");
}

describe("splitRows", () => {
  it.each(ROW_BREAKS)("cuts at %j, and keeps the break to put back", (rowBreak) => {
    expect(splitRows(`a${rowBreak}b`)).toEqual({ rows: ["a", "b"], breaks: [rowBreak] });
  });

  it("takes \\r\\n as one break and \\n\\r as two", () => {
    expect(splitRows("a\r\nb\n\rc").rows).toEqual(["a", "b", "", "c"]);
  });

  it("does not cut at a tab, a no-break space or other spacing", () => {
    expect(splitRows("a\tb\u00a0c\u2027d").rows).toEqual(["a\tb\u00a0c\u2027d"]);
  });

  it("gives back the text it was given when rejoined, and counts what it cuts", () => {
    const random = seededRandom(RANDOM_TEXTS);
    const mismatches: string[] = [];

    for (let index = 0; index < RANDOM_TEXTS; index += 1) {
      const text = randomText(random);
      const { rows, breaks } = splitRows(text);
      const isSame = rejoinRows(rows, breaks) === text && countRows(text, Infinity) === rows.length;
      if (!isSame) {
        mismatches.push(JSON.stringify(text));
      }
    }

    expect(mismatches).toEqual([]);
  });
});

describe("countRows", () => {
  it("stops at the limit", () => {
    expect(countRows("a\nb\u2028c\rd", 2)).toBe(2);
  });

  it("starts again for each text", () => {
    countRows("a\nb\nc", 2);

    expect(countRows("a\nb", 5)).toBe(2);
  });
});

const SECRET = "fake-registered-secret";

describe("removeSecretsFromRows", () => {
  it("removes both parts of a secret cut at any point by a row break", () => {
    for (let cut = 1; cut < SECRET.length; cut += 1) {
      const rows = [`before ${SECRET.slice(0, cut)}`, `${SECRET.slice(cut)} after`];

      const result = removeSecretsFromRows(rows, [SECRET]);

      expect(result).toEqual([`before ${REDACTED}`, `${REDACTED} after`]);
    }
  });

  it("removes every part of a secret cut by several row breaks", () => {
    const rows = ["before fake-re", "gistered-", "secret after"];

    expect(removeSecretsFromRows(rows, [SECRET])).toEqual([
      `before ${REDACTED}`,
      REDACTED,
      `${REDACTED} after`,
    ]);
  });

  it("removes each cut match of a secret and each whole one", () => {
    const rows = ["a fake-registered-", `secret b ${SECRET} c fake-regi`, "stered-secret d"];

    expect(removeSecretsFromRows(rows, [SECRET])).toEqual([
      `a ${REDACTED}`,
      `${REDACTED} b ${REDACTED} c ${REDACTED}`,
      `${REDACTED} d`,
    ]);
  });

  it("removes a secret whole in a single row", () => {
    expect(removeSecretsFromRows([`one ${SECRET} two`], [SECRET])).toEqual([`one ${REDACTED} two`]);
  });

  it("removes secrets that overlap in the text as one stretch, leaving no part of either", () => {
    const first = "overlap-secret-head-and";
    const second = "head-and-overlap-tail-x";
    const rows = ["see overlap-secret-head-and-overlap-tail-x now"];

    expect(removeSecretsFromRows(rows, [first, second])).toEqual([`see ${REDACTED} now`]);
  });

  it("leaves a match that overlaps a marker already in the rows, so a second pass changes nothing", () => {
    const secret = "acted]-and-more";
    const rows = [`x ${REDACTED}-and-more y`, `z ${secret} w`];

    expect(removeSecretsFromRows(rows, [secret])).toEqual([
      `x ${REDACTED}-and-more y`,
      `z ${REDACTED} w`,
    ]);
  });

  it("removes a secret beside markers that start before it and after it", () => {
    const rows = [`${REDACTED} a ${SECRET}`, `b ${REDACTED}`];

    expect(removeSecretsFromRows(rows, [SECRET])).toEqual([
      `${REDACTED} a ${REDACTED}`,
      `b ${REDACTED}`,
    ]);
  });

  it("leaves rows with no secrets registered", () => {
    expect(removeSecretsFromRows(["fake-regis", "tered-secret"], [])).toEqual([
      "fake-regis",
      "tered-secret",
    ]);
  });
});

describe("extendRemovalsAcrossRowBreaks", () => {
  it("removes the first word of the row after a row whose removal reaches its end", () => {
    const inputs = ["code: eyJ2IjoyLCJlbmRwb2lu", "  dCI6 to pair"];
    const outputs = [`code: ${REDACTED}`, inputs[1]];

    expect(extendRemovalsAcrossRowBreaks(inputs, outputs)).toEqual([
      `code: ${REDACTED}`,
      `  ${REDACTED} to pair`,
    ]);
  });

  it("removes the last word of the row before a row whose removal starts at its start", () => {
    const inputs = ["paste eyJ2", "IjoyLCJlbmRwb2lu and go"];
    const outputs = [inputs[0], `${REDACTED} and go`];

    expect(extendRemovalsAcrossRowBreaks(inputs, outputs)).toEqual([
      `paste ${REDACTED}`,
      `${REDACTED} and go`,
    ]);
  });

  it("skips whitespace at the break, which a screen read trims anyway", () => {
    const inputs = ["paste   ", "IjoyLCJlbmRwb2lu"];

    expect(extendRemovalsAcrossRowBreaks(inputs, [inputs[0], REDACTED])[0]).toBe(`${REDACTED}   `);
  });

  it("does not reach back from a row that starts with a pairing link", () => {
    const inputs = ["token = abc", "orca://pair?code=eyJ2"];
    const outputs = [inputs[0], REDACTED];

    expect(extendRemovalsAcrossRowBreaks(inputs, outputs)[0]).toBe("token = abc");
  });

  it("does not spread a removal it made: each break looks at the rows' own removals", () => {
    const inputs = ["key: eyJ2IjoyLCJlbmRwb2lu", "dCI6", "plain", "text"];
    const outputs = [`key: ${REDACTED}`, "dCI6", "plain", "text"];

    expect(extendRemovalsAcrossRowBreaks(inputs, outputs)).toEqual([
      `key: ${REDACTED}`,
      REDACTED,
      "plain",
      "text",
    ]);
  });

  it("keeps rows whose removals were already made by an earlier pass", () => {
    const rows = [REDACTED, REDACTED, `${REDACTED} and go`];

    expect(extendRemovalsAcrossRowBreaks(rows, rows)).toEqual(rows);
  });

  it.each([
    ["a row that ends in a backtick", "run `", "run `"],
    ["a row that ends in a quote", 'say "', 'say "'],
    ["an empty row", "", ""],
  ])("leaves %s before a removed piece", (_name, before, kept) => {
    const inputs = [before, "IjoyLCJlbmRwb2lu"];

    expect(extendRemovalsAcrossRowBreaks(inputs, [before, REDACTED])[0]).toBe(kept);
  });

  it("leaves a row after a removal when it starts with a quote", () => {
    const inputs = ["token eyJ2IjoyLCJlbmRwb2lu", '"quoted"'];

    expect(extendRemovalsAcrossRowBreaks(inputs, [`token ${REDACTED}`, '"quoted"'])[1]).toBe(
      '"quoted"',
    );
  });
});
