import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  type FakeHostResponder,
  FakeSandboxHost,
  NEVER,
  succeed,
} from "../../test-support/sandbox/fake-host.js";
import type { HostAnswer } from "../host.js";
import { resolveSandboxLimits, type SandboxLimits, STOP_GRACE_MS } from "../limits.js";
import {
  type HostMessage,
  isStopRequested,
  SANDBOX_WORKER_MARK,
  type SandboxWorkerData,
} from "../protocol.js";
import { failure, type SandboxRunResult } from "./run-result.js";
import { runScript } from "./script-run.js";
import { loadQuickJSModule } from "./wasm-module.js";
import type { SandboxWorkerHandle } from "./worker-launcher.js";

type WorkerEvent = "message" | "error" | "exit";

/** A stand-in for the worker thread: the test speaks for the worker. */
class FakeWorker implements SandboxWorkerHandle {
  readonly posted: HostMessage[] = [];
  isTerminated = false;
  private readonly listeners = new Map<WorkerEvent, ((value: never) => void)[]>();

  constructor(
    readonly data: SandboxWorkerData,
    private readonly failToTerminate = false,
  ) {}

  on(event: WorkerEvent, listener: (value: never) => void): this {
    this.listeners.set(event, [...(this.listeners.get(event) ?? []), listener]);
    return this;
  }

  postMessage(message: HostMessage): void {
    this.posted.push(message);
  }

  terminate(): Promise<number> {
    this.isTerminated = true;
    return this.failToTerminate ? Promise.reject(new Error("already gone")) : Promise.resolve(1);
  }

  /** Sends a message as the worker. */
  send(message: unknown): void {
    this.emit("message", message);
  }

  emit(event: WorkerEvent, value: unknown): void {
    for (const listener of this.listeners.get(event) ?? []) {
      listener(value as never);
    }
  }

  get answers(): HostMessage[] {
    return this.posted.filter((message) => message.kind === "answer");
  }

  get isStopRequested(): boolean {
    return isStopRequested(new Int32Array(this.data.stopSignal));
  }
}

interface RunSetup {
  readonly respond?: FakeHostResponder;
  readonly limits?: Partial<SandboxLimits>;
  readonly signal?: AbortSignal;
  readonly failToTerminate?: boolean;
}

let wasmModule: WebAssembly.Module;

beforeAll(async () => {
  wasmModule = await loadQuickJSModule();
});

afterEach(() => {
  vi.useRealTimers();
});

function startRun(setup: RunSetup = {}): {
  result: Promise<SandboxRunResult>;
  worker: FakeWorker;
  host: FakeSandboxHost;
} {
  const host = new FakeSandboxHost(setup.respond);
  let worker: FakeWorker | undefined;
  const result = runScript({
    script: "return 1",
    host,
    limits: resolveSandboxLimits(setup.limits),
    wasmModule,
    launcher: (data) => {
      worker = new FakeWorker(data, setup.failToTerminate);
      return worker;
    },
    ...(setup.signal ? { signal: setup.signal } : {}),
  });
  return { result, worker: worker as FakeWorker, host };
}

function call(sequence: number, args = '["local","cli:worktree list"]'): unknown {
  return { kind: "call", sequence, function: "run", arguments: args };
}

const FINISHED_STOPPED = { kind: "finished", outcome: { status: "stopped" } };

/** A host that answers `failed` once the run aborts the call, as a host honouring the signal. */
const ANSWERS_ON_ABORT: FakeHostResponder = (made) =>
  new Promise<HostAnswer>((resolve) => {
    made.context.signal.addEventListener("abort", () =>
      resolve({ status: "failed", code: "aborted", message: "Aborted." }),
    );
  });

