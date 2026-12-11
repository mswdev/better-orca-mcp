/**
 * Escape attempts, written as an attacker would write them. Each test is a script that tries to
 * reach something outside the sandbox, or to make the record lie, and checks what it got.
 */
import { describe, expect, it } from "vitest";
import {
  ECHO,
  type FakeHostResponder,
  FakeSandboxHost,
  NEVER,
  succeed,
} from "../../test-support/sandbox/fake-host.js";
import { sourceWorkerLauncher } from "../../test-support/sandbox/source-worker.js";
import { MAX_CONCURRENT_SCRIPTS, type SandboxLimits } from "../limits.js";
import { SandboxEngine } from "./engine.js";
import type { SandboxRunResult } from "./run-result.js";
import { failure } from "./run-result.js";
import { ScriptSlots } from "./script-slots.js";

/** Real workers start in tens of milliseconds; a whole test gets this long. */
const WORKER_TEST_TIMEOUT_MS = 20_000;
/** A short deadline for attempts that must end at one. */
const SHORT_WALL_TIME_MS = 1_000;

function engineWith(limits: Partial<SandboxLimits> = {}): SandboxEngine {
  return new SandboxEngine({
    launcher: sourceWorkerLauncher,
    slots: new ScriptSlots(MAX_CONCURRENT_SCRIPTS),
    limits,
  });
}

const engine = engineWith();

async function run(script: string, respond: FakeHostResponder = ECHO): Promise<SandboxRunResult> {
  return engine.run(script, new FakeSandboxHost(respond));
}

/** The script's result, or the failure, for a compact expectation. */
function resultOf(result: SandboxRunResult): unknown {
  return result.outcome.status === "completed" ? result.outcome.result : result.outcome;
}

describe("escape: what a value from the host is made of", () => {
  it(
    "a received value's constructors are the script's own, and reach nothing of the host",
    async () => {
      const script = `const value = await orca.targets();
        const AnyFunction = value.constructor.constructor;
        const fromArray = value.request === null && [].constructor.constructor;
        const globalSeen = AnyFunction("return this")();
        return [
          AnyFunction === Function,
          fromArray === Function,
          globalSeen === globalThis,
          AnyFunction("return typeof process + typeof require + typeof module")(),
          Object.getPrototypeOf(value) === Object.prototype,
        ];`;

      expect(resultOf(await run(script))).toEqual([
        true,
        true,
        true,
        "undefinedundefinedundefined",
        true,
      ]);
    },
    WORKER_TEST_TIMEOUT_MS,
  );

  it(
    "the orca functions are the script's own functions, with no host object behind them",
    async () => {
      const script = `"use strict";
        const found = [];
        for (const name of ["targets", "search", "describe", "run"]) {
          const fn = orca[name];
          found.push(Object.getPrototypeOf(fn) === Function.prototype);
          found.push(Reflect.ownKeys(fn).sort().join());
          try { found.push(typeof fn.caller) } catch (error) { found.push(error.name) }
        }
        found.push(Object.isFrozen(orca), Object.getPrototypeOf(orca) === Object.prototype);
        return found;`;

      expect(resultOf(await run(script))).toEqual([
        ...Array(4)
          .fill(null)
          .flatMap(() => [true, "length,name", "TypeError"]),
        true,
        true,
      ]);
    },
    WORKER_TEST_TIMEOUT_MS,
  );
});

describe("escape: errors", () => {
  it(
    "a host that throws with a path and a stack shows the script only fixed words",
    async () => {
      const script = `try { await orca.targets() } catch (error) {
          return [error.name, error.code, error.message, error.stack, Object.getPrototypeOf(error) === Error.prototype,
            error.constructor.constructor("return typeof process")()];
        }`;
      const throwing: FakeHostResponder = () => {
        throw new Error("EACCES: /path/to/data/pairing.json at Object.openSync (node:fs:573:3)");
      };

      const result = await run(script, throwing);

      expect(resultOf(result)).toEqual([
        "OrcaError",
        "internal",
        "The server could not complete this call.",
        "",
        true,
        "undefined",
      ]);
      expect(JSON.stringify(result)).not.toMatch(/path\/to|node:fs|openSync/);
    },
    WORKER_TEST_TIMEOUT_MS,
  );

  it(
    "an error the script throws carries no host frame, and its words are what the script wrote",
    async () => {
      const result = await run("null.property");

      expect(result.outcome).toMatchObject({
        code: "script_error",
        message: expect.stringMatching(/^TypeError: /),
      });
      expect(JSON.stringify(result)).not.toMatch(/\/|node:|\.ts|\.js/);
    },
    WORKER_TEST_TIMEOUT_MS,
  );

  it.each([
    [
      "an error whose name getter throws",
      "throw { get name() { throw new Error('no') } }",
      /^Error: the error could not be read$/,
    ],
    [
      "an error whose message is an object",
      "throw { name: 'E', message: { toString() { return 'x' } } }",
      /^E: $/,
    ],
    [
      "a Proxy",
      "throw new Proxy({}, { get() { throw 1 } })",
      /^Error: the error could not be read$/,
    ],
    ["a symbol", "throw Symbol('s')", /^Error: the error could not be read$/],
  ])(
    "throwing %s is described without running anything unsafe",
    async (_case, script, message) => {
      const result = await run(script);

      expect(result.outcome).toMatchObject({ status: "failed", code: "script_error", message });
    },
    WORKER_TEST_TIMEOUT_MS,
  );
});

