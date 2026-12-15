import { describe, expect, it } from "vitest";
import {
  hasRefusedControlCharacter,
  isGiven,
  optionalTargetArgument,
  optionalWordsArgument,
  requiredWordsArgument,
} from "./prompt-arguments.js";

const ONE_LINE = { maxBytes: 8, allowLineBreaks: false };
const MULTI_LINE = { maxBytes: 8, allowLineBreaks: true };

/** The messages of a failed parse, joined: what the SDK puts in its -32602 error. */
function refusalOf(result: { success: boolean; error?: { issues: { message: string }[] } }) {
  return result.error?.issues.map((issue) => issue.message).join(" ") ?? "";
}

describe("hasRefusedControlCharacter", () => {
  it.each([
    ["plain text", "use the blue one", false, false],
    ["a line feed in one-line text", "a\nb", false, true],
    ["a line feed and a tab in multi-line text", "a\n\tb", true, false],
    ["a carriage return in multi-line text", "a\rb", true, true],
    ["an escape character", "a\u001bb", true, true],
    ["DEL", "a\u007fb", true, true],
    ["a C1 control character", "a\u0085b", true, true],
    ["a line separator in one-line text", "a\u2028b", false, true],
    ["a line separator in multi-line text", "a\u2028b", true, true],
    ["a paragraph separator in one-line text", "a\u2029b", false, true],
    ["a paragraph separator in multi-line text", "a\u2029b", true, true],
    ["a character just past C1", "a b", false, false],
  ])("%s", (_case, value, allowLineBreaks, expected) => {
    expect(hasRefusedControlCharacter(value, allowLineBreaks)).toBe(expected);
  });
});

describe("isGiven", () => {
  it.each([
    [undefined, false],
    ["", false],
    [" \t", false],
    ["x", true],
  ])("%j is given: %s", (value, expected) => {
    expect(isGiven(value)).toBe(expected);
  });
});

describe("optionalTargetArgument", () => {
  const schema = optionalTargetArgument("The target.");

  it.each([undefined, "", "harness", "lab-2.example"])("accepts %j", (value) => {
    expect(schema.safeParse(value).success).toBe(true);
  });

  it.each(["Harness", "-lab", "a b", "x".repeat(64)])(
    "refuses %j by the rule, not the value",
    (value) => {
      const result = schema.safeParse(value);

      expect(result.success).toBe(false);
      expect(refusalOf(result)).not.toContain(value);
    },
  );

  it("keeps its description for prompts/list", () => {
    expect(schema.description).toBe("The target.");
  });
});

describe("requiredWordsArgument", () => {
  const schema = requiredWordsArgument(ONE_LINE, "The topic.");

  it("accepts text within the rules", () => {
    expect(schema.parse("abc")).toBe("abc");
  });

  it.each([
    ["blank", " ", "Must not be blank."],
    ["over the byte bound", "ééééé", "At most 8 bytes."],
    [
      "a line break in one-line text",
      "a\nb",
      "One line, with no control characters or Unicode line or paragraph separators.",
    ],
    [
      "a line separator in one-line text",
      "a\u2028b",
      "One line, with no control characters or Unicode line or paragraph separators.",
    ],
  ])("refuses text %s", (_case, value, message) => {
    expect(refusalOf(schema.safeParse(value))).toContain(message);
  });

  it("allows line breaks where the rules do, and still refuses other controls", () => {
    const multiLine = requiredWordsArgument(MULTI_LINE, "The task.");

    expect(multiLine.safeParse("a\nb").success).toBe(true);
    expect(refusalOf(multiLine.safeParse("a\rb"))).toContain(
      "No control characters but line feed and tab, and no Unicode line or paragraph separators.",
    );
    expect(multiLine.safeParse("a\u2029b").success).toBe(false);
  });
});

describe("optionalWordsArgument", () => {
  const schema = optionalWordsArgument(ONE_LINE, "The repository.");

  it.each([undefined, "", "web-app"])("accepts %j", (value) => {
    expect(schema.safeParse(value).success).toBe(true);
  });

  it("refuses text over the bound", () => {
    expect(schema.safeParse("x".repeat(9)).success).toBe(false);
  });

  it("keeps its description for prompts/list", () => {
    expect(schema.description).toBe("The repository.");
  });
});
