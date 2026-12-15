import { describe, expect, it } from "vitest";
import { replaceBase64Runs } from "./base64-runs.js";

/** Base64url of `{"page":2,"cursor":"provider-cursor"}`: base64 JSON, 52 characters. */
const JSON_RUN = Buffer.from(JSON.stringify({ page: 2, cursor: "provider-cursor" })).toString(
  "base64url",
);

/** Twelve run characters: the shortest run that is judged. */
const TWELVE = "ABCDEFGHIJKL";

/** What a judge was asked: each run, and whether it was read as base64 JSON. */
type Call = readonly [string, boolean];

/** Runs the scanner with a judge that records each call and replaces every run with `<run>`. */
function scan(row: string): { output: string; calls: Call[] } {
  const calls: Call[] = [];
  const output = replaceBase64Runs(row, (run, isEncodedJson) => {
    calls.push([run, isEncodedJson]);
    return "<run>";
  });
  return { output, calls };
}

describe("replaceBase64Runs", () => {
  it("returns a row with no run of 12 characters as it is, without asking the judge", () => {
    const row = "short words, an ABCDEFGHIJK run of 11, and eyJhbGci too";

    const { output, calls } = scan(row);

    expect(output).toBe(row);
    expect(calls).toEqual([]);
  });

  it("asks the judge about each run of 12 or more, and replaces it with the answer", () => {
    const { output, calls } = scan(`one ${TWELVE} two ${TWELVE}M.`);

    expect(output).toBe("one <run> two <run>.");
    expect(calls).toEqual([
      [TWELVE, false],
      [`${TWELVE}M`, false],
    ]);
  });

  it("keeps a run the judge keeps, and returns the same row when the judge kept them all", () => {
    const row = `see ${TWELVE} and ${JSON_RUN}`;

    const output = replaceBase64Runs(row, (run) => run);

    expect(output).toBe(row);
  });

  it("reads base64 JSON as JSON, with its padding and JWT segments", () => {
    const { output, calls } = scan(`token ${JSON_RUN}==.c2ln.=x. end`);

    expect(output).toBe("token <run>. end");
    expect(calls).toEqual([[`${JSON_RUN}==.c2ln.=x`, true]]);
  });

  it("needs 16 characters after eyJ for base64 JSON, and judges a shorter one as a run", () => {
    const fifteen = `eyJ${"A".repeat(15)}`;
    const sixteen = `eyJ${"A".repeat(16)}`;

    const { calls } = scan(`${fifteen} ${sixteen}`);

    expect(calls).toEqual([
      [fifteen, false],
      [sixteen, true],
    ]);
  });

  it("ends a run at a separator before eyJ, and reads what follows as base64 JSON", () => {
    const { output, calls } = scan(`${TWELVE}-${JSON_RUN}`);

    expect(output).toBe("<run>-<run>");
    expect(calls).toEqual([
      [TWELVE, false],
      [JSON_RUN, true],
    ]);
  });

  it("keeps eyJ after a letter or digit inside the run around it", () => {
    const { calls } = scan(`x${JSON_RUN}`);

    expect(calls).toEqual([[`x${JSON_RUN}`, false]]);
  });

  it("skips a separator before eyJ at the start of a run, and a short run before one", () => {
    const { calls } = scan(`_${JSON_RUN} owr1_${JSON_RUN}`);

    expect(calls).toEqual([
      [JSON_RUN, true],
      [JSON_RUN, true],
    ]);
  });

  it("reads base64 JSON after a percent escape, and leaves the escape's digits out of a run", () => {
    const { calls } = scan(`code%3D${JSON_RUN} next%41${TWELVE} bad%4G${TWELVE}`);

    expect(calls).toEqual([
      [JSON_RUN, true],
      [TWELVE, false],
      [`4G${TWELVE}`, false],
    ]);
  });

  it("finds each separator before eyJ in a row that holds several", () => {
    const { calls } = scan(`${TWELVE}+${JSON_RUN} ${TWELVE}/${JSON_RUN}`);

    expect(calls.map(([, isEncodedJson]) => isEncodedJson)).toEqual([false, true, false, true]);
  });

  it("lets the judge use the scanner on other text while it reads a row", () => {
    const output = replaceBase64Runs(`${TWELVE} ${TWELVE}`, (run) =>
      replaceBase64Runs(`inner ${run}-${JSON_RUN}`, () => "x"),
    );

    expect(output).toBe("inner x-x inner x-x");
  });
});
