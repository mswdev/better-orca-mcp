import { describe, expect, it } from "vitest";
import { getCliCatalog } from "../cli-catalog.js";
import evaluation from "./search-eval.json" with { type: "json" };

/** The fewest requests the evaluation holds. */
const MIN_CASES = 50;

const catalog = getCliCatalog();

/** True when a name is a canonical command or a pre-parser entry point at the pin. */
function isKnownName(name: string): boolean {
  return (
    catalog.findCommand(name)?.name === name || catalog.findPreParserEntryPoint(name) !== undefined
  );
}

describe("the search evaluation fixture", () => {
  it("holds enough distinct plain-language requests", () => {
    const requests = evaluation.cases.map((entry) => entry.request);

    expect(requests.length).toBeGreaterThanOrEqual(MIN_CASES);
    expect(new Set(requests).size).toBe(requests.length);
  });

  it("expects only canonical commands at the pin", () => {
    const unknown = evaluation.cases.flatMap((entry) =>
      entry.expected.filter((name) => !isKnownName(name)),
    );

    expect(unknown).toEqual([]);
  });
});
