import { describe, expect, it } from "vitest";
import { REDACTED } from "./marker.js";
import { extendRemovalsAcrossRowBreaks, removeSecretsAcrossRowBreaks } from "./row-breaks.js";

const SECRET = "fake-registered-secret";

describe("removeSecretsAcrossRowBreaks", () => {
  it("removes both parts of a secret cut at any point by a row break", () => {
    for (let cut = 1; cut < SECRET.length; cut += 1) {
      const rows = [`before ${SECRET.slice(0, cut)}`, `${SECRET.slice(cut)} after`];

      const result = removeSecretsAcrossRowBreaks(rows, [SECRET]);

      expect(result).toEqual([`before ${REDACTED}`, `${REDACTED} after`]);
    }
  });

  it("removes every part of a secret cut by several row breaks", () => {
    const rows = ["before fake-re", "gistered-", "secret after"];

    expect(removeSecretsAcrossRowBreaks(rows, [SECRET])).toEqual([
      `before ${REDACTED}`,
      REDACTED,
      `${REDACTED} after`,
    ]);
  });

  it("removes each cut match of a secret and leaves a whole one", () => {
    const rows = ["a fake-registered-", `secret b ${SECRET} c fake-regi`, "stered-secret d"];

    expect(removeSecretsAcrossRowBreaks(rows, [SECRET])).toEqual([
      `a ${REDACTED}`,
      `${REDACTED} b ${SECRET} c ${REDACTED}`,
      `${REDACTED} d`,
    ]);
  });

  it("leaves a secret whole in one row to that row's own redaction", () => {
    const rows = [`one ${SECRET}`, "two"];

    expect(removeSecretsAcrossRowBreaks(rows, [SECRET])).toEqual(rows);
  });

  it("leaves rows with no secrets registered", () => {
    expect(removeSecretsAcrossRowBreaks(["fake-regis", "tered-secret"], [])).toEqual([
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
