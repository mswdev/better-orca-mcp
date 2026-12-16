import { describe, expect, it } from "vitest";
import { createLocalTarget, createPairedTarget } from "../../../fleet/target.js";
import { EVERY_RUNTIME_SERVED, FakeCommandRunner } from "../../../test-support/cli-fakes.js";
import { MAX_ANSWER_BYTES, REPLY_TOO_LARGE_CODE } from "../../_shared/answer-limits.js";
import { AnswerTurns } from "../../_shared/answer-turns.js";
import { MAX_TIMEOUT_MS, MIN_PAGE_BYTES } from "../../_shared/call-limits.js";
import { OutputPageStore } from "../../_shared/output-pages.js";
import { OrcaBackendError } from "../../errors.js";
import type { BackendRequest, CliFlags } from "../../request.js";
import { CliBackend } from "./cli-backend.js";

const PAIRED = createPairedTarget({ name: "harness", environmentName: "harness" });
const DEFAULTS = { timeoutMs: 30_000, outputLimitBytes: 64 };

/** A backend over a fake runner; `environment list` acts on this machine. */
function backendWith(runner: FakeCommandRunner, pages?: OutputPageStore): CliBackend {
  return new CliBackend({
    runner,
    actsOnThisMachine: (operation) => operation.name.startsWith("environment"),
    defaults: DEFAULTS,
    served: EVERY_RUNTIME_SERVED,
    ...(pages === undefined ? {} : { pages }),
  });
}

/** A `cli:` request. */
function request(overrides: Partial<BackendRequest> = {}): BackendRequest {
  return {
    target: PAIRED,
    operation: { surface: "cli", name: "terminal read" },
    args: { kind: "cli", positionals: [], flags: { terminal: "term_1" } },
    ...overrides,
  };
}

/** The error a call throws. */
async function failureOf(backend: CliBackend, sent: BackendRequest): Promise<OrcaBackendError> {
  const error = await backend.call(sent).catch((caught: unknown) => caught);
  if (!(error instanceof OrcaBackendError)) {
    throw new Error("expected an OrcaBackendError");
  }
  return error;
}

