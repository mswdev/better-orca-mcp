import { describe, expect, it } from "vitest";
import { clientTextSchema, hasRefusedControlCharacter } from "./client-text.js";

describe("hasRefusedControlCharacter", () => {
  it.each([
    ["plain text", "hello", false, false],
    ["a line feed in multi-line text", "a\nb", true, false],
    ["a tab in multi-line text", "a\tb", true, false],
    ["a line feed in single-line text", "a\nb", false, true],
    ["a carriage return in multi-line text", "a\rb", true, true],
    ["an escape", "a\u001b[2Jb", true, true],
    ["DEL", "a\u007fb", true, true],
    ["a C1 control", "a\u009bb", true, true],
    ["an emoji", "ok 👍", false, false],
  ])("%s", (_name, value, allowLineBreaks, refused) => {
    expect(hasRefusedControlCharacter(value, allowLineBreaks)).toBe(refused);
  });
});

describe("clientTextSchema", () => {
  const schema = clientTextSchema({ maxBytes: 8, allowLineBreaks: true });

  it("accepts text within the bound", () => {
    expect(schema.safeParse("ab\ncd").success).toBe(true);
  });

  it.each([
    ["empty text", ""],
    ["white space only", " \n\t"],
    ["too many characters", "123456789"],
    ["too many bytes", "ééééé"],
    ["a carriage return", "a\r"],
  ])("refuses %s", (_name, value) => {
    expect(schema.safeParse(value).success).toBe(false);
  });

  it("names the rule a text breaks", () => {
    const single = clientTextSchema({ maxBytes: 8, allowLineBreaks: false });

    const result = single.safeParse("a\nb");

    expect(result.error?.issues[0]?.message).toBe("must hold no control characters");
  });
});
