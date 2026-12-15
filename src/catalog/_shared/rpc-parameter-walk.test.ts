import { describe, expect, it } from "vitest";
import {
  isJsonObject,
  keysIn,
  MAX_RPC_PARAMS_DEPTH,
  nestsDeeperThan,
  pathSegments,
  replaceAtPath,
  replaceUnderKeys,
  stringsIn,
  valuesAtPath,
} from "./rpc-parameter-walk.js";

/** A value nested `depth` objects deep. */
function nested(depth: number): unknown {
  let value: unknown = "leaf";
  for (let level = 0; level < depth; level += 1) {
    value = { inner: value };
  }
  return value;
}

describe("isJsonObject", () => {
  it("accepts an object and refuses a list, null and a string", () => {
    expect(isJsonObject({})).toBe(true);
    expect(isJsonObject([])).toBe(false);
    expect(isJsonObject(null)).toBe(false);
    expect(isJsonObject("text")).toBe(false);
  });
});

describe("pathSegments", () => {
  it("keeps list and map markers as segments of their own", () => {
    expect(pathSegments("pages[].hosts{}.id")).toEqual(["pages", "[]", "hosts", "{}", "id"]);
  });
});

describe("valuesAtPath", () => {
  it("follows a plain path", () => {
    const params = { target: { create: { connectionId: "conn-1" } } };

    expect(valuesAtPath(params, "target.create.connectionId")).toEqual(["conn-1"]);
  });

  it("reads every item of a list and every value of a map", () => {
    const params = { pages: [{ id: "a" }, { id: "b" }], byKey: { x: { id: "c" } } };

    expect(valuesAtPath(params, "pages[].id")).toEqual(["a", "b"]);
    expect(valuesAtPath(params, "byKey{}.id")).toEqual(["c"]);
  });

  it("looks inside a list it meets where the path names a key", () => {
    const params = { target: [{ hostId: "runtime:a" }, { hostId: "local" }] };

    expect(valuesAtPath(params, "target.hostId")).toEqual(["runtime:a", "local"]);
  });

  it("finds nothing for a missing key, a scalar in the way or a map segment over a scalar", () => {
    expect(valuesAtPath({ a: 1 }, "b")).toEqual([]);
    expect(valuesAtPath({ a: 1 }, "a.b")).toEqual([]);
    expect(valuesAtPath({ a: 1 }, "a{}")).toEqual([]);
  });

  it("reads own keys only, never the prototype", () => {
    const params = JSON.parse('{"__proto__": {"hostId": "runtime:a"}}') as unknown;

    expect(valuesAtPath(params, "__proto__.hostId")).toEqual(["runtime:a"]);
    expect(valuesAtPath({}, "constructor")).toEqual([]);
  });
});

describe("replaceAtPath", () => {
  it("replaces each value a path leads to, through lists and maps, and nothing else", () => {
    const params = { a: [{ b: 1 }, { c: 2 }], m: { x: { k: "v" }, y: { k: "w" } }, k: "kept" };

    const replaced = replaceAtPath(replaceAtPath(params, "a[].b", "R"), "m{}.k", "R");

    expect(replaced).toEqual({
      a: [{ b: "R" }, { c: 2 }],
      m: { x: { k: "R" }, y: { k: "R" } },
      k: "kept",
    });
    expect(params.a[0]).toEqual({ b: 1 });
  });

  it("looks inside a list a key segment meets, and leaves other values alone", () => {
    expect(replaceAtPath({ a: [{ b: 1 }] }, "a.b", "R")).toEqual({ a: [{ b: "R" }] });
    expect(replaceAtPath({ a: "text" }, "a.b", "R")).toEqual({ a: "text" });
    expect(replaceAtPath({ a: 1 }, "z", "R")).toEqual({ a: 1 });
  });

  it("keeps a __proto__ key as an own key", () => {
    const params = JSON.parse('{"__proto__":{"b":1}}') as Record<string, unknown>;

    const replaced = replaceAtPath(params, "__proto__.b", "R") as Record<string, unknown>;

    expect(Object.hasOwn(replaced, "__proto__")).toBe(true);
    expect(Object.getPrototypeOf(replaced)).toBe(Object.prototype);
  });
});

describe("replaceUnderKeys", () => {
  it("replaces the whole value under every picked key, at any depth and inside lists", () => {
    const value = { token: { a: 1 }, list: [{ token: "t", keep: "k" }], keep: "k" };

    const replaced = replaceUnderKeys(value, (key) => key === "token", "R");

    expect(replaced).toEqual({ token: "R", list: [{ token: "R", keep: "k" }], keep: "k" });
  });
});

describe("stringsIn", () => {
  it("collects strings at any depth, inside lists and objects", () => {
    expect(stringsIn({ a: ["x", { b: "y" }], c: 1, d: null })).toEqual(["x", "y"]);
  });
});

describe("keysIn", () => {
  it("lists every key at any depth, inside lists", () => {
    const keys = keysIn({ a: [{ b: 1 }], c: { d: 2 } }).map((key) => key.name);

    expect(keys).toEqual(["a", "c", "b", "d"]);
  });
});

describe("nestsDeeperThan", () => {
  it("accepts parameters at the limit and refuses one level more", () => {
    expect(nestsDeeperThan(nested(MAX_RPC_PARAMS_DEPTH))).toBe(false);
    expect(nestsDeeperThan(nested(MAX_RPC_PARAMS_DEPTH + 1))).toBe(true);
  });

  it("counts lists as levels and treats empty containers as flat", () => {
    expect(nestsDeeperThan([[1]], 1)).toBe(true);
    expect(nestsDeeperThan({ a: [] }, 1)).toBe(false);
  });
});
