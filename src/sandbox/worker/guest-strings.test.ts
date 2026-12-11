import { describe, expect, it } from "vitest";
import { crashCause, limitInDescription } from "./guest-strings.js";

describe("limitInDescription", () => {
  it.each([
    ["InternalError: out of memory", "memory"],
    ["InternalError: stack overflow", "stack"],
    ["SyntaxError: stack overflow", "stack"],
    ["TypeError: boom", undefined],
    ["Error: out of memory, said the script", undefined],
  ])("reads %j as %j", (description, limit) => {
    expect(limitInDescription(description)).toBe(limit);
  });
});

describe("crashCause", () => {
  it("names the thread's own stack for a RangeError", () => {
    expect(crashCause(new RangeError("Maximum call stack size exceeded"))).toBe("stack");
  });

  it("names the engine for anything else", () => {
    expect(crashCause(new Error("Aborted"))).toBe("engine");
    expect(crashCause("not an error")).toBe("engine");
  });
});
