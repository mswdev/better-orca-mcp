import { describe, expect, it } from "vitest";
import { capTier, isTier, TIERS, TRANSPORT_MODES } from "./tier.js";

describe("TIERS", () => {
  it("is exactly the four tiers, lowest first", () => {
    expect(TIERS).toEqual(["observe", "message", "full-confirm", "full"]);
  });

  it("pairs with the two transport modes", () => {
    expect(TRANSPORT_MODES).toEqual(["stdio", "http"]);
  });
});

describe("isTier", () => {
  it("recognises tiers", () => {
    expect(isTier("full-confirm")).toBe(true);
    expect(isTier("admin")).toBe(false);
  });
});

describe("capTier", () => {
  it.each([
    ["full", "message", "message"],
    ["observe", "full", "observe"],
    ["full-confirm", "full-confirm", "full-confirm"],
    ["full", "full-confirm", "full-confirm"],
  ] as const)("caps %s at %s to %s", (requested, ceiling, expected) => {
    expect(capTier(requested, ceiling)).toBe(expected);
  });
});
