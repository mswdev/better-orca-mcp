import { describe, expect, it } from "vitest";
import { parseCommaList } from "./env-fields.js";

describe("parseCommaList", () => {
  it("returns undefined when unset", () => {
    expect(parseCommaList(undefined)).toBeUndefined();
  });

  it("trims entries and drops empty ones", () => {
    expect(parseCommaList(" a , ,b,")).toEqual(["a", "b"]);
  });

  it("returns undefined when only separators and whitespace remain", () => {
    expect(parseCommaList(" , ,")).toBeUndefined();
  });
});
