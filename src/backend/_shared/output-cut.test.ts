import { describe, expect, it } from "vitest";
import { cutAtByteLimit, splitAtByteLimit } from "./output-cut.js";

describe("splitAtByteLimit", () => {
  it("keeps text that fits whole", () => {
    expect(splitAtByteLimit("abc", 3)).toEqual({ head: "abc", rest: "" });
  });

  it("never cuts a multi-byte character in two", () => {
    const text = "aé€😀b";

    const pieces = [2, 3, 4, 5, 6, 7, 8].map((limit) => splitAtByteLimit(text, limit));

    for (const { head, rest } of pieces) {
      expect(head + rest).toBe(text);
      expect(head).not.toContain("�");
    }
    expect(pieces[0]).toEqual({ head: "a", rest: "é€😀b" });
    expect(pieces[1]).toEqual({ head: "aé", rest: "€😀b" });
  });
});

describe("cutAtByteLimit", () => {
  it("cuts before a four-byte character that the limit would split", () => {
    const bytes = Buffer.from("ab😀", "utf8");

    expect(cutAtByteLimit(bytes, 5)).toBe(2);
    expect(cutAtByteLimit(bytes, 6)).toBe(6);
  });
});
