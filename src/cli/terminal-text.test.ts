import { describe, expect, it } from "vitest";
import { printable } from "./terminal-text.js";

describe("printable", () => {
  it("keeps ordinary text, including non-ASCII", () => {
    expect(printable("harness: healthy, Orca 1.4.302 é€😀")).toBe(
      "harness: healthy, Orca 1.4.302 é€😀",
    );
  });

  it("escapes C0, DEL and C1 control characters", () => {
    expect(printable("a\u001b[2Jb\u0007c\u007fd\u009be\nf")).toBe(
      "a\\u001b[2Jb\\u0007c\\u007fd\\u009be\\u000af",
    );
  });

  it("escapes the Unicode line and paragraph separators", () => {
    expect(printable("one\u2028two\u2029three")).toBe("one\\u2028two\\u2029three");
  });
});
