import { describe, expect, it, vi } from "vitest";
import {
  ECHO,
  type FakeHostResponder,
  FakeSandboxHost,
  NEVER,
  succeed,
} from "../../test-support/sandbox/fake-host.js";
import { sourceWorkerLauncher } from "../../test-support/sandbox/source-worker.js";
import type { HostAnswer } from "../host.js";
import {
  MAX_ARGUMENT_BYTES,
  MAX_CONCURRENT_SCRIPTS,
  MAX_HOST_CALLS,
  MAX_HOST_CALLS_IN_FLIGHT,
  MAX_HOST_VALUE_BYTES,
  MAX_OUTPUT_BYTES,
  MAX_RESULT_BYTES,
  MAX_SCRIPT_BYTES,
  MAX_VALUE_DEPTH,
  MIN_MEMORY_BYTES,
  SANDBOX_LIMITS,
  type SandboxLimits,
  SCRIPT_WALL_TIME_MS,
} from "../limits.js";
import { SandboxEngine } from "./engine.js";
import { failure } from "./run-result.js";
import { ScriptSlots, SERVER_SCRIPT_SLOTS } from "./script-slots.js";
import { createWorkerLauncher } from "./worker-launcher.js";

/** A short deadline for the tests that wait for one. */
const SHORT_WALL_TIME_MS = 1_000;
/** How long a run that hits the short deadline may take: the deadline, the grace period, start-up. */
const DEADLINE_RUN_BOUND_MS = 4_000;
/** Real workers start in tens of milliseconds; a whole test gets this long. */
const WORKER_TEST_TIMEOUT_MS = 20_000;

function engineWith(
  limits: Partial<SandboxLimits> = {},
  slots = new ScriptSlots(MAX_CONCURRENT_SCRIPTS),
) {
  return new SandboxEngine({ launcher: sourceWorkerLauncher, slots, limits });
}

const engine = engineWith();

/** A value `depth` arrays deep, written as script source. */
function nestedSource(depth: number): string {
  return `${"[".repeat(depth)}0${"]".repeat(depth)}`;
}

describe("SandboxEngine: before a worker starts", () => {
  it("runs under the default limits", () => {
    expect(new SandboxEngine({ launcher: sourceWorkerLauncher }).limits).toEqual(SANDBOX_LIMITS);
    expect(engine.limits.wallTimeMs).toBe(SCRIPT_WALL_TIME_MS);
  });

  it("refuses a script over the size limit, counted in UTF-8 bytes", async () => {
    const script = `return "${"é".repeat(MAX_SCRIPT_BYTES / 2)}"`;

    expect((await engine.run(script, new FakeSandboxHost())).outcome).toEqual(
      failure("script_too_large"),
    );
  });

  it("refuses a run cancelled before it starts", async () => {
    const controller = new AbortController();
    controller.abort();

    expect(
      (await engine.run("return 1", new FakeSandboxHost(), controller.signal)).outcome,
    ).toEqual(failure("cancelled"));
  });

  it("refuses a run when every slot is taken", async () => {
    const slots = new ScriptSlots(1);
    slots.tryAcquire();

    expect((await engineWith({}, slots).run("return 1", new FakeSandboxHost())).outcome).toEqual(
      failure("busy"),
    );
  });

  it("reports an engine that cannot be loaded as unavailable, and frees its slot", async () => {
    const slots = new ScriptSlots(1);
    const broken = new SandboxEngine({
      slots,
      loadWasmModule: () =>
        Promise.reject(new Error("ENOENT /path/to/data/emscripten-module.wasm")),
    });

    expect((await broken.run("return 1", new FakeSandboxHost())).outcome).toEqual(
      failure("sandbox_unavailable"),
    );
    expect(slots.runningCount).toBe(0);
  });

  it(
    "starts the worker from source through tsx when the server itself runs from source",
    async () => {
      const result = await new SandboxEngine().run("return 1", new FakeSandboxHost());

      expect(result.outcome).toEqual({ status: "completed", result: 1 });
    },
    WORKER_TEST_TIMEOUT_MS,
  );

  it(
    "fails cleanly when the worker file is missing",
    async () => {
      const launcher = createWorkerLauncher(new URL("./no-such-worker.js", import.meta.url));

      const result = await new SandboxEngine({ launcher }).run("return 1", new FakeSandboxHost());

      expect(result.outcome).toEqual(failure("sandbox_failed"));
    },
    WORKER_TEST_TIMEOUT_MS,
  );
});

