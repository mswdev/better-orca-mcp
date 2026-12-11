import type { QuickJSRuntime, QuickJSWASMModule } from "quickjs-emscripten-core";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import {
  type ChannelReaction,
  FakeGuestChannel,
  LeakCheckedQuickJS,
  newReleaseQuickJS,
  runInProcess,
} from "../../test-support/sandbox/in-process.js";
import { MIN_MEMORY_BYTES } from "../limits.js";
import type { GuestOutcome } from "../protocol.js";

/** A QuickJS stack small enough that QuickJS, not the test process, runs out first. */
const SMALL_STACK_BYTES = 64 * 1024;
/** Deeper than any small stack allows. */
const DEEP_NESTING = 100_000;

let quickjs: LeakCheckedQuickJS;

beforeAll(async () => {
  quickjs = await LeakCheckedQuickJS.create();
});

afterEach(() => {
  // Every run frees its runtime, context and handles, whatever way it ended.
  quickjs.assertNoMemoryAllocated();
});

function run(script: string, channel?: FakeGuestChannel): Promise<GuestOutcome> {
  return runInProcess(script, { quickjs, ...(channel ? { channel } : {}) });
}

/**
 * A channel that stops the run once the script logs "stop": the script says exactly where in its
 * own code the server's stop lands.
 */
function stopOnLog(): { channel: FakeGuestChannel; shouldStop: () => boolean } {
  let isStopped = false;
  const channel = new FakeGuestChannel((message) => {
    isStopped ||= message.kind === "output" && message.text === "stop";
  });
  return { channel, shouldStop: () => isStopped };
}

/** A wrapper whose contexts run some code before the session sees them. */
function withContextSetup(source: string): Pick<QuickJSWASMModule, "newRuntime"> {
  return {
    newRuntime: () => {
      const runtime = quickjs.newRuntime();
      const newContext = runtime.newContext.bind(runtime);
      runtime.newContext = (options) => {
        const vm = newContext(options);
        vm.unwrapResult(vm.evalCode(source, "setup.js", { type: "global" })).dispose();
        return vm;
      };
      return runtime;
    },
  };
}

describe("runGuestScript: how a script ends", () => {
  it("returns the script's value as JSON", async () => {
    expect(await run("return { sum: 1 + 1, list: [true, null, 'x'] }")).toEqual({
      status: "returned",
      result: '{"sum":2,"list":[true,null,"x"]}',
    });
  });

  it("returns no result for a script that returns nothing", async () => {
    expect(await run("const x = 1;")).toEqual({ status: "returned" });
  });

  it("reports a value JSON cannot hold as unreadable", async () => {
    expect(await run("return () => 1")).toEqual({
      status: "unreadable_result",
      problem: "not_data",
    });
  });

  it("reports a result longer than the limit as unreadable", async () => {
    const outcome = await runInProcess("return 'x'.repeat(100)", {
      quickjs,
      limits: { resultLength: 50 },
    });

    expect(outcome).toEqual({ status: "unreadable_result", problem: "too_large" });
  });

  it("describes what the script threw as name and message", async () => {
    expect(await run("throw new TypeError('boom')")).toEqual({
      status: "threw",
      error: "TypeError: boom",
    });
  });

  it("describes thrown values that are not errors", async () => {
    expect(await run("throw 42")).toEqual({ status: "threw", error: "Error: 42" });
    expect(await run("throw null")).toEqual({ status: "threw", error: "Error: null" });
    expect(await run("throw { name: 7, message: {} }")).toEqual({
      status: "threw",
      error: "Error: ",
    });
  });

  it("describes an error whose fields cannot be read without running script code", async () => {
    const outcome = await run("throw { get name() { throw new Error('trap') } }");

    expect(outcome).toEqual({ status: "threw", error: "Error: the error could not be read" });
  });

  it("cuts a long error description", async () => {
    const outcome = await run("throw new Error('x'.repeat(5000))");

    expect(outcome.status === "threw" && outcome.error.length).toBe(1000);
  });

  it("reports a script that does not compile", async () => {
    const outcome = await run("return (");

    expect(outcome).toMatchObject({
      status: "syntax_error",
      error: expect.stringMatching(/^SyntaxError: /),
    });
  });

  it("refuses module syntax: the script is a function body", async () => {
    expect(await run("import fs from 'node:fs'")).toMatchObject({ status: "syntax_error" });
  });

  it("reports the parser running out of stack as the stack limit, not a syntax error", async () => {
    const script = `return ${"[".repeat(DEEP_NESTING)}`;

    const outcome = await runInProcess(script, {
      quickjs,
      limits: { stackBytes: SMALL_STACK_BYTES },
    });

    expect(outcome).toMatchObject({ status: "threw", limit: "stack" });
  });

  it("reports deep recursion as the stack limit", async () => {
    const script = "function deeper(n) { return deeper(n + 1) + 1 } return deeper(0)";

    const outcome = await runInProcess(script, {
      quickjs,
      limits: { stackBytes: SMALL_STACK_BYTES },
    });

    expect(outcome).toEqual({
      status: "threw",
      error: "InternalError: stack overflow",
      limit: "stack",
    });
  });

  it("ends a promise that nothing can settle at once", async () => {
    expect(await run("await new Promise(() => {})")).toEqual({ status: "unsettled" });
  });
});

