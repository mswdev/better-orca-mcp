import { describe, expect, it } from "vitest";
import { findJsonTextExcess, type JsonTextLimits } from "./json-text-count.js";

const ROOMY: JsonTextLimits = { maxTokens: 100, maxDepth: 10, maxTokensWithLineBreaks: 100 };

/** The limits with one changed. */
function limitsWith(change: Partial<JsonTextLimits>): JsonTextLimits {
  return { ...ROOMY, ...change };
}

describe("findJsonTextExcess", () => {
  it("finds no excess in text within every limit", () => {
    const text = '{"a":[1,2,{"b":"c"}],"d":null}';

    const excess = findJsonTextExcess(text, ROOMY);

    expect(excess).toBeUndefined();
  });

  it("counts each structural token outside strings", () => {
    const text = "[0,0,0]";

    expect(findJsonTextExcess(text, limitsWith({ maxTokens: 4 }))).toBeUndefined();
    expect(findJsonTextExcess(text, limitsWith({ maxTokens: 3 }))).toBe("tokens");
  });

  it("counts nothing inside a string, however much it holds", () => {
    const text = `"${"{[,:]}".repeat(1000)}"`;

    const excess = findJsonTextExcess(text, limitsWith({ maxTokens: 0, maxDepth: 0 }));

    expect(excess).toBeUndefined();
  });

  it("refuses nesting deeper than the limit", () => {
    const text = "[[[]]]";

    expect(findJsonTextExcess(text, limitsWith({ maxDepth: 3 }))).toBeUndefined();
    expect(findJsonTextExcess(text, limitsWith({ maxDepth: 2 }))).toBe("depth");
  });

  it("counts depth over objects and arrays alike, and lowers it as they close", () => {
    const text = '[{"a":[]},{"b":[]}]';

    const excess = findJsonTextExcess(text, limitsWith({ maxDepth: 3 }));

    expect(excess).toBeUndefined();
  });

  it.each([
    ["\\n", '"a\\nb\\nc"'],
    ["\\u000a", '"a\\u000ab\\u000ac"'],
    ["\\u000A", '"a\\u000Ab\\u000Ac"'],
  ])("counts each %s escape in a string as a line break", (_label, text) => {
    expect(findJsonTextExcess(text, limitsWith({ maxTokensWithLineBreaks: 2 }))).toBeUndefined();
    expect(findJsonTextExcess(text, limitsWith({ maxTokensWithLineBreaks: 1 }))).toBe(
      "line breaks",
    );
  });

  it("counts tokens and line breaks together", () => {
    const text = '["\\n","\\n"]';

    expect(findJsonTextExcess(text, limitsWith({ maxTokensWithLineBreaks: 5 }))).toBeUndefined();
    expect(findJsonTextExcess(text, limitsWith({ maxTokensWithLineBreaks: 4 }))).toBe(
      "line breaks",
    );
  });

  it("does not count an escaped backslash before an n as a line break", () => {
    const text = '"\\\\n\\\\n"';

    const excess = findJsonTextExcess(text, limitsWith({ maxTokensWithLineBreaks: 0 }));

    expect(excess).toBeUndefined();
  });

  it.each([
    ["\\r", '"a\\rb"'],
    ["\\t", '"a\\tb"'],
    ["\\u000b", '"a\\u000bb"'],
  ])("does not count a %s escape as a line break", (_label, text) => {
    expect(findJsonTextExcess(text, limitsWith({ maxTokensWithLineBreaks: 0 }))).toBeUndefined();
  });

  it("reads past an escaped quote to the string's real end", () => {
    const text = '["a\\",[,b",[]]';

    expect(findJsonTextExcess(text, limitsWith({ maxTokens: 5 }))).toBeUndefined();
    expect(findJsonTextExcess(text, limitsWith({ maxDepth: 1 }))).toBe("depth");
  });

  it("reads past several escaped quotes in one string", () => {
    const text = '"\\"\\"\\"{"';

    const excess = findJsonTextExcess(text, limitsWith({ maxTokens: 0 }));

    expect(excess).toBeUndefined();
  });

  it("finds a backslash in a later string after strings with none", () => {
    const text = '["a","b","c\\n"]';

    const excess = findJsonTextExcess(text, limitsWith({ maxTokensWithLineBreaks: 4 }));

    expect(excess).toBe("line breaks");
  });

  it("counts a backslash outside any string without losing its place", () => {
    const text = '[\\,"a\\nb"]';

    const excess = findJsonTextExcess(text, limitsWith({ maxTokensWithLineBreaks: 3 }));

    expect(excess).toBe("line breaks");
  });

  it.each([
    ["a string that never closes", '["abc'],
    ["a string that never closes after an escape", '["a\\nb'],
    ["a string ending in a backslash", '["a\\'],
  ])("stops at the end of %s", (_label, text) => {
    expect(findJsonTextExcess(text, ROOMY)).toBeUndefined();
  });

  it("stops at the first limit it breaks", () => {
    const text = `[${"[".repeat(5)}${"0,".repeat(50)}`;

    const excess = findJsonTextExcess(text, limitsWith({ maxDepth: 2, maxTokens: 3 }));

    expect(excess).toBe("depth");
  });
});