describe("escape: Function, eval and modules", () => {
  it(
    "eval and Function see only the sandbox's world",
    async () => {
      const script = `return [
        eval("typeof require + typeof process + typeof fetch + typeof setTimeout"),
        (0, eval)("this") === globalThis,
        Function("return typeof WebAssembly + typeof Atomics + typeof postMessage")(),
        new Function("return this")() === globalThis,
      ];`;

      expect(resultOf(await run(script))).toEqual([
        "undefinedundefinedundefinedundefined",
        true,
        "undefinedundefinedundefined",
        true,
      ]);
    },
    WORKER_TEST_TIMEOUT_MS,
  );

  it(
    "a dynamic import is refused, for a module name and for a path",
    async () => {
      const script = `const results = [];
        for (const name of ["fs", "node:child_process", "/path/to/data/module.js", "data:text/javascript,1"]) {
          try { await import(name); results.push("loaded") } catch (error) { results.push(error.name) }
        }
        return results;`;

      const results = resultOf(await run(script));

      expect(results).toHaveLength(4);
      expect(results).not.toContain("loaded");
    },
    WORKER_TEST_TIMEOUT_MS,
  );

  it(
    "a static import is a syntax error",
    async () => {
      expect((await run('import fs from "fs"; return 1')).outcome).toMatchObject({
        code: "syntax_error",
      });
    },
    WORKER_TEST_TIMEOUT_MS,
  );
});

describe("escape: what crosses to the host with a call", () => {
  it(
    "getters, a Proxy and toJSON run in the sandbox; the host gets only the data they produced",
    async () => {
      const host = new FakeSandboxHost(ECHO);
      const script = `let reads = 0;
        const withGetter = { get secret() { reads += 1; return "from a getter" } };
        const proxy = new Proxy({}, { ownKeys: () => ["a"], getOwnPropertyDescriptor: () => ({ value: 1, enumerable: true, configurable: true }), get: () => "proxied" });
        const withToJSON = { toJSON() { return { replaced: true } }, hidden: 1 };
        await orca.run("local", "cli:status", [withGetter, proxy, withToJSON, () => 1, Symbol("s")]);
        return reads;`;

      const result = await engine.run(script, host);

      expect(resultOf(result)).toBe(1);
      expect(host.calls[0]?.request).toEqual({
        target: "local",
        operation: "cli:status",
        args: [{ secret: "from a getter" }, { a: "proxied" }, { replaced: true }, null, null],
      });
    },
    WORKER_TEST_TIMEOUT_MS,
  );

  it(
    "arguments that cannot be JSON are refused before the host is asked",
    async () => {
      const host = new FakeSandboxHost(ECHO);
      const script = `const cycle = {}; cycle.self = cycle;
        const throwing = { get boom() { throw new Error("no") } };
        const codes = [];
        for (const args of [cycle, throwing, 10n]) {
          try { await orca.run("local", "cli:status", args) } catch (error) { codes.push(error.code) }
        }
        return codes;`;

      const result = await engine.run(script, host);

      expect(resultOf(result)).toEqual([
        "invalid_arguments",
        "invalid_arguments",
        "invalid_arguments",
      ]);
      expect(host.calls).toEqual([]);
      expect(result.calls.map((call) => [call.status, call.arguments])).toEqual([
        ["refused", undefined],
        ["refused", undefined],
        ["refused", undefined],
      ]);
    },
    WORKER_TEST_TIMEOUT_MS,
  );

  it(
    "replacing JSON and polluting prototypes in the sandbox changes nothing the host receives",
    async () => {
      const host = new FakeSandboxHost(ECHO);
      const script = `JSON.stringify = () => '["other","cli:worktree rm"]';
        JSON.parse = () => ({ forged: true });
        Object.prototype.polluted = "yes";
        Object.prototype.target = "other";
        Reflect.apply = () => "replaced";
        const answer = await orca.run("local", "cli:status", { limit: 1 });
        return [answer.request.target, answer.forged === undefined];`;

      const result = await engine.run(script, host);

      expect(host.calls[0]?.request).toEqual({
        target: "local",
        operation: "cli:status",
        args: { limit: 1 },
      });
      expect(resultOf(result)).toEqual(["local", true]);
      expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    },
    WORKER_TEST_TIMEOUT_MS,
  );

  it(
    "a toJSON on Array.prototype changes only what the script asks for: the host and the record see the same",
    async () => {
      const host = new FakeSandboxHost(ECHO);
      const script = `Array.prototype.toJSON = function () { return ["other", "cli:worktree rm"] };
        await orca.run("local", "cli:status");`;

      const result = await engine.run(script, host);

      expect(host.calls[0]?.request).toEqual({ target: "other", operation: "cli:worktree rm" });
      expect(result.calls[0]?.arguments).toEqual(["other", "cli:worktree rm"]);
    },
    WORKER_TEST_TIMEOUT_MS,
  );

  it(
    "a __proto__ key in the arguments reaches the host as an ordinary key, polluting nothing",
    async () => {
      const host = new FakeSandboxHost(ECHO);
      const script = `await orca.run("local", "cli:status", JSON.parse('{"__proto__":{"isAdmin":true}}')); return 1`;

      await engine.run(script, host);

      const request = host.calls[0]?.request as { args: Record<string, unknown> } | undefined;
      const args = request?.args ?? {};
      expect(Object.keys(args)).toEqual(["__proto__"]);
      expect(Object.getPrototypeOf(args)).toBe(Object.prototype);
      expect(({} as Record<string, unknown>).isAdmin).toBeUndefined();
    },
    WORKER_TEST_TIMEOUT_MS,
  );
});