describe("runGuestScript: memory", () => {
  it("reports running out of the WebAssembly memory as the memory limit", async () => {
    const release = await newReleaseQuickJS(MIN_MEMORY_BYTES);
    const script = "const kept = []; while (true) kept.push('x'.repeat(1 << 20) + kept.length)";

    const outcome = await runInProcess(script, { quickjs: release });

    expect(outcome).toEqual({
      status: "threw",
      error: "InternalError: out of memory",
      limit: "memory",
    });
  });
});

describe("runGuestScript: stopping", () => {
  it("stops a loop that never yields", async () => {
    const outcome = await runInProcess("console.log('stop'); while (true) {}", {
      quickjs,
      ...stopOnLog(),
    });

    expect(outcome).toEqual({ status: "stopped" });
  });

  it("stops while it waits for an answer, when the stop arrives instead", async () => {
    let isStopped = false;
    const channel = new FakeGuestChannel((message, self) => {
      if (message.kind === "call") {
        self.deliver({ kind: "stop" });
      }
    });
    const nextMessage = channel.next.bind(channel);
    // The server raises the stop word, then wakes the worker; here the word turns with the wake-up.
    channel.next = async () => {
      const message = await nextMessage();
      isStopped = message.kind === "stop";
      return message;
    };

    const outcome = await runInProcess("await orca.targets(); return 1", {
      quickjs,
      channel,
      shouldStop: () => isStopped,
    });

    expect(outcome).toEqual({ status: "stopped" });
    expect(channel.calls).toHaveLength(1);
  });

  it("reports a job the engine interrupted as what it threw", async () => {
    const script = "await null; console.log('stop'); while (true) {}";

    const outcome = await runInProcess(script, { quickjs, ...stopOnLog() });

    expect(outcome).toEqual({ status: "threw", error: "InternalError: interrupted" });
  });

  it("reports writing the result being interrupted as what it threw", async () => {
    const script = "return { toJSON() { console.log('stop'); while (true) {} } }";

    const outcome = await runInProcess(script, { quickjs, ...stopOnLog() });

    expect(outcome).toEqual({ status: "threw", error: "InternalError: interrupted" });
  });

  it("gives fixed words when describing the error was interrupted", async () => {
    const script = "throw { get name() { console.log('stop'); while (true) {} } }";

    const outcome = await runInProcess(script, { quickjs, ...stopOnLog() });

    expect(outcome).toEqual({ status: "threw", error: "Error: the error could not be read" });
  });
});

describe("runGuestScript: host calls", () => {
  it("settles each call with the server's answer", async () => {
    const outcome = await run("return await orca.run('local', 'cli:worktree list', { limit: 2 })");

    expect(outcome).toEqual({
      status: "returned",
      result: '["local","cli:worktree list",{"limit":2}]',
    });
  });

  it("matches answers to calls whatever order they come in", async () => {
    const answerInReverse: ChannelReaction = (message, channel) => {
      if (message.kind !== "call" || message.sequence !== 2) {
        return;
      }
      channel.deliver({ kind: "answer", sequence: 2, ok: true, value: '"second"' });
      channel.deliver({ kind: "answer", sequence: 1, ok: true, value: '"first"' });
    };

    const outcome = await run(
      "return await Promise.all([orca.describe('a'), orca.describe('b')])",
      new FakeGuestChannel(answerInReverse),
    );

    expect(outcome).toEqual({ status: "returned", result: '["first","second"]' });
  });

  it("ignores an answer for a call that was never made", async () => {
    const channel = new FakeGuestChannel((message, self) => {
      if (message.kind === "call") {
        self.deliver({ kind: "answer", sequence: 99, ok: true, value: '"stray"' });
        self.deliver({ kind: "answer", sequence: message.sequence, ok: true, value: '"own"' });
      }
    });

    expect(await run("return await orca.targets()", channel)).toEqual({
      status: "returned",
      result: '"own"',
    });
  });

  it("rejects a refused call with a plain OrcaError: code, message, no stack", async () => {
    const channel = new FakeGuestChannel((message, self) => {
      if (message.kind === "call") {
        const answer = { kind: "answer", sequence: message.sequence, ok: false } as const;
        self.deliver({ ...answer, code: "policy_denied", message: "Not allowed." });
      }
    });
    const script = `try { await orca.run("local", "cli:worktree rm") } catch (error) {
      return [error.name, error.code, error.message, error.stack, Object.keys(error), error instanceof Error];
    }`;

    const outcome = await run(script, channel);

    expect(outcome).toEqual({
      status: "returned",
      result: '["OrcaError","policy_denied","Not allowed.","",["code"],true]',
    });
  });

  it("rejects a call whose answer is not JSON the engine can read", async () => {
    const channel = new FakeGuestChannel((message, self) => {
      if (message.kind === "call") {
        self.deliver({ kind: "answer", sequence: message.sequence, ok: true, value: "{" });
      }
    });

    const outcome = await run(
      "try { await orca.targets() } catch (error) { return error.name }",
      channel,
    );

    expect(outcome).toEqual({ status: "returned", result: '"SyntaxError"' });
  });

  it("sends arguments it cannot write as JSON as a problem, not as text", async () => {
    const channel = new FakeGuestChannel();
    const script = `orca.run("a", "b", { get x() { throw new Error("trap") } });
      orca.run("a", "b", 10n);
      orca.run("a", "b", "x".repeat(200));`;

    await runInProcess(script, { quickjs, channel, limits: { argumentLength: 100 } });

    expect(channel.calls.map((call) => call.problem)).toEqual([
      "not_data",
      "not_data",
      "too_large",
    ]);
    expect(channel.calls.every((call) => call.arguments === undefined)).toBe(true);
  });

  it("sends at most one call past the limit", async () => {
    const channel = new FakeGuestChannel();
    const script =
      "const answers = []; for (let i = 0; i < 10; i++) answers.push(orca.targets()); return answers.map(String)";

    const outcome = await runInProcess(script, { quickjs, channel, limits: { hostCalls: 2 } });

    expect(channel.calls.map((call) => call.sequence)).toEqual([1, 2, 3]);
    expect(outcome).toEqual({
      status: "returned",
      result: JSON.stringify([...Array(3).fill("[object Promise]"), ...Array(7).fill("undefined")]),
    });
  });
});