describe("runScript: starting and finishing", () => {
  it("starts the worker with the script, the module and the limits it applies", () => {
    const { worker } = startRun({ limits: { hostCalls: 7, outputBytes: 99 } });

    expect(worker.data).toMatchObject({
      mark: SANDBOX_WORKER_MARK,
      script: "return 1",
      wasmModule,
      limits: { argumentLength: 65_536, resultLength: 1_048_576, outputBytes: 99, hostCalls: 7 },
    });
  });

  it("completes with the worker's outcome and ends the thread", async () => {
    const { result, worker } = startRun();

    worker.send({ kind: "output", text: "hi", truncated: false });
    worker.send({ kind: "finished", outcome: { status: "returned", result: "[1]" } });

    expect(await result).toMatchObject({
      outcome: { status: "completed", result: [1] },
      calls: [],
      output: { lines: ["hi"], truncated: false },
    });
    expect(worker.isTerminated).toBe(true);
  });

  it("hands out the result even when ending the thread fails", async () => {
    const { result, worker } = startRun({ failToTerminate: true });

    worker.send({ kind: "finished", outcome: { status: "returned" } });

    expect((await result).outcome).toEqual({ status: "completed" });
  });

  it("reports a worker that cannot be started as unavailable", async () => {
    const result = await runScript({
      script: "return 1",
      host: new FakeSandboxHost(),
      limits: resolveSandboxLimits(),
      wasmModule,
      launcher: () => {
        throw new Error("cannot start /path/to/data/sandbox-worker.js");
      },
    });

    expect(result.outcome).toEqual(failure("sandbox_unavailable"));
  });
});

describe("runScript: host calls", () => {
  it("answers a call with the host's value and records it", async () => {
    const { result, worker, host } = startRun({ respond: () => succeed({ worktrees: [] }) });

    worker.send(call(1));
    await vi.waitFor(() => expect(worker.answers).toHaveLength(1));
    worker.send({ kind: "finished", outcome: { status: "returned" } });

    expect(worker.answers).toEqual([
      { kind: "answer", sequence: 1, ok: true, value: '{"worktrees":[]}' },
    ]);
    expect(host.calls[0]?.request).toEqual({ target: "local", operation: "cli:worktree list" });
    expect((await result).calls).toMatchObject([
      {
        sequence: 1,
        function: "run",
        arguments: ["local", "cli:worktree list"],
        status: "succeeded",
      },
    ]);
  });

  it("passes the host the time left before the deadline", async () => {
    const { worker, host } = startRun({ limits: { wallTimeMs: 5_000 } });

    worker.send(call(1));
    await vi.waitFor(() => expect(host.calls).toHaveLength(1));

    const remainingMs = host.calls[0]?.context.remainingMs ?? 0;
    expect(remainingMs).toBeGreaterThan(0);
    expect(remainingMs).toBeLessThanOrEqual(5_000);
    worker.send({ kind: "finished", outcome: { status: "returned" } });
  });

  it("refuses a call of the wrong shape without asking the host", async () => {
    const { result, worker, host } = startRun();

    worker.send(call(1, "[1]"));
    worker.send({ kind: "finished", outcome: { status: "returned" } });

    expect(host.calls).toEqual([]);
    expect(worker.answers).toMatchObject([{ sequence: 1, ok: false, code: "invalid_arguments" }]);
    expect((await result).calls).toMatchObject([
      { sequence: 1, arguments: [1], status: "refused" },
    ]);
  });

  it("refuses the call past the limit and stops the run", async () => {
    const { result, worker } = startRun({ respond: NEVER, limits: { hostCalls: 1 } });

    worker.send(call(1));
    worker.send(call(2));
    worker.send(FINISHED_STOPPED);

    expect(worker.isStopRequested).toBe(true);
    expect(worker.posted).toContainEqual({ kind: "stop" });
    expect(await result).toMatchObject({
      outcome: failure("host_call_limit"),
      calls: [
        { sequence: 1, status: "running" },
        { sequence: 2, status: "refused", error: { code: "host_call_limit" } },
      ],
    });
  });

  it("records a call asked for after the stop as refused, and answers nothing", async () => {
    const { result, worker } = startRun({ limits: { wallTimeMs: 1 } });
    await vi.waitFor(() => expect(worker.isStopRequested).toBe(true));

    worker.send(call(1));
    worker.send(FINISHED_STOPPED);

    expect(worker.answers).toEqual([]);
    expect(await result).toMatchObject({
      outcome: failure("deadline"),
      calls: [{ sequence: 1, status: "refused", error: { code: "script_stopped" } }],
    });
  });

  it("keeps a call running at the stop as running, even when the host answers after", async () => {
    const controller = new AbortController();
    const { result, worker, host } = startRun({
      respond: ANSWERS_ON_ABORT,
      signal: controller.signal,
    });
    worker.send(call(1));
    await vi.waitFor(() => expect(host.calls).toHaveLength(1));

    controller.abort();
    await vi.waitFor(() => expect(host.calls[0]?.context.signal.aborted).toBe(true));
    worker.send(FINISHED_STOPPED);

    expect(await result).toMatchObject({
      outcome: failure("cancelled"),
      calls: [{ status: "running" }],
    });
    expect(worker.answers).toEqual([]);
  });

  it("changes nothing when the host answers after the result is out", async () => {
    let answer: (value: HostAnswer) => void = () => undefined;
    const { result, worker } = startRun({
      respond: () => new Promise((resolve) => (answer = resolve)),
    });
    worker.send(call(1));
    await vi.waitFor(() => expect(worker.posted).toEqual([]));

    worker.send({ kind: "finished", outcome: { status: "returned" } });
    const done = await result;
    answer(succeed(1));
    await new Promise((resolve) => setImmediate(resolve));

    expect(done.calls).toMatchObject([{ status: "running" }]);
    expect(worker.answers).toEqual([]);
  });
});