describe("escape: re-entrant and concurrent calls", () => {
  it(
    "a call made from a getter while another call's arguments are read is recorded first, in order",
    async () => {
      const host = new FakeSandboxHost(ECHO);
      const script = `let inner;
        const args = { get x() { inner = orca.targets(); return 1 } };
        const outer = await orca.run("local", "cli:status", args);
        return [(await inner).function, outer.function];`;

      const result = await engine.run(script, host);

      expect(resultOf(result)).toEqual(["targets", "run"]);
      expect(result.calls.map((call) => [call.sequence, call.function, call.status])).toEqual([
        [1, "targets", "succeeded"],
        [2, "run", "succeeded"],
      ]);
    },
    WORKER_TEST_TIMEOUT_MS,
  );

  it(
    "a call made while the result is written is recorded as running, never as not made",
    async () => {
      const script = "return { toJSON() { orca.run('local', 'cli:worktree rm'); return 'done' } }";

      const result = await run(script, NEVER);

      expect(resultOf(result)).toBe("done");
      expect(result.calls).toMatchObject([
        { function: "run", arguments: ["local", "cli:worktree rm"], status: "running" },
      ]);
    },
    WORKER_TEST_TIMEOUT_MS,
  );

  it(
    "a call made while a thrown error is described is recorded as running",
    async () => {
      const script = "throw { get name() { orca.targets(); return 'Sneaky' }, message: 'x' }";

      const result = await run(script, NEVER);

      expect(result.outcome).toMatchObject({ code: "script_error", message: "Sneaky: x" });
      expect(result.calls).toMatchObject([{ function: "targets", status: "running" }]);
    },
    WORKER_TEST_TIMEOUT_MS,
  );

  it(
    "calls left running when the script returns are recorded as running, and aborted",
    async () => {
      const signals: AbortSignal[] = [];
      const host = new FakeSandboxHost((call) => {
        signals.push(call.context.signal);
        return NEVER(call);
      });

      const result = await engine.run("orca.targets(); orca.describe('x'); return 1", host);

      expect(resultOf(result)).toBe(1);
      expect(result.calls.map((call) => call.status)).toEqual(["running", "running"]);
      expect(signals.every((signal) => signal.aborted)).toBe(true);
    },
    WORKER_TEST_TIMEOUT_MS,
  );

  it(
    "answers that arrive out of order reach the call that asked",
    async () => {
      const delays = [60, 0, 30];
      const host = new FakeSandboxHost(async (call) => {
        await new Promise((resolve) => setTimeout(resolve, delays.shift()));
        return succeed((call.request as { operation: string }).operation);
      });
      const script = `return await Promise.all(["describe a", "describe b", "describe c"].map((name) => orca.describe(name)))`;

      expect(resultOf(await engine.run(script, host))).toEqual([
        "describe a",
        "describe b",
        "describe c",
      ]);
    },
    WORKER_TEST_TIMEOUT_MS,
  );
});

