import { describe, expect, it } from "vitest";
import {
  limitStrings,
  limitStructure,
  MAX_AUDIT_ARRAY_ITEMS,
  MAX_AUDIT_DEPTH,
  MAX_AUDIT_OBJECT_KEYS,
  MAX_AUDIT_STRING_LENGTH,
  MORE_KEYS_KEY,
  TOO_DEEP_MARKER,
} from "./bounded-value.js";

/** An object nested `levels` deep, with a string at the bottom. */
function nest(levels: number): unknown {
  let value: unknown = "bottom";
  for (let level = 0; level < levels; level += 1) {
    value = { inner: value };
  }
  return value;
}

describe("limitStructure", () => {
  it.each([null, undefined, 1, true, "text"])("leaves %s as it is", (value) => {
    expect(limitStructure(value)).toBe(value);
  });

  it("keeps a small value whole", () => {
    const value = { positionals: ["a", "b"], flags: { json: true, depth: { more: 1 } } };

    expect(limitStructure(value)).toEqual(value);
  });

  it("cuts a long array and counts what it cut", () => {
    const value = Array.from({ length: MAX_AUDIT_ARRAY_ITEMS + 3 }, (_, index) => index);

    const limited = limitStructure(value) as unknown[];

    expect(limited).toHaveLength(MAX_AUDIT_ARRAY_ITEMS + 1);
    expect(limited.at(-1)).toBe("[3 more items]");
  });

  it("cuts an object with many keys and counts what it cut", () => {
    const value = Object.fromEntries(
      Array.from({ length: MAX_AUDIT_OBJECT_KEYS + 2 }, (_, index) => [`key${index}`, index]),
    );

    const limited = limitStructure(value) as Record<string, unknown>;

    expect(Object.keys(limited)).toHaveLength(MAX_AUDIT_OBJECT_KEYS + 1);
    expect(limited[MORE_KEYS_KEY]).toBe(2);
  });

  it("replaces containers nested too deeply", () => {
    const limited = JSON.stringify(limitStructure(nest(MAX_AUDIT_DEPTH + 2)));

    expect(limited).toContain(TOO_DEEP_MARKER);
    expect(limited).not.toContain("bottom");
  });

  it("keeps nesting up to the limit", () => {
    const value = nest(MAX_AUDIT_DEPTH);

    expect(limitStructure(value)).toEqual(value);
  });
});

describe("limitStrings", () => {
  it("cuts a long string and says how much it cut", () => {
    const text = "x".repeat(MAX_AUDIT_STRING_LENGTH + 10);

    const limited = limitStrings(text);

    expect(limited).toBe(`${"x".repeat(MAX_AUDIT_STRING_LENGTH)}…[10 more characters]`);
  });

  it("keeps a string at the limit whole", () => {
    const text = "x".repeat(MAX_AUDIT_STRING_LENGTH);

    expect(limitStrings(text)).toBe(text);
  });

  it("cuts strings and keys inside arrays and objects", () => {
    const long = "y".repeat(MAX_AUDIT_STRING_LENGTH + 1);

    const limited = limitStrings({ [long]: [long, 1, null] });

    const cut = `${"y".repeat(MAX_AUDIT_STRING_LENGTH)}…[1 more characters]`;
    expect(limited).toEqual({ [cut]: [cut, 1, null] });
  });

  it.each([null, 3, false])("leaves %s as it is", (value) => {
    expect(limitStrings(value)).toBe(value);
  });
});