describe("SandboxEngine: a script and its record", () => {
  it(
    "returns the script's result, its output and every call in order",
    async () => {
      const host = new FakeSandboxHost(ECHO);
      const script = `const targets = await orca.targets();
        console.log("found", targets.function);
        const [described, ran] = await Promise.all([
          orca.describe("cli:worktree list"),
          orca.run("local", "cli:worktree list", { limit: 1 }),
        ]);
        return { described: described.request, ran: ran.request };`;

      const result = await engine.run(script, host);

      expect(result.outcome).toEqual({
        status: "completed",
        result: {
          described: { operation: "cli:worktree list" },
          ran: { target: "local", operation: "cli:worktree list", args: { limit: 1 } },
        },
      });
      expect(
        result.calls.map((call) => [call.sequence, call.function, call.arguments, call.status]),
      ).toEqual([
        [1, "targets", [], "succeeded"],
        [2, "describe", ["cli:worktree list"], "succeeded"],
        [3, "run", ["local", "cli:worktree list", { limit: 1 }], "succeeded"],
      ]);
      expect(result.output).toEqual({ lines: ["found targets"], truncated: false });
      expect(result.durationMs).toBeGreaterThan(0);
    },
    WORKER_TEST_TIMEOUT_MS,
  );

  it(
    "records refused and failed calls, and what the script made of them",
    async () => {
      const answers: HostAnswer[] = [
        {
          status: "refused",
          code: "policy_denied",
          message: "Not in this tier.",
          note: { class: "write" },
        },
        { status: "failed", code: "orca_error", message: "Orca said no." },
      ];
      const host = new FakeSandboxHost(() => answers.shift() ?? succeed(null));
      const script = `const codes = [];
        for (const operation of ["cli:worktree create", "cli:worktree list"]) {
          try { await orca.run("local", operation) } catch (error) { codes.push(error.code) }
        }
        try { await orca.describe() } catch (error) { codes.push(error.code) }
        return codes;`;

      const result = await engine.run(script, host);

      expect(result.outcome).toEqual({
        status: "completed",
        result: ["policy_denied", "orca_error", "invalid_arguments"],
      });
      expect(
        result.calls.map((call) => [call.function, call.status, call.error?.code, call.note]),
      ).toEqual([
        ["run", "refused", "policy_denied", { class: "write" }],
        ["run", "failed", "orca_error", undefined],
        ["describe", "refused", "invalid_arguments", undefined],
      ]);
      expect(host.calls).toHaveLength(2);
    },
    WORKER_TEST_TIMEOUT_MS,
  );

  it(
    "runs calls the script does not await at the same time",
    async () => {
      let inFlight = 0;
      let mostInFlight = 0;
      const host = new FakeSandboxHost(async (call) => {
        inFlight += 1;
        mostInFlight = Math.max(mostInFlight, inFlight);
        await new Promise((resolve) => setTimeout(resolve, 20));
        inFlight -= 1;
        return succeed(call.request ?? null);
      });
      const script = `const targets = ["a", "b", "c", "d", "e"];
        const answers = await Promise.all(targets.map((target) => orca.run(target, "cli:status")));
        return answers.map((answer) => answer.target);`;

      const result = await engine.run(script, host);

      expect(result.outcome).toEqual({ status: "completed", result: ["a", "b", "c", "d", "e"] });
      expect(mostInFlight).toBe(5);
    },
    WORKER_TEST_TIMEOUT_MS,
  );

  it(
    "reports a call that was still running when the script stopped as running, never as not made",
    async () => {
      const script = "orca.run('local', 'cli:worktree list'); await orca.targets();";

      const result = await engineWith({ wallTimeMs: SHORT_WALL_TIME_MS }).run(
        script,
        new FakeSandboxHost(NEVER),
      );

      expect(result.outcome).toEqual(failure("deadline"));
      expect(result.calls.map((call) => [call.function, call.status, call.durationMs])).toEqual([
        ["run", "running", undefined],
        ["targets", "running", undefined],
      ]);
    },
    WORKER_TEST_TIMEOUT_MS,
  );

  it(
    "runs at most the in-flight limit of calls at once; the rest wait their turn and all finish in order",
    async () => {
      let inFlight = 0;
      let mostInFlight = 0;
      const host = new FakeSandboxHost(async (call) => {
        inFlight += 1;
        mostInFlight = Math.max(mostInFlight, inFlight);
        await new Promise((resolve) => setTimeout(resolve, 20));
        inFlight -= 1;
        return succeed((call.request as { operation: string }).operation);
      });
      const script = `const names = Array.from({ length: 12 }, (_, index) => "cli:op " + index);
        return await Promise.all(names.map((name) => orca.describe(name)));`;

      const result = await engine.run(script, host);

      expect(mostInFlight).toBe(MAX_HOST_CALLS_IN_FLIGHT);
      expect(result.outcome).toEqual({
        status: "completed",
        result: Array.from({ length: 12 }, (_, index) => `cli:op ${index}`),
      });
      expect(result.calls.map((call) => call.status)).toEqual(Array(12).fill("succeeded"));
    },
    WORKER_TEST_TIMEOUT_MS,
  );

  it(
    "at the deadline, calls in flight are running and calls waiting behind them are refused",
    async () => {
      const script = "for (let i = 0; i < 10; i++) orca.targets(); await new Promise(() => {});";

      const result = await engineWith({ wallTimeMs: SHORT_WALL_TIME_MS }).run(
        script,
        new FakeSandboxHost(NEVER),
      );

      expect(result.outcome).toEqual(failure("deadline"));
      expect(result.calls.map((call) => call.error?.code ?? call.status)).toEqual([
        ...Array(MAX_HOST_CALLS_IN_FLIGHT).fill("running"),
        "script_stopped",
        "script_stopped",
      ]);
    },
    WORKER_TEST_TIMEOUT_MS,
  );

  it(
    "aborts the host's calls when the script ends",
    async () => {
      const signals: AbortSignal[] = [];
      const host = new FakeSandboxHost((call) => {
        signals.push(call.context.signal);
        return NEVER(call);
      });

      await engine.run("orca.targets(); return 1", host);

      expect(signals).toHaveLength(1);
      expect(signals[0]?.aborted).toBe(true);
    },
    WORKER_TEST_TIMEOUT_MS,
  );

  it(
    "stops a run the caller cancels, keeping the call in flight as running",
    async () => {
      const controller = new AbortController();
      const host = new FakeSandboxHost((call) => {
        controller.abort();
        return NEVER(call);
      });

      const result = await engine.run("await orca.targets()", host, controller.signal);

      expect(result.outcome).toEqual(failure("cancelled"));
      expect(result.calls).toMatchObject([{ function: "targets", status: "running" }]);
    },
    WORKER_TEST_TIMEOUT_MS,
  );
});