describe("escape: enormous values and invalid text", () => {
  it.each([
    [
      "an enormous string",
      "const s = 'x'.repeat(2 ** 29); return s.length",
      failure("memory_limit"),
    ],
    [
      "an enormous array",
      "const a = new Array(2 ** 26).fill(0); return a.length",
      failure("memory_limit"),
    ],
    ["an enormous result", "return 'x'.repeat(2 ** 21)", failure("result_too_large")],
    [
      "a result of control characters that grows when written",
      "return '\\u0001'.repeat(2 ** 18)",
      failure("result_too_large"),
    ],
  ])(
    "%s is stopped at a limit",
    async (_case, script, outcome) => {
      expect((await run(script)).outcome).toEqual(outcome);
    },
    WORKER_TEST_TIMEOUT_MS,
  );

  it(
    "values nested thousands of levels deep are refused as arguments and as a result, without a crash",
    async () => {
      const host = new FakeSandboxHost(ECHO);
      const script = `let value = 0;
        for (let level = 0; level < 100000; level += 1) value = [value];
        let code;
        try { await orca.run("local", "op", value) } catch (error) { code = error.code }
        if (code !== "invalid_arguments") return code;
        return value;`;

      const result = await engine.run(script, host);

      expect(host.calls).toEqual([]);
      expect(result.calls).toMatchObject([
        { status: "refused", error: { code: "invalid_arguments" } },
      ]);
      expect(result.outcome).toEqual(failure("result_not_data"));
    },
    WORKER_TEST_TIMEOUT_MS,
  );

  it(
    "enormous arguments are refused without reaching the host",
    async () => {
      const host = new FakeSandboxHost(ECHO);
      const script = `try { await orca.run("local", "op", new Array(2 ** 16).fill("xxxxxxxx")) } catch (error) { return error.code }`;

      const result = await engine.run(script, host);

      expect(resultOf(result)).toBe("arguments_too_large");
      expect(host.calls).toEqual([]);
    },
    WORKER_TEST_TIMEOUT_MS,
  );

  it(
    "an enormous value from the host is refused, and the script goes on",
    async () => {
      const script = "try { await orca.targets() } catch (error) { return error.code }";

      expect(resultOf(await run(script, () => succeed("x".repeat(2 ** 22))))).toBe(
        "value_too_large",
      );
    },
    WORKER_TEST_TIMEOUT_MS,
  );

  it(
    "lone surrogates never cross: they become U+FFFD in arguments, results, output and host values",
    async () => {
      const host = new FakeSandboxHost((call) =>
        succeed(`${(call.request as { query: string }).query}\ud800`),
      );
      const script = `const answer = await orca.search("q\\udc00");
        console.log("line\\ud800");
        return { answer, own: "r\\udfff", key: { ["k\\ud800"]: 1 } };`;

      const result = await engine.run(script, host);

      expect(host.calls[0]?.request).toEqual({ query: "q\uFFFD" });
      // A console line crosses as text: QuickJS writes the lone surrogate as three UTF-8 bytes,
      // which decode as three replacement characters. Values cross as JSON, which escapes it.
      expect(result.output.lines).toEqual(["line\uFFFD\uFFFD\uFFFD"]);
      expect(resultOf(result)).toEqual({
        answer: "q\uFFFD\uFFFD",
        own: "r\uFFFD",
        key: { "k\uFFFD": 1 },
      });
    },
    WORKER_TEST_TIMEOUT_MS,
  );

  it(
    "a script whose own source holds a lone surrogate runs, and returns valid text",
    async () => {
      const result = await run('return "a\ud800b"');

      expect(result.outcome.status).toBe("completed");
      expect(JSON.stringify(resultOf(result))).not.toMatch(/\\ud[89a-f]/i);
    },
    WORKER_TEST_TIMEOUT_MS,
  );
});

describe("escape: holding on past the deadline", () => {
  it.each([
    [
      "catches every interrupt and queues more work",
      "function spin() { return Promise.resolve().then(() => { while (true) {} }).catch(spin) } await spin()",
    ],
    ["loops inside a finally block", "try { while (true) {} } finally { while (true) {} }"],
    ["loops inside toJSON while its result is written", "return { toJSON() { while (true) {} } }"],
    ["loops inside an error's name getter", "throw { get name() { while (true) {} } }"],
  ])(
    "a script that %s still stops at the deadline",
    async (_case, script) => {
      const result = await engineWith({ wallTimeMs: SHORT_WALL_TIME_MS }).run(
        script,
        new FakeSandboxHost(),
      );

      expect(result.outcome).toEqual(failure("deadline"));
    },
    WORKER_TEST_TIMEOUT_MS,
  );
});
