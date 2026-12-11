import { describe, expect, it } from "vitest";
import { cutToBytes, readJsonText, toValidText, writeJsonText } from "./json-data.js";

const ROOMY = { maxBytes: 1_000, maxDepth: 10 };

/** An array nested `depth` levels deep. */
function nested(depth: number): unknown {
  let value: unknown = 0;
  for (let level = 0; level < depth; level += 1) {
    value = [value];
  }
  return value;
}

describe("readJsonText", () => {
  it("reads JSON as plain data", () => {
    expect(readJsonText('{"a":[1,"x",true,null]}', ROOMY)).toEqual({
      ok: true,
      value: { a: [1, "x", true, null] },
    });
  });

  it("measures size in UTF-8 bytes", () => {
    const text = JSON.stringify("é".repeat(5));

    expect(readJsonText(text, { maxBytes: 11, maxDepth: 1 })).toEqual({
      ok: false,
      problem: "too_large",
    });
    expect(readJsonText(text, { maxBytes: 12, maxDepth: 1 }).ok).toBe(true);
  });

  it("refuses text that is not JSON", () => {
    expect(readJsonText("{", ROOMY)).toEqual({ ok: false, problem: "not_data" });
  });

  it("allows nesting up to the depth and refuses one level more", () => {
    expect(readJsonText(JSON.stringify(nested(3)), { maxBytes: 100, maxDepth: 3 }).ok).toBe(true);
    expect(readJsonText(JSON.stringify(nested(4)), { maxBytes: 100, maxDepth: 3 })).toEqual({
      ok: false,
      problem: "too_deep",
    });
  });

  it("replaces lone surrogates in strings and keys", () => {
    const read = readJsonText('{"\\ud800k":"a\\udc00b\\ud83d\\ude00"}', ROOMY);

    expect(read).toEqual({ ok: true, value: { "\uFFFDk": "a\uFFFDb\u{1F600}" } });
  });

  it("keeps a __proto__ key as an ordinary property", () => {
    const read = readJsonText('{"__proto__":{"polluted":true}}', ROOMY);

    const value = (read.ok ? read.value : {}) as Record<string, unknown>;
    expect(Object.getPrototypeOf(value)).toBe(Object.prototype);
    expect(Object.keys(value)).toEqual(["__proto__"]);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });
});

describe("writeJsonText", () => {
  it("writes data, dropping what JSON cannot hold", () => {
    expect(writeJsonText({ a: 1, f: () => 1, u: undefined }, ROOMY)).toEqual({
      ok: true,
      text: '{"a":1}',
    });
  });

  it("writes a value with nothing JSON can hold as null", () => {
    expect(writeJsonText(undefined, ROOMY)).toEqual({ ok: true, text: "null" });
  });

  it("refuses a cycle and a BigInt", () => {
    const cycle: Record<string, unknown> = {};
    cycle.self = cycle;

    expect(writeJsonText(cycle, ROOMY)).toEqual({ ok: false, problem: "not_data" });
    expect(writeJsonText(BigInt(1), ROOMY)).toEqual({ ok: false, problem: "not_data" });
  });

  it("refuses a value too large or too deep", () => {
    expect(writeJsonText("x".repeat(2_000), ROOMY)).toEqual({ ok: false, problem: "too_large" });
    expect(writeJsonText(nested(11), ROOMY)).toEqual({ ok: false, problem: "too_deep" });
  });

  it("writes only valid text", () => {
    expect(writeJsonText("a\ud800", ROOMY)).toEqual({ ok: true, text: '"a\uFFFD"' });
  });
});

describe("cutToBytes", () => {
  it("keeps text that fits", () => {
    expect(cutToBytes("héllo", 6)).toEqual({ text: "héllo", truncated: false });
  });

  it("cuts at a character boundary, never inside a character", () => {
    expect(cutToBytes("héllo", 2)).toEqual({ text: "h", truncated: true });
    expect(cutToBytes("a\u{1F600}b", 4)).toEqual({ text: "a", truncated: true });
  });

  it("keeps nothing with no budget", () => {
    expect(cutToBytes("abc", 0)).toEqual({ text: "", truncated: true });
    expect(cutToBytes("abc", -1)).toEqual({ text: "", truncated: true });
  });
});

describe("toValidText", () => {
  it("leaves valid text alone and replaces lone surrogates", () => {
    expect(toValidText("ok \u{1F600}")).toBe("ok \u{1F600}");
    expect(toValidText("\udc00\ud800")).toBe("\uFFFD\uFFFD");
  });
});