describe("SandboxEngine: limits, each hit", () => {
  it(
    "memory: a script that keeps allocating stops at the memory limit",
    async () => {
      const script = "const kept = []; while (true) kept.push('x'.repeat(1 << 20) + kept.length)";

      expect((await engine.run(script, new FakeSandboxHost())).outcome).toEqual(
        failure("memory_limit"),
      );
    },
    WORKER_TEST_TIMEOUT_MS,
  );

  it(
    "memory: a script that catches the error still cannot use more",
    async () => {
      const script = `const kept = [];
        try { while (true) kept.push('x'.repeat(1 << 20) + kept.length) } catch (error) {}
        return kept.length * (1 << 20);`;

      const result = await engine.run(script, new FakeSandboxHost());

      expect(result.outcome.status === "completed" && result.outcome.result).toBeLessThan(
        SANDBOX_LIMITS.memoryBytes,
      );
    },
    WORKER_TEST_TIMEOUT_MS,
  );

  it.each([
    ["deep recursion", "function deeper(n) { return deeper(n + 1) + 1 } return deeper(0)"],
    [
      "deep recursion through callbacks",
      "function deeper(n) { return [n].map(deeper) } return deeper(0)",
    ],
    ["deeply nested source", `return ${nestedSource(30_000)}`],
    ["deeply nested JSON", `return JSON.parse("${"[".repeat(60_000)}")`],
    [
      "a deeply nested regular expression",
      `return new RegExp("${"(?:".repeat(12_000)}a${")".repeat(12_000)}")`,
    ],
  ])(
    "stack: %s ends at QuickJS's stack limit, before the thread's own",
    async (_case, script) => {
      expect((await engine.run(script, new FakeSandboxHost())).outcome).toEqual(
        failure("stack_limit"),
      );
    },
    WORKER_TEST_TIMEOUT_MS,
  );

  it.each([
    ["an endless loop", "while (true) {}", NEVER],
    ["a loop of awaits", "while (true) await null", NEVER],
    ["a host call that never returns", "await orca.targets()", NEVER],
    [
      "a promise that never settles, with a call in flight",
      "orca.targets(); await new Promise(() => {})",
      NEVER,
    ],
    ["catastrophic backtracking", "return /^(a+)+$/.test('a'.repeat(40) + 'b')", NEVER],
    [
      "a script that catches each interrupt and queues more work",
      "function spin() { return Promise.resolve().then(() => { while (true) {} }).catch(spin) } await spin()",
      NEVER,
    ],
  ])(
    "wall time: %s stops at the deadline",
    async (_case, script, respond: FakeHostResponder) => {
      const started = performance.now();

      const result = await engineWith({ wallTimeMs: SHORT_WALL_TIME_MS }).run(
        script,
        new FakeSandboxHost(respond),
      );

      expect(result.outcome).toEqual(failure("deadline"));
      expect(performance.now() - started).toBeLessThan(DEADLINE_RUN_BOUND_MS);
    },
    WORKER_TEST_TIMEOUT_MS,
  );

  it(
    "wall time: a promise nothing can settle ends at once instead of waiting for the deadline",
    async () => {
      const result = await engine.run("await new Promise(() => {})", new FakeSandboxHost());

      expect(result.outcome).toEqual(failure("unsettled"));
      expect(result.durationMs).toBeLessThan(SCRIPT_WALL_TIME_MS);
    },
    WORKER_TEST_TIMEOUT_MS,
  );

  it(
    "host calls: the call past the limit is refused and stops the script",
    async () => {
      const host = new FakeSandboxHost();
      const script = "while (true) { try { await orca.targets() } catch (error) {} }";

      const result = await engine.run(script, host);

      expect(result.outcome).toEqual(failure("host_call_limit"));
      expect(host.calls).toHaveLength(MAX_HOST_CALLS);
      expect(result.calls).toHaveLength(MAX_HOST_CALLS + 1);
      expect(result.calls.at(-1)).toMatchObject({
        status: "refused",
        error: { code: "host_call_limit" },
      });
    },
    WORKER_TEST_TIMEOUT_MS,
  );

  it(
    "host calls: a loop that does not await records one call past the limit, and runs only the calls in flight",
    async () => {
      const host = new FakeSandboxHost(NEVER);

      const result = await engine.run(
        "for (let i = 0; i < 100000; i++) orca.targets(); return 1",
        host,
      );

      const statuses = result.calls.map((call) => call.error?.code ?? call.status);
      const waited = MAX_HOST_CALLS - MAX_HOST_CALLS_IN_FLIGHT;
      expect(result.outcome).toEqual(failure("host_call_limit"));
      expect(host.calls).toHaveLength(MAX_HOST_CALLS_IN_FLIGHT);
      expect(statuses).toEqual([
        ...Array(MAX_HOST_CALLS_IN_FLIGHT).fill("running"),
        ...Array(waited).fill("script_stopped"),
        "host_call_limit",
      ]);
    },
    WORKER_TEST_TIMEOUT_MS,
  );

  it(
    "arguments: a call with arguments over the size limit is refused, nothing asked of the host",
    async () => {
      const host = new FakeSandboxHost();
      const script = `try { await orca.run("local", "op", "x".repeat(${MAX_ARGUMENT_BYTES})) } catch (error) { return error.code }`;

      const result = await engine.run(script, host);

      expect(result.outcome).toEqual({ status: "completed", result: "arguments_too_large" });
      expect(host.calls).toEqual([]);
      expect(result.calls).toMatchObject([{ status: "refused" }]);
      expect(result.calls[0]?.arguments).toBeUndefined();
    },
    WORKER_TEST_TIMEOUT_MS,
  );

  it(
    "arguments: arguments nested deeper than the limit are refused",
    async () => {
      const script = `try { await orca.run("local", "op", ${nestedSource(MAX_VALUE_DEPTH + 1)}) } catch (error) { return error.code }`;

      expect((await engine.run(script, new FakeSandboxHost())).outcome).toEqual({
        status: "completed",
        result: "invalid_arguments",
      });
    },
    WORKER_TEST_TIMEOUT_MS,
  );

  it(
    "host values: an answer over the size or depth limit reaches the script as an error",
    async () => {
      const answers = [
        succeed("x".repeat(MAX_HOST_VALUE_BYTES)),
        succeed(JSON.parse(nestedSource(MAX_VALUE_DEPTH + 1))),
      ];
      const host = new FakeSandboxHost(() => answers.shift() ?? succeed(null));
      const script = `const codes = [];
        for (let i = 0; i < 2; i++) { try { await orca.targets() } catch (error) { codes.push(error.code) } }
        return codes;`;

      const result = await engine.run(script, host);

      expect(result.outcome).toEqual({
        status: "completed",
        result: ["value_too_large", "value_too_deep"],
      });
      expect(result.calls.map((call) => [call.status, call.error?.code])).toEqual([
        ["succeeded", "value_too_large"],
        ["succeeded", "value_too_deep"],
      ]);
    },
    WORKER_TEST_TIMEOUT_MS,
  );

  it.each([
    ["too large", `return "x".repeat(${MAX_RESULT_BYTES})`, failure("result_too_large")],
    [
      "too large in UTF-8",
      `return "é".repeat(${MAX_RESULT_BYTES / 2})`,
      failure("result_too_large"),
    ],
    ["too deep", `return ${nestedSource(MAX_VALUE_DEPTH + 1)}`, failure("result_not_data")],
    ["not data", "return () => 1", failure("result_not_data")],
  ])(
    "result: a result %s is refused",
    async (_case, script, outcome) => {
      expect((await engine.run(script, new FakeSandboxHost())).outcome).toEqual(outcome);
    },
    WORKER_TEST_TIMEOUT_MS,
  );

  it(
    "output: output stops at the limit and is marked cut",
    async () => {
      const result = await engine.run(
        "for (let i = 0; i < 100000; i++) console.log('x'.repeat(100)); return 1",
        new FakeSandboxHost(),
      );

      const usedBytes = result.output.lines.reduce(
        (total, line) => total + Buffer.byteLength(line) + 1,
        0,
      );
      expect(result.outcome).toEqual({ status: "completed", result: 1 });
      expect(result.output.truncated).toBe(true);
      expect(usedBytes).toBeLessThanOrEqual(MAX_OUTPUT_BYTES);
    },
    WORKER_TEST_TIMEOUT_MS,
  );

  it(
    "scripts at once: a script beyond the limit is refused while the others run",
    async () => {
      const slots = new ScriptSlots(MAX_CONCURRENT_SCRIPTS);
      const busyEngine = engineWith({}, slots);
      const controller = new AbortController();
      const host = new FakeSandboxHost(NEVER);
      const running = Array.from({ length: MAX_CONCURRENT_SCRIPTS }, () =>
        busyEngine.run("await orca.targets()", host, controller.signal),
      );

      const refused = await busyEngine.run("return 1", host);
      controller.abort();
      const results = await Promise.all(running);

      expect(refused.outcome).toEqual(failure("busy"));
      expect(results.map((result) => result.outcome)).toEqual(
        Array(MAX_CONCURRENT_SCRIPTS).fill(failure("cancelled")),
      );
      expect(slots.runningCount).toBe(0);
    },
    WORKER_TEST_TIMEOUT_MS,
  );
});

