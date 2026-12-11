import { describe, expect, it } from "vitest";
import { RunOutput } from "./run-output.js";

describe("RunOutput", () => {
  it("keeps lines in order", () => {
    const output = new RunOutput(100);

    output.add("one", false);
    output.add("two", false);

    expect(output.snapshot()).toEqual({ lines: ["one", "two"], truncated: false });
  });

  it("counts a byte per line, cuts at the budget and keeps nothing after", () => {
    const output = new RunOutput(10);

    output.add("abcd", false);
    output.add("efghij", false);
    output.add("k", false);

    expect(output.snapshot()).toEqual({ lines: ["abcd", "efgh"], truncated: true });
  });

  it("stops at the budget even when every line is empty", () => {
    const output = new RunOutput(3);

    for (let line = 0; line < 10; line += 1) {
      output.add("", false);
    }

    expect(output.snapshot()).toEqual({ lines: ["", "", ""], truncated: true });
  });

  it("keeps nothing after the worker says it cut output", () => {
    const output = new RunOutput(100);

    output.add("abc", true);
    output.add("more", false);

    expect(output.snapshot()).toEqual({ lines: ["abc"], truncated: true });
  });
});
