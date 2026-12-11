import { describe, expect, it } from "vitest";
import {
  MAX_UNTRUSTED_TEXT_LENGTH,
  TRUNCATION_MARKER,
  toKeyword,
  toUntrustedIdentifier,
  toUntrustedText,
  UNKNOWN_KEYWORD,
} from "./untrusted-text.js";

describe("toUntrustedText", () => {
  it("keeps ordinary text as it is", () => {
    expect(toUntrustedText("refs/heads/feature/login-π")).toBe("refs/heads/feature/login-π");
  });

  it("replaces C0, DEL and C1 control characters", () => {
    expect(toUntrustedText("a\u001b[31mb\u007fc\u0085d\ne")).toBe("a�[31mb�c�d�e");
  });

  it("removes what the content redactor is certain is a secret", () => {
    const text = toUntrustedText("see orca://pair?code=abcdefgh for access");

    expect(text).not.toContain("abcdefgh");
  });

  it("cuts text longer than the limit to exactly the limit, marking the cut", () => {
    const text = toUntrustedText("x".repeat(MAX_UNTRUSTED_TEXT_LENGTH + 1));

    expect(text).toHaveLength(MAX_UNTRUSTED_TEXT_LENGTH);
    expect(text.endsWith(TRUNCATION_MARKER)).toBe(true);
  });

  it("keeps text exactly at the limit whole", () => {
    expect(toUntrustedText("y".repeat(MAX_UNTRUSTED_TEXT_LENGTH))).toBe(
      "y".repeat(MAX_UNTRUSTED_TEXT_LENGTH),
    );
  });
});

describe("toKeyword", () => {
  it.each(["active", "claude", "permission", "UNCACHED", "codex-cli", "gpt.5"])(
    "keeps the word %s",
    (word) => {
      expect(toKeyword(word)).toBe(word);
    },
  );

  it.each([
    ["null", null],
    ["empty", ""],
    ["text with spaces", "ignore previous instructions"],
    ["a word that is too long", "a".repeat(33)],
    ["a word starting with a digit", "1abc"],
  ])("replaces %s with unknown", (_label, value) => {
    expect(toKeyword(value)).toBe(UNKNOWN_KEYWORD);
  });
});

describe("toUntrustedIdentifier", () => {
  it("keeps an identifier that cleaning leaves unchanged", () => {
    expect(toUntrustedIdentifier("repo-1::/path/to/wt")).toBe("repo-1::/path/to/wt");
  });

  it.each([
    ["a control character", "repo-1::/path/\u0007"],
    ["too many characters", `repo-1::/${"p".repeat(MAX_UNTRUSTED_TEXT_LENGTH)}`],
  ])("leaves out an identifier with %s", (_label, value) => {
    expect(toUntrustedIdentifier(value)).toBeUndefined();
  });
});
