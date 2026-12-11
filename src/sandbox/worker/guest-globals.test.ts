import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { LeakCheckedQuickJS, runInProcess } from "../../test-support/sandbox/in-process.js";
import {
  CONSOLE_MEMBERS,
  ECMASCRIPT_GLOBALS,
  hasOnlyAllowedGlobals,
  ORCA_MEMBERS,
  SANDBOX_ADDED_GLOBALS,
  SANDBOX_GLOBALS,
} from "./guest-globals.js";

let quickjs: LeakCheckedQuickJS;

beforeAll(async () => {
  quickjs = await LeakCheckedQuickJS.create();
});

afterEach(() => {
  quickjs.assertNoMemoryAllocated();
});

describe("SANDBOX_GLOBALS", () => {
  it("is the standard library and the sandbox's two names, sorted", () => {
    expect(SANDBOX_GLOBALS).toEqual([...ECMASCRIPT_GLOBALS, ...SANDBOX_ADDED_GLOBALS].sort());
  });

  it("holds nothing of the host", () => {
    const hostNames = [
      "require",
      "process",
      "module",
      "fetch",
      "setTimeout",
      "WebAssembly",
      "Atomics",
    ];

    expect(SANDBOX_GLOBALS.filter((name) => hostNames.includes(name))).toEqual([]);
  });
});

describe("hasOnlyAllowedGlobals", () => {
  it("accepts exactly the list, in any order", () => {
    expect(hasOnlyAllowedGlobals([...SANDBOX_GLOBALS].reverse())).toBe(true);
  });

  it("refuses a missing name and an extra one", () => {
    expect(hasOnlyAllowedGlobals(SANDBOX_GLOBALS.slice(1))).toBe(false);
    expect(hasOnlyAllowedGlobals([...SANDBOX_GLOBALS.slice(1), "require"])).toBe(false);
  });
});

describe("the global object a script sees", () => {
  it("holds exactly the listed names, and orca and console hold only their members", async () => {
    const script = `return {
      globals: Reflect.ownKeys(globalThis).map(String).sort(),
      orca: Reflect.ownKeys(orca).map(String).sort(),
      console: Reflect.ownKeys(console).map(String).sort(),
    }`;

    const outcome = await runInProcess(script, { quickjs });

    expect(outcome).toEqual({
      status: "returned",
      result: JSON.stringify({
        globals: SANDBOX_GLOBALS,
        orca: ORCA_MEMBERS,
        console: CONSOLE_MEMBERS,
      }),
    });
  });

  it("cannot have orca or console assigned, deleted or changed", async () => {
    const script = `"use strict";
      const saved = orca;
      const attempts = [
        () => { orca = 1 },
        () => { console = 1 },
        () => { orca.run = () => 1 },
        () => { delete globalThis.orca },
      ];
      const results = attempts.map((attempt) => {
        try { attempt(); return "changed" } catch (error) { return error.name }
      });
      // QuickJS lets defineProperty redefine a global name: only the script's own name changes.
      Object.defineProperty(globalThis, "orca", { value: { describe: () => "not the host" } });
      return [results, Object.isFrozen(saved), await saved.describe("the host")];`;

    const outcome = await runInProcess(script, { quickjs });

    expect(outcome).toEqual({
      status: "returned",
      result: JSON.stringify([Array(4).fill("TypeError"), true, ["the host"]]),
    });
  });
});