describe("CliBackend", () => {
  it("is the cli backend and has no subscribe", () => {
    const backend = backendWith(new FakeCommandRunner());

    expect(backend.kind).toBe("cli");
    expect("subscribe" in backend).toBe(false);
  });

  it("runs the planned argv with the default limits and returns a whole small result", async () => {
    const runner = new FakeCommandRunner().answer({ result: { ok: 1 }, runtimeId: "runtime-1" });

    const result = await backendWith(runner).call(request());

    expect(runner.invocations[0]).toMatchObject({
      argv: ["terminal", "read", "--terminal=term_1", "--json", "--environment=harness"],
      queueKey: "harness",
      timeoutMs: DEFAULTS.timeoutMs,
    });
    expect(result.data).toEqual({ ok: 1 });
    expect(result.meta).toMatchObject({
      target: "harness",
      operation: { surface: "cli", name: "terminal read" },
      backend: "cli",
      runtimeId: "runtime-1",
      truncated: false,
    });
    expect(result.meta.durationMs).toBeGreaterThanOrEqual(0);
    expect(result.meta).not.toHaveProperty("nextCursor");
  });

  it("lets a long wait spend at most the default call time in line, and gives it its whole time", async () => {
    const runner = new FakeCommandRunner();
    const wait = request({ operation: { surface: "cli", name: "terminal wait" } });

    await backendWith(runner).call({ ...wait, options: { timeoutMs: DEFAULTS.timeoutMs * 4 } });
    await backendWith(runner).call(request());

    expect(runner.invocations[0]).toMatchObject({
      isLongWait: true,
      timeoutMs: DEFAULTS.timeoutMs * 4,
      lineTimeoutMs: DEFAULTS.timeoutMs,
    });
    expect(runner.invocations[1]).not.toHaveProperty("lineTimeoutMs");
  });

  it("passes the request's timeout and signal", async () => {
    const runner = new FakeCommandRunner();
    const signal = new AbortController().signal;

    await backendWith(runner).call(request({ options: { timeoutMs: 1234, signal } }));

    expect(runner.invocations[0]).toMatchObject({ timeoutMs: 1234, signal });
  });

  it("omits the runtime id when Orca named none", async () => {
    const result = await backendWith(new FakeCommandRunner()).call(request());

    expect(result.meta).not.toHaveProperty("runtimeId");
  });

  it("cuts a long result into pages and serves the rest by cursor without running the CLI", async () => {
    const tail = Array.from({ length: 20 }, (_, index) => `line ${index}`);
    const runner = new FakeCommandRunner().answer({ result: { tail }, runtimeId: "runtime-1" });
    const backend = backendWith(runner);

    const first = await backend.call(request());
    const pages = [first.data as string];
    let cursor = first.meta.nextCursor;
    while (cursor !== undefined) {
      const next = await backend.call(request({ options: { cursor } }));
      pages.push(next.data as string);
      cursor = next.meta.nextCursor;
    }

    expect(first.meta).toMatchObject({ truncated: true, runtimeId: "runtime-1" });
    expect(Buffer.byteLength(pages[0] ?? "")).toBeLessThanOrEqual(DEFAULTS.outputLimitBytes);
    expect(JSON.parse(pages.join(""))).toEqual({ tail });
    expect(runner.invocations).toHaveLength(1);
  });

  it("refuses a result over the answer limit once redacted, and keeps no page of it", async () => {
    const cursors: string[] = [];
    const pages = new OutputPageStore({ createCursor: () => `cursor-${cursors.push("kept")}` });
    const runner = new FakeCommandRunner().answer({ result: "x".repeat(MAX_ANSWER_BYTES) });

    const error = await failureOf(backendWith(runner, pages), request());

    expect(error).toMatchObject({ code: "internal", orcaCode: REPLY_TOO_LARGE_CODE });
    expect(cursors).toEqual([]);
  });

  it("honours a request's output limit", async () => {
    const runner = new FakeCommandRunner().answer({ result: "x".repeat(100) });

    const result = await backendWith(runner).call(request({ options: { outputLimitBytes: 1000 } }));

    expect(result.meta.truncated).toBe(false);
  });

  it("refuses an unknown cursor and a cursor from another operation", async () => {
    const runner = new FakeCommandRunner().answer({ result: "x".repeat(200) });
    const backend = backendWith(runner, new OutputPageStore());
    const first = await backend.call(request());
    const otherOperation = request({
      operation: { surface: "cli", name: "terminal list" },
      options: { cursor: first.meta.nextCursor ?? "" },
    });

    const unknown = await failureOf(backend, request({ options: { cursor: "forged" } }));
    const misused = await failureOf(backend, otherOperation);

    expect(unknown.code).toBe("invalid_arguments");
    expect(misused.code).toBe("invalid_arguments");
    expect(runner.invocations).toHaveLength(1);
  });

  it.each([
    { outputLimitBytes: 3 },
    { outputLimitBytes: 0 },
    { outputLimitBytes: 10.5 },
    { timeoutMs: 0 },
    { timeoutMs: -1 },
    { timeoutMs: 1.5 },
    { timeoutMs: 2 ** 31 },
  ])("refuses the unusable limit %j before running", async (options) => {
    const runner = new FakeCommandRunner();

    const error = await failureOf(backendWith(runner), request({ options }));

    expect(error.code).toBe("invalid_arguments");
    expect(runner.invocations).toHaveLength(0);
  });

  it("accepts the smallest page and the longest timeout", async () => {
    const runner = new FakeCommandRunner();
    const options = { outputLimitBytes: MIN_PAGE_BYTES, timeoutMs: MAX_TIMEOUT_MS };

    await backendWith(runner).call(request({ options }));

    expect(runner.invocations[0]?.timeoutMs).toBe(MAX_TIMEOUT_MS);
  });

  it("refuses rpc arguments", async () => {
    const sent = request({ args: { kind: "rpc" } });

    expect((await failureOf(backendWith(new FakeCommandRunner()), sent)).code).toBe(
      "invalid_arguments",
    );
  });

  it("refuses the environment family for a paired target before running", async () => {
    const runner = new FakeCommandRunner();
    const sent = request({ operation: { surface: "cli", name: "environment list" } });

    const error = await failureOf(backendWith(runner), sent);

    expect(error.code).toBe("not_supported");
    expect(runner.invocations).toHaveLength(0);
  });

  it("runs environment list on the local target without a routing flag", async () => {
    const runner = new FakeCommandRunner();
    const sent = request({
      target: createLocalTarget(),
      operation: { surface: "cli", name: "environment list" },
      args: { kind: "cli", positionals: [], flags: {} },
    });

    await backendWith(runner).call(sent);

    expect(runner.invocations[0]?.argv).toEqual(["environment", "list", "--json"]);
  });

  it("passes on the runner's errors", async () => {
    const runner = new FakeCommandRunner().answer(new OrcaBackendError({ code: "timeout" }));

    expect((await failureOf(backendWith(runner), request())).code).toBe("timeout");
  });
});