describe("runGuestScript: console output", () => {
  it("sends each line, showing values as JSON or text", async () => {
    const channel = new FakeGuestChannel();
    const script = `console.log("text", 1, { a: [1] }, undefined, Symbol("s"), 10n,
      { toJSON() { throw 1 }, toString() { throw 2 } });`;

    await run(script, channel);

    expect(channel.lines).toEqual([
      'text 1 {"a":[1]} undefined Symbol(s) 10 [a value that cannot be shown]',
    ]);
  });

  it("keeps output within its budget, a byte per line included, and marks the cut", async () => {
    const channel = new FakeGuestChannel();
    const script = "for (let i = 0; i < 100; i++) console.log('abcdefghi')";

    await runInProcess(script, { quickjs, channel, limits: { outputBytes: 35 } });

    expect(channel.sent).toEqual([
      { kind: "output", text: "abcdefghi", truncated: false },
      { kind: "output", text: "abcdefghi", truncated: false },
      { kind: "output", text: "abcdefghi", truncated: false },
      { kind: "output", text: "abcd", truncated: true },
    ]);
  });
});

describe("runGuestScript: setting up", () => {
  it("refuses to run when the global object holds a name that is not on the list", async () => {
    const quickjsWithExtra = withContextSetup("globalThis.require = () => 1");

    expect(await runInProcess("return 1", { quickjs: quickjsWithExtra })).toEqual({
      status: "setup_failed",
    });
  });

  it("refuses to run when the global names cannot be read within their bound", async () => {
    const quickjsWithExtra = withContextSetup(`globalThis["${"x".repeat(5000)}"] = 1`);

    expect(await runInProcess("return 1", { quickjs: quickjsWithExtra })).toEqual({
      status: "setup_failed",
    });
  });

  it("refuses to run when the prelude cannot define its globals", async () => {
    const quickjsWithBrokenFreeze = withContextSetup(
      "Object.freeze = () => { throw new Error('no') }",
    );

    const outcome = await runInProcess("return 1", { quickjs: quickjsWithBrokenFreeze });

    expect(outcome).toEqual({ status: "setup_failed" });
  });

  it("refuses to run when the prelude itself does not fit the stack", async () => {
    expect(await runInProcess("return 1", { quickjs, limits: { stackBytes: 1 } })).toEqual({
      status: "setup_failed",
    });
  });
});

describe("runGuestScript: an engine that breaks", () => {
  it("reports an engine error as a crash", async () => {
    const broken = {
      newRuntime: (): QuickJSRuntime => {
        throw new Error("engine broke at /path/to/data");
      },
    };

    expect(await runInProcess("return 1", { quickjs: broken })).toEqual({
      status: "crashed",
      cause: "engine",
    });
  });

  it("reports the thread's own stack running out as a stack crash and contains it", async () => {
    const release = await newReleaseQuickJS();
    const script = "function deeper(n) { return deeper(n + 1) + 1 } return deeper(0)";

    // No QuickJS stack limit at all: the thread's own stack runs out first.
    const outcome = await runInProcess(script, { quickjs: release, limits: { stackBytes: 0 } });

    expect(outcome).toEqual({ status: "crashed", cause: "stack" });
  });
});