describe("SandboxEngine: the server's script slots, shared by every engine", () => {
  it(
    "refuses a fifth script on another engine built as orca_execute builds it, then runs it once a slot frees",
    async () => {
      const first = new SandboxEngine({ launcher: sourceWorkerLauncher });
      const controllers = Array.from(
        { length: MAX_CONCURRENT_SCRIPTS },
        () => new AbortController(),
      );
      const host = new FakeSandboxHost(NEVER);
      const running = controllers.map((controller) =>
        first.run("await orca.targets()", host, controller.signal),
      );
      // `orca_execute` builds one engine per call, with no slots of its own and its own limits.
      const fifth = new SandboxEngine({
        launcher: sourceWorkerLauncher,
        limits: { resultBytes: MAX_RESULT_BYTES },
      });

      const refused = await fifth.run("return 1", new FakeSandboxHost());
      controllers[0]?.abort();
      const freed = await running[0];
      const ran = await fifth.run("return 1", new FakeSandboxHost());
      for (const controller of controllers) {
        controller.abort();
      }
      const others = await Promise.all(running);

      expect(refused.outcome).toEqual({
        status: "failed",
        code: "busy",
        message: "The server is running as many scripts as it allows. Try again shortly.",
      });
      expect(freed?.outcome).toEqual(failure("cancelled"));
      expect(ran.outcome).toEqual({ status: "completed", result: 1 });
      expect(others.map((result) => result.outcome.status)).toEqual(
        Array(MAX_CONCURRENT_SCRIPTS).fill("failed"),
      );
      expect(SERVER_SCRIPT_SLOTS.runningCount).toBe(0);
    },
    WORKER_TEST_TIMEOUT_MS,
  );
});

