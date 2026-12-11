import { describe, expect, it } from "vitest";
import { isStreamingMethod } from "./streaming-methods.js";

describe("isStreamingMethod", () => {
  it("is true for methods Orca's registry marks as streaming", () => {
    expect(isStreamingMethod("terminal.subscribe")).toBe(true);
  });

  it("is false for single-reply and unknown methods", () => {
    expect(isStreamingMethod("status.get")).toBe(false);
    expect(isStreamingMethod("no.such.method")).toBe(false);
  });
});