describe("runScript: a worker that breaks the protocol", () => {
  it.each([
    ["a message that does not fit", { kind: "exec", command: "ls" }],
    ["a call out of order", call(2)],
  ])("stops the run on %s", async (_case, message) => {
    const { result, worker } = startRun();

    worker.send(message);
    worker.send(FINISHED_STOPPED);

    expect(await result).toMatchObject({ outcome: failure("sandbox_failed"), calls: [] });
  });

  it("does not record calls past one over the limit", async () => {
    const { result, worker } = startRun({ respond: NEVER, limits: { hostCalls: 1 } });

    for (let sequence = 1; sequence <= 5; sequence += 1) {
      worker.send(call(sequence));
    }
    worker.send(FINISHED_STOPPED);

    expect((await result).calls.map((record) => record.sequence)).toEqual([1, 2]);
  });

  it("reports a worker that says it stopped when the server did not stop it", async () => {
    const { result, worker } = startRun();

    worker.send(FINISHED_STOPPED);

    expect((await result).outcome).toEqual(failure("sandbox_failed"));
  });

  it("ignores messages once the result is out", async () => {
    const { result, worker } = startRun();

    worker.send({ kind: "finished", outcome: { status: "returned" } });
    worker.send({ kind: "output", text: "late", truncated: false });

    expect((await result).output.lines).toEqual([]);
  });
});

describe("runScript: the worker thread failing", () => {
  it("reports a thread out of heap as the memory limit", async () => {
    const { result, worker } = startRun();

    worker.emit("error", Object.assign(new Error("heap"), { code: "ERR_WORKER_OUT_OF_MEMORY" }));

    expect((await result).outcome).toEqual(failure("memory_limit"));
  });

  it("reports any other thread error, or an exit before finishing, as a failure", async () => {
    const errored = startRun();
    const exited = startRun();

    errored.worker.emit("error", new Error("at /path/to/data"));
    exited.worker.emit("exit", 1);

    expect((await errored.result).outcome).toEqual(failure("sandbox_failed"));
    expect((await exited.result).outcome).toEqual(failure("sandbox_failed"));
  });

  it("keeps the stop's reason when the thread fails after it", async () => {
    const controller = new AbortController();
    const { result, worker } = startRun({ signal: controller.signal });

    controller.abort();
    worker.emit("exit", 1);

    expect((await result).outcome).toEqual(failure("cancelled"));
  });
});