describe("SandboxEngine: runs leave nothing behind and see nothing of each other", () => {
  it(
    "many runs, ending every way, leave no worker, port or timer behind",
    async () => {
      const slots = new ScriptSlots(MAX_CONCURRENT_SCRIPTS);
      const leakEngine = engineWith(
        { wallTimeMs: LEAK_TEST_WALL_TIME_MS, memoryBytes: MIN_MEMORY_BYTES },
        slots,
      );
      const resourcesBefore = countResources();

      const outcomes = await runEveryEndingInBatches(leakEngine, LEAK_TEST_ROUNDS);
      await new Promise((resolve) => setImmediate(resolve));

      const resourcesAfter = countResources();
      const expected = EVERY_ENDING.map(([, ending]) => ending);
      expect(outcomes).toEqual(Array(LEAK_TEST_ROUNDS).fill(expected).flat());
      expect(slots.runningCount).toBe(0);
      expect(resourcesAfter.MessagePort ?? 0).toBe(resourcesBefore.MessagePort ?? 0);
      for (const [kind, count] of Object.entries(resourcesAfter)) {
        expect(count, kind).toBeLessThanOrEqual(resourcesBefore[kind] ?? 0);
      }
    },
    LEAK_TEST_TIMEOUT_MS,
  );

  it(
    "a run sees nothing another run left, even running at the same time",
    async () => {
      const polluter = `globalThis.secret = "from the first run";
        Object.prototype.polluted = true;
        Array.prototype.map = null;
        JSON.stringify = () => "tampered";
        await orca.targets();
        return 1;`;
      const observer =
        "return [typeof secret, typeof ({}).polluted, typeof [].map, JSON.stringify({ a: 1 })]";
      let release: () => void = () => undefined;
      const blocking = new FakeSandboxHost(
        () => new Promise((resolve) => (release = () => resolve(succeed([])))),
      );

      const first = engine.run(polluter, blocking);
      await vi.waitFor(() => expect(blocking.calls).toHaveLength(1), {
        timeout: WORKER_TEST_TIMEOUT_MS,
      });
      const second = await engine.run(observer, new FakeSandboxHost());
      release();

      expect(second.outcome).toEqual({
        status: "completed",
        result: ["undefined", "undefined", "function", '{"a":1}'],
      });
      expect((await first).outcome).toEqual({ status: "completed", result: 1 });
    },
    WORKER_TEST_TIMEOUT_MS,
  );
});

