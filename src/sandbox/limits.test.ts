import { describe, expect, it } from "vitest";
import {
  MIN_MEMORY_BYTES,
  resolveSandboxLimits,
  SANDBOX_LIMITS,
  SandboxLimitError,
  WASM_PAGE_BYTES,
} from "./limits.js";

describe("resolveSandboxLimits", () => {
  it("gives the defaults when nothing is lowered", () => {
    expect(resolveSandboxLimits()).toEqual(SANDBOX_LIMITS);
  });

  it("lowers a limit", () => {
    expect(resolveSandboxLimits({ wallTimeMs: 1_000, hostCalls: 3 })).toMatchObject({
      wallTimeMs: 1_000,
      hostCalls: 3,
    });
  });

  it.each([
    ["raised", SANDBOX_LIMITS.wallTimeMs + 1],
    ["zero", 0],
    ["negative", -1],
    ["fractional", 1.5],
    ["not a number", Number.NaN],
  ])("refuses a limit %s", (_case, wallTimeMs) => {
    expect(() => resolveSandboxLimits({ wallTimeMs })).toThrow(SandboxLimitError);
  });

  it("names the limit it refuses, never the value", () => {
    expect(() => resolveSandboxLimits({ resultBytes: 10 ** 12 })).toThrow(/resultBytes/);
  });

  it("rounds memory down to whole pages, and never below the engine's starting memory", () => {
    const pages = MIN_MEMORY_BYTES / WASM_PAGE_BYTES;

    expect(
      resolveSandboxLimits({ memoryBytes: (pages + 1) * WASM_PAGE_BYTES + 1 }).memoryBytes,
    ).toBe((pages + 1) * WASM_PAGE_BYTES);
    expect(resolveSandboxLimits({ memoryBytes: 1 }).memoryBytes).toBe(MIN_MEMORY_BYTES);
  });
});