describe("runScript: stopping", () => {
  it("stops at once when cancelled before it starts", async () => {
    const controller = new AbortController();
    controller.abort();

    const { result, worker } = startRun({ signal: controller.signal });
    worker.send(FINISHED_STOPPED);

    expect(worker.posted).toEqual([{ kind: "stop" }]);
    expect((await result).outcome).toEqual(failure("cancelled"));
  });

  it("ends the thread when the worker does not finish within the grace period", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const { result, worker } = startRun({ limits: { wallTimeMs: 10 } });

    vi.advanceTimersByTime(10);
    expect(worker.isStopRequested).toBe(true);
    vi.advanceTimersByTime(STOP_GRACE_MS);

    expect((await result).outcome).toEqual(failure("deadline"));
    expect(worker.isTerminated).toBe(true);
  });
});

describe("runScript: calls in flight", () => {
  it("runs at most the limit at once; the rest wait their turn, in the order asked", async () => {
    const answers: ((value: HostAnswer) => void)[] = [];
    const respond = () => new Promise<HostAnswer>((resolve) => answers.push(resolve));
    const { result, worker, host } = startRun({ respond, limits: { hostCallsInFlight: 2 } });

    for (let sequence = 1; sequence <= 4; sequence += 1) {
      worker.send(call(sequence));
    }
    await vi.waitFor(() => expect(host.calls).toHaveLength(2));
    answers[1]?.(succeed("second"));
    await vi.waitFor(() => expect(host.calls).toHaveLength(3));
    answers[0]?.(succeed("first"));
    await vi.waitFor(() => expect(host.calls).toHaveLength(4));
    answers[2]?.(succeed("third"));
    answers[3]?.(succeed("fourth"));
    await vi.waitFor(() => expect(worker.answers).toHaveLength(4));
    worker.send({ kind: "finished", outcome: { status: "returned" } });

    expect(worker.answers.map((answer) => answer.kind === "answer" && answer.sequence)).toEqual([
      2, 1, 3, 4,
    ]);
    expect((await result).calls.map((record) => record.status)).toEqual(Array(4).fill("succeeded"));
  });

  it("starts no waiting call once stopped, and records the waiting ones as refused", async () => {
    const controller = new AbortController();
    const { result, worker, host } = startRun({
      respond: ANSWERS_ON_ABORT,
      limits: { hostCallsInFlight: 1 },
      signal: controller.signal,
    });
    worker.send(call(1));
    worker.send(call(2));
    await vi.waitFor(() => expect(host.calls).toHaveLength(1));

    controller.abort();
    await new Promise((resolve) => setImmediate(resolve));
    worker.send(FINISHED_STOPPED);

    expect(host.calls).toHaveLength(1);
    expect((await result).calls).toMatchObject([
      { sequence: 1, status: "running" },
      { sequence: 2, status: "refused", error: { code: "script_stopped" } },
    ]);
  });

  it("records a call still waiting when the script returns as refused", async () => {
    const { result, worker } = startRun({ respond: NEVER, limits: { hostCallsInFlight: 1 } });

    worker.send(call(1));
    worker.send(call(2));
    worker.send({ kind: "finished", outcome: { status: "returned" } });

    expect((await result).calls.map((record) => record.status)).toEqual(["running", "refused"]);
  });

  it("counts waiting calls toward the call limit", async () => {
    const { result, worker, host } = startRun({
      respond: NEVER,
      limits: { hostCalls: 2, hostCallsInFlight: 1 },
    });

    worker.send(call(1));
    worker.send(call(2));
    worker.send(call(3));
    worker.send(FINISHED_STOPPED);

    expect(host.calls).toHaveLength(1);
    expect(await result).toMatchObject({
      outcome: failure("host_call_limit"),
      calls: [
        { sequence: 1, status: "running" },
        { sequence: 2, status: "refused", error: { code: "script_stopped" } },
        { sequence: 3, status: "refused", error: { code: "host_call_limit" } },
      ],
    });
  });
});