/** Each way a run can end, with the script that ends it so and the outcome it gets. */
const EVERY_ENDING: readonly (readonly [string, string])[] = [
  ["return 1", "completed"],
  ["throw new Error('x')", "script_error"],
  ["return (", "syntax_error"],
  ["await new Promise(() => {})", "unsettled"],
  ["while (true) {}", "deadline"],
  ["await orca.targets()", "deadline"],
  ["function deeper(n) { return deeper(n + 1) + 1 } return deeper(0)", "stack_limit"],
  ["const kept = []; while (true) kept.push('x'.repeat(1 << 20) + kept.length)", "memory_limit"],
];
/**
 * The leak test's deadline. Every ending but the two deadline ones must finish well before it, on
 * a loaded CI runner too, where starting a worker from source takes most of a second.
 */
const LEAK_TEST_WALL_TIME_MS = 3_000;
/** How many times the leak test runs every ending. */
const LEAK_TEST_ROUNDS = 3;
/** Six batches, four of them waiting for the short deadline and the grace period at worst. */
const LEAK_TEST_TIMEOUT_MS = 60_000;

/**
 * Runs every ending `rounds` times, as many at once as the engine has slots, so none is refused
 * as busy, and returns each run's outcome code in order (`completed` for a completed run).
 */
async function runEveryEndingInBatches(
  leakEngine: SandboxEngine,
  rounds: number,
): Promise<string[]> {
  const scripts = Array(rounds)
    .fill(EVERY_ENDING.map(([script]) => script))
    .flat() as string[];
  const outcomes: string[] = [];
  for (let start = 0; start < scripts.length; start += MAX_CONCURRENT_SCRIPTS) {
    const batch = scripts.slice(start, start + MAX_CONCURRENT_SCRIPTS);
    const host = new FakeSandboxHost(NEVER);
    const results = await Promise.all(batch.map((script) => leakEngine.run(script, host)));
    outcomes.push(
      ...results.map(({ outcome }) => (outcome.status === "failed" ? outcome.code : "completed")),
    );
  }
  return outcomes;
}

/** Counts the process's active ports, timers and workers by kind. */
function countResources(): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const kind of process.getActiveResourcesInfo()) {
    counts[kind] = (counts[kind] ?? 0) + 1;
  }
  return counts;
}