describe("CliBackend: commands that open a second runtime", () => {
  /** A backend whose served runtimes come from a transport and an allow-list. */
  function backendServing(
    runner: FakeCommandRunner,
    served: { includesLocal: boolean; allowedTargets: readonly string[] | undefined },
  ): CliBackend {
    return new CliBackend({
      runner,
      actsOnThisMachine: () => false,
      defaults: DEFAULTS,
      served: {
        ...served,
        inventory: async () => ({ targets: [createLocalTarget(), PAIRED], skipped: [] }),
      },
    });
  }
  const SWITCH = request({
    operation: { surface: "cli", name: "terminal switch" },
    args: { kind: "cli", positionals: [], flags: { terminal: "term_1" } },
  });
  const AUTOMATION = request({
    target: createLocalTarget(),
    operation: { surface: "cli", name: "automations create" },
    args: { kind: "cli", positionals: [], flags: { name: "nightly", repo: "id:repo-1" } },
  });

  it("refuses terminal switch over HTTP and starts nothing", async () => {
    const runner = new FakeCommandRunner();

    const error = await failureOf(
      backendServing(runner, { includesLocal: false, allowedTargets: undefined }),
      SWITCH,
    );

    expect(error).toMatchObject({ code: "not_supported", target: "harness" });
    expect(error.message).toMatch(/^This server refuses terminal focus and terminal switch/);
    expect(runner.invocations).toEqual([]);
  });

  it("runs terminal switch when it serves this machine's Orca as local", async () => {
    const runner = new FakeCommandRunner();

    await backendServing(runner, {
      includesLocal: true,
      allowedTargets: ["local", "harness"],
    }).call(SWITCH);

    expect(runner.invocations.map((invocation) => invocation.argv[1])).toEqual(["switch"]);
  });

  it("refuses automations create when the allow-list leaves a paired target out, and starts nothing", async () => {
    const runner = new FakeCommandRunner();

    const error = await failureOf(
      backendServing(runner, { includesLocal: true, allowedTargets: ["local"] }),
      AUTOMATION,
    );

    expect(error).toMatchObject({ code: "not_supported", target: "local" });
    expect(runner.invocations).toEqual([]);
  });

  it("checks arguments before it reads the registry", async () => {
    const runner = new FakeCommandRunner();
    const backend = new CliBackend({
      runner,
      actsOnThisMachine: () => false,
      defaults: DEFAULTS,
      served: {
        includesLocal: true,
        allowedTargets: ["local"],
        inventory: () => Promise.reject(new Error("must not be read")),
      },
    });

    const error = await failureOf(backend, {
      ...AUTOMATION,
      args: { kind: "cli", positionals: [], flags: { on: "local" } as unknown as CliFlags },
    });

    expect(error.code).toBe("target_selection_rejected");
    expect(runner.invocations).toEqual([]);
  });
});

describe("CliBackend: a call read in a given run", () => {
  it("passes the run to the runner, takes the result's turn in it, and leaves it open", async () => {
    const runner = new FakeCommandRunner();
    const turns = new AnswerTurns();
    const steps: string[] = [];
    turns.watch((record) => record.kind === "grant" && steps.push(record.step));
    const answerRun = turns.open();

    await backendWith(runner).call(request({ options: { answerRun } }));
    await answerRun.turn("gate-redaction");

    expect(runner.invocations[0]?.run).toBe(answerRun);
    expect(steps).toEqual(["result", "gate-redaction"]);
  });

  it("opens and closes a run of its own when none is given", async () => {
    const runner = new FakeCommandRunner();

    await backendWith(runner).call(request());

    const own = runner.invocations[0]?.run;
    await expect(own?.turn("result")).rejects.toMatchObject({ reason: "closed" });
  });
});
