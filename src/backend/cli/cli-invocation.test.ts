import { afterEach, describe, expect, it } from "vitest";
import { parseTargetName } from "../../fleet/target.js";
import { clearSecretValues, REDACTED, registerSecretValues } from "../../redaction.js";
import { loadCliFixture, replayingProcessRunner } from "../../test-support/cli-fakes.js";
import { holdingScript } from "../../test-support/processes/process-scripts.js";
import { AnswerBudget, NEVER_REFUSED_CHARACTERS } from "../_shared/answer-budget.js";
import {
  ANSWER_MEMORY_FULL_MESSAGE,
  ANSWER_TEXT_LIMITS,
  ANSWER_TOO_LARGE_MESSAGE,
  REPLY_TOO_LARGE_CODE,
} from "../_shared/answer-limits.js";
import { AnswerSlots, FREE_ANSWER_BYTES, LARGE_ANSWER_SLOTS } from "../_shared/answer-slots.js";
import { AnswerTurns } from "../_shared/answer-turns.js";
import {
  ConcurrencyLimiter,
  QueueWaitAbortedError,
  QueueWaitTimedOutError,
} from "../_shared/concurrency-limiter.js";
import { AMBIENT_SELECTION_VARIABLES } from "../ambient-variables.js";
import { OrcaBackendError } from "../errors.js";
import {
  type CliInvocation,
  CliInvoker,
  createCliInvoker,
  MAX_CLI_STDOUT_BYTES,
} from "./cli-invocation.js";
import { longWaitSlotsFor } from "./long-waits.js";
import {
  KILL_GRACE_PERIOD_MS,
  PIPE_DRAIN_MS,
  type ProcessOutcome,
  type ProcessRunner,
  type ProcessRunRequest,
  runProcess,
  SERVER_PROCESS_SLOTS,
  START_FLOOR_MS,
} from "./process-runner.js";

const SEARCH = { surface: "cli", name: "search" } as const;
const INVOCATION: CliInvocation = {
  context: { target: parseTargetName("harness"), operation: { surface: "cli", name: "status" } },
  argv: ["status", "--json", "--environment=harness"],
  queueKey: "harness",
  timeoutMs: 5000,
};

/** A target's slots whose every wait fails with an error of their own. */
class BrokenLimiter extends ConcurrencyLimiter {
  constructor(private readonly error: Error) {
    super(1);
  }

  override async hold(): Promise<() => void> {
    throw this.error;
  }
}

/** An invoker over a fake process runner. */
function invokerWith(runProcess: ProcessRunner, limit = 1, answerSlots?: AnswerSlots): CliInvoker {
  return new CliInvoker({
    executable: "/path/to/orca-ide",
    environment: { PATH: "/usr/bin" },
    workingDirectory: "/",
    limiter: new ConcurrencyLimiter(limit),
    longWaitLimiter: new ConcurrencyLimiter(longWaitSlotsFor(limit)),
    runProcess,
    ...(answerSlots === undefined ? {} : { answerSlots }),
  });
}

/** A runner whose process printed the text and exited. */
function printing(stdout: string): ProcessRunner {
  return async () => ({ outcome: "exited", exitCode: 0, stdout, stderr: "" });
}

/** A wait short enough for a test, long enough to be sure it was waiting. */
const SHORT_WAIT_MS = 50;
/** How long a call stays queued behind another in the timing test. */
const QUEUED_MS = 200;

/** Room for a loaded machine between invoking a call and starting its process. */
const SCHEDULING_SLACK_MS = 1_000;

/** Slots per target in the long-wait tests: two for waits, one kept for ordinary calls. */
const SLOTS = 3;

/** A call that waits on purpose, named by its first argument. */
function longWait(name: string): CliInvocation {
  return { ...INVOCATION, argv: [name], isLongWait: true };
}

/** An ordinary call, named by its first argument. */
function ordinary(name: string): CliInvocation {
  return { ...INVOCATION, argv: [name] };
}

/** A runner that records each run's first argument and holds it until released. */
function holdingRunner() {
  const spawned: string[] = [];
  const releases: (() => void)[] = [];
  const runner: ProcessRunner = async (request) => {
    spawned.push(request.args[0] ?? "");
    await new Promise<void>((resolve) => releases.push(resolve));
    return { outcome: "exited", exitCode: 0, stdout: '{"ok":true,"result":{}}', stderr: "" };
  };
  const releaseAll = () => {
    for (const release of releases.splice(0)) {
      release();
    }
  };
  return { runner, spawned, releaseAll };
}

/** A runner that ends every run with an outcome other than a normal exit. */
function endingWith(outcome: ProcessOutcome): ProcessRunner {
  return async () => ({ outcome, exitCode: null, stdout: "", stderr: "" });
}

/** The error an invocation throws. */
async function failureOf(invoker: CliInvoker, invocation = INVOCATION): Promise<OrcaBackendError> {
  const error = await invoker.invoke(invocation).catch((caught: unknown) => caught);
  if (!(error instanceof OrcaBackendError)) {
    throw new Error("expected an OrcaBackendError");
  }
  return error;
}

afterEach(() => clearSecretValues());

describe("CliInvoker", () => {
  it("runs the argument list with the configured program, environment and directory", async () => {
    const { runner, requests } = replayingProcessRunner(loadCliFixture("status-paired"));

    await invokerWith(runner).invoke({ ...INVOCATION, signal: new AbortController().signal });

    expect(requests[0]).toMatchObject({
      executable: "/path/to/orca-ide",
      args: INVOCATION.argv,
      environment: { PATH: "/usr/bin" },
      workingDirectory: "/",
      kind: "call",
      slotKey: INVOCATION.queueKey,
      maxStdoutBytes: MAX_CLI_STDOUT_BYTES,
      signal: expect.any(AbortSignal),
    });
    expect(requests[0]?.timeoutMs).toBeLessThanOrEqual(INVOCATION.timeoutMs);
    expect(requests[0]?.timeoutMs).toBeGreaterThan(INVOCATION.timeoutMs - SCHEDULING_SLACK_MS);
  });

  it("returns the result and runtime id of a success", async () => {
    const { runner } = replayingProcessRunner(loadCliFixture("status-paired"));

    const outcome = await invokerWith(runner).invoke(INVOCATION);

    expect(outcome.runtimeId).toBe("00000000-0000-4000-8000-000000000002");
    expect(outcome.result).toMatchObject({ runtime: { appVersion: "1.4.302" } });
  });

  it("omits the runtime id when Orca names none", async () => {
    const { runner } = replayingProcessRunner(loadCliFixture("environment-list"));

    const outcome = await invokerWith(runner).invoke(INVOCATION);

    expect(outcome).not.toHaveProperty("runtimeId");
  });

  it("treats ok: true as success whatever the exit code", async () => {
    const fixture = {
      exitCode: 2,
      stdout: '{"ok":true,"result":{"status":"timed_out"}}',
      stderr: "",
    };
    const { runner } = replayingProcessRunner(fixture);

    const outcome = await invokerWith(runner).invoke(INVOCATION);

    expect(outcome.result).toEqual({ status: "timed_out" });
  });

  it("treats ok: false as failure whatever the exit code", async () => {
    const fixture = { exitCode: 0, stdout: '{"ok":false,"error":{"code":"x_failed"}}', stderr: "" };
    const { runner } = replayingProcessRunner(fixture);

    const error = await failureOf(invokerWith(runner));

    expect(error.code).toBe("orca_error");
  });

  it.each([
    [1, "plugin_invalid"],
    [3, "approval_required"],
  ])("maps a failure envelope with exit code %i", async (exitCode, orcaCode) => {
    const stdout = JSON.stringify({ ok: false, error: { code: orcaCode, message: "m" } });
    const { runner } = replayingProcessRunner({ exitCode, stdout, stderr: "" });

    const error = await failureOf(invokerWith(runner));

    expect(error.orcaCode).toBe(orcaCode);
  });

  it("redacts the result at the content level", async () => {
    registerSecretValues(["fake-registered-secret"]);
    // The blank row keeps the secret's row break away from `abc`: a row that starts with a
    // removed secret takes the last word of the row before with it.
    const tail = ["token = abc", "", "fake-registered-secret", "orca://pair?code=x"];
    const stdout = JSON.stringify({ ok: true, result: { tail } });
    const { runner } = replayingProcessRunner({ exitCode: 0, stdout, stderr: "" });

    const outcome = await invokerWith(runner).invoke(INVOCATION);

    expect(outcome.result).toEqual({ tail: ["token = abc", "", REDACTED, REDACTED] });
  });

  it("drops Orca's timing figure from a search answer before redacting it", async () => {
    const answer = { kind: "results", hits: [], durationMs: 3.2 };
    const stdout = JSON.stringify({ ok: true, result: answer });
    const { runner } = replayingProcessRunner({ exitCode: 0, stdout, stderr: "" });
    const search = { ...INVOCATION, context: { ...INVOCATION.context, operation: SEARCH } };

    const searched = await invokerWith(runner).invoke(search);
    const other = await invokerWith(runner).invoke(INVOCATION);

    expect(searched.result).toEqual({ kind: "results", hits: [] });
    expect(other.result).toEqual(answer);
  });

  it("maps a failure envelope through the error table", async () => {
    const { runner } = replayingProcessRunner(loadCliFixture("worktree-list-local-unavailable"));

    const error = await failureOf(invokerWith(runner));

    expect(error.code).toBe("target_unreachable");
    expect(error.target).toBe("harness");
  });

  it("reports output that is not an envelope as internal, without the output", async () => {
    const fixture = { exitCode: 1, stdout: "", stderr: "fake-secret leaked to stderr" };
    const { runner } = replayingProcessRunner(fixture);

    const error = await failureOf(invokerWith(runner));

    expect(error.code).toBe("internal");
    expect(error.message).toBe("The Orca CLI printed no JSON envelope (exit 1).");
  });

  it("names a signal when a malformed run has no exit code", async () => {
    const runner: ProcessRunner = async () => ({
      outcome: "exited",
      exitCode: null,
      stdout: "not json",
      stderr: "",
    });

    const error = await failureOf(invokerWith(runner));

    expect(error.message).toContain("exit signal");
  });

  it.each([
    ["timed_out", "timeout"],
    ["cancelled", "cancelled"],
    ["output_overflow", "internal"],
    ["spawn_failed", "backend_unavailable"],
  ] as const)("maps a run that %s to %s", async (outcome, code) => {
    const error = await failureOf(invokerWith(endingWith(outcome)));

    expect(error.code).toBe(code);
  });

  it("maps an abort while queued to cancelled, and never spawns it", async () => {
    let release = () => {};
    let spawned = 0;
    const runner: ProcessRunner = async () => {
      spawned += 1;
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      return { outcome: "exited", exitCode: 0, stdout: '{"ok":true}', stderr: "" };
    };
    const invoker = invokerWith(runner);
    const controller = new AbortController();

    const first = invoker.invoke(INVOCATION);
    const queued = failureOf(invoker, { ...INVOCATION, signal: controller.signal });
    controller.abort();
    const error = await queued;
    release();
    await first;

    expect(error).toMatchObject({
      code: "cancelled",
      serverNeverStarted: true,
      message: /did not run/,
    });
    expect(spawned).toBe(1);
  });

  it("keeps one of a target's slots for ordinary calls while long waits queue", async () => {
    const { runner, spawned, releaseAll } = holdingRunner();
    const invoker = invokerWith(runner, SLOTS);
    const waits = ["first", "second", "third"].map((name) => longWait(name));

    const running = [...waits, ordinary("ordinary")].map((each) => invoker.invoke(each));
    await new Promise((resolve) => setImmediate(resolve));
    const spawnedWhileHeld = [...spawned];
    releaseAll();
    await Promise.all(running.slice(0, 2));
    await new Promise((resolve) => setImmediate(resolve));
    releaseAll();
    await Promise.all(running);

    expect([...spawnedWhileHeld].sort()).toEqual(["first", "ordinary", "second"]);
    expect(spawned.at(-1)).toBe("third");
  });

  it("maps an abort while waiting for a long-wait slot to cancelled, and never spawns it", async () => {
    const { runner, spawned, releaseAll } = holdingRunner();
    const invoker = invokerWith(runner, 1);
    const controller = new AbortController();

    const first = invoker.invoke(longWait("first"));
    const queued = failureOf(invoker, { ...longWait("second"), signal: controller.signal });
    controller.abort();
    const error = await queued;
    releaseAll();
    await first;

    expect(error.code).toBe("cancelled");
    expect(spawned).toEqual(["first"]);
  });

  it("passes on an unexpected error from the runner", async () => {
    const runner: ProcessRunner = async () => {
      throw new TypeError("unexpected");
    };

    await expect(invokerWith(runner).invoke(INVOCATION)).rejects.toThrow(TypeError);
  });

  it("reports a run that never started as a timeout that did not run, in this server's own flag", async () => {
    const error = await failureOf(invokerWith(endingWith("not_started")));

    expect(error).toMatchObject({
      code: "timeout",
      message: expect.stringMatching(/did not run/),
      orcaData: { effectsApplied: false, requestSent: false },
      serverNeverStarted: true,
      retryable: true,
    });
  });

  it("reports a run withdrawn before it started as cancelled that did not run", async () => {
    const error = await failureOf(invokerWith(endingWith("withdrawn")));

    expect(error).toMatchObject({
      code: "cancelled",
      serverNeverStarted: true,
      message: /did not run/,
    });
  });

  it("never flags a run that started, nor an error whose Orca data says it was not sent", async () => {
    const stopped = await failureOf(invokerWith(endingWith("cancelled")));
    const unreachable = await failureOf(
      invokerWith(
        printing(
          JSON.stringify({
            ok: false,
            error: { code: "runtime_unavailable", message: "x", data: { requestSent: false } },
          }),
        ),
      ),
    );

    expect(stopped.serverNeverStarted).toBeUndefined();
    expect(unreachable.serverNeverStarted).toBeUndefined();
  });

  it("reports a call whose time ran out waiting for its target's slot as not run, and never spawns it", async () => {
    const { runner, spawned, releaseAll } = holdingRunner();
    const invoker = invokerWith(runner, 1);

    const first = invoker.invoke(ordinary("first"));
    const error = await failureOf(invoker, { ...ordinary("second"), timeoutMs: SHORT_WAIT_MS });
    releaseAll();
    await first;

    expect(error).toMatchObject({ code: "timeout", orcaData: { requestSent: false } });
    expect(spawned).toEqual(["first"]);
  });

  it.each([
    ["a cancelled wait's", new QueueWaitAbortedError()],
    ["a timed-out wait's", new QueueWaitTimedOutError()],
  ])(
    "throws on %s error that the runner raised once asked for a process, never as not started",
    async (_label, thrown) => {
      const invoker = invokerWith(async () => {
        throw thrown;
      });

      const ending = invoker.invoke(INVOCATION);

      await expect(ending).rejects.toBe(thrown);
    },
  );

  it("throws on an error of a target's slot wait that is not the wait ending, and runs nothing", async () => {
    const broken = new Error("The slots broke.");
    const spawned: ProcessRunRequest[] = [];
    const invoker = new CliInvoker({
      executable: "/path/to/orca-ide",
      environment: { PATH: "/usr/bin" },
      workingDirectory: "/",
      limiter: new BrokenLimiter(broken),
      longWaitLimiter: new ConcurrencyLimiter(1),
      runProcess: async (request) => {
        spawned.push(request);
        return { outcome: "exited", exitCode: 0, stdout: "", stderr: "" };
      },
    });

    const ending = invoker.invoke(INVOCATION);

    await expect(ending).rejects.toBe(broken);
    expect(spawned).toEqual([]);
  });

  it("counts the time a call waited for its target's slot against the time its process gets", async () => {
    const { runner, releaseAll } = holdingRunner();
    const requests: ProcessRunRequest[] = [];
    const invoker = invokerWith(async (request) => {
      requests.push(request);
      return await runner(request);
    }, 1);

    const first = invoker.invoke(ordinary("first"));
    const second = invoker.invoke(ordinary("second"));
    const secondAskedAt = performance.now();
    await new Promise((resolve) => setTimeout(resolve, QUEUED_MS));
    const firstReleasedAt = performance.now();
    releaseAll();
    await first;
    await new Promise((resolve) => setImmediate(resolve));
    releaseAll();
    await second;

    // The second call's clock started inside `invoke`, before `secondAskedAt`, on the clock read
    // here, and its process was asked for only after `firstReleasedAt`. The invoker rounds the
    // time left up to a whole millisecond, so this is the most it can give.
    const mostLeftMs = Math.ceil(INVOCATION.timeoutMs - (firstReleasedAt - secondAskedAt));
    expect(requests[1]?.timeoutMs).toBeLessThanOrEqual(mostLeftMs);
    expect(requests[1]).toMatchObject({ kind: "call", startFloorMs: START_FLOOR_MS });
  });

  it("gives a long wait's process the call's whole time however long it waited, in a long-wait slot", async () => {
    const { runner, requests } = replayingProcessRunner(loadCliFixture("status-paired"));

    await invokerWith(runner).invoke(longWait("terminal"));

    expect(requests[0]).toMatchObject({
      kind: "long-wait",
      processTimeoutMs: INVOCATION.timeoutMs,
    });
    expect(requests[0]?.startFloorMs).toBeUndefined();
  });

  it("ends a long wait as not run once it has spent its line time waiting, though its whole time is longer", async () => {
    const { runner, spawned, releaseAll } = holdingRunner();
    const invoker = invokerWith(runner, 1);

    const first = invoker.invoke(longWait("first"));
    const error = await failureOf(invoker, { ...longWait("second"), lineTimeoutMs: SHORT_WAIT_MS });
    releaseAll();
    await first;

    expect(error).toMatchObject({ code: "timeout", orcaData: { requestSent: false } });
    expect(spawned).toEqual(["first"]);
  });

  it("runs a machine command in a machine slot", async () => {
    const { runner, requests } = replayingProcessRunner(loadCliFixture("status-paired"));

    await invokerWith(runner).invoke({ ...INVOCATION, isMachineCommand: true });

    expect(requests[0]?.kind).toBe("machine");
  });
});

describe("createCliInvoker", () => {
  /** An invocation that makes a Node child print its own environment and directory. */
  const PRINT_ENVIRONMENT: CliInvocation = {
    ...INVOCATION,
    argv: [
      "-e",
      "process.stdout.write(JSON.stringify({ ok: true, result: { env: process.env, cwd: process.cwd() } }))",
    ],
  };

  it("starts the CLI with only the allow-listed environment, in a neutral directory", async () => {
    const variables: Record<string, string> = { PATH: "/usr/bin", NODE_OPTIONS: "--x" };
    for (const name of AMBIENT_SELECTION_VARIABLES) {
      variables[name] = "fake-ambient";
    }
    const invoker = createCliInvoker({
      concurrency: 2,
      cliPath: process.execPath,
      orcaUserDataPath: "/path/to/data/orca",
      variables,
    });

    const outcome = await invoker.invoke(PRINT_ENVIRONMENT);

    const child = outcome.result as { env: Record<string, string>; cwd: string };
    expect(child.env).toMatchObject({
      PATH: "/usr/bin",
      ORCA_USER_DATA_PATH: "/path/to/data/orca",
    });
    for (const name of [...AMBIENT_SELECTION_VARIABLES, "NODE_OPTIONS"]) {
      expect(child.env).not.toHaveProperty(name);
    }
    expect(child.cwd).toMatch(/^(\/|[A-Za-z]:\\)$/);
  });

  it("sizes this process's process slots from the setting, and leaves them be without one", () => {
    const before = SERVER_PROCESS_SLOTS.size;

    createCliInvoker({ concurrency: 2, processes: before + 1 });
    const sized = SERVER_PROCESS_SLOTS.size;
    createCliInvoker({ concurrency: 2 });
    const unchanged = SERVER_PROCESS_SLOTS.size;
    SERVER_PROCESS_SLOTS.resize(before);

    expect(sized).toBe(before + 1);
    expect(unchanged).toBe(before + 1);
  });

  it("falls back to the server's own environment, filtered, and Orca's default data directory", async () => {
    const invoker = createCliInvoker({ concurrency: 1, cliPath: process.execPath });

    const outcome = await invoker.invoke(PRINT_ENVIRONMENT);

    const child = outcome.result as { env: Record<string, string> };
    expect(Object.keys(child.env).filter((name) => name.startsWith("ORCA_"))).toEqual([]);
  });
});

describe("CliInvoker with real processes", () => {
  /** A deadline of a few hundred milliseconds. */
  const SHORT_TIMEOUT_MS = 300;
  /** Room for a loaded machine. */
  const SCHEDULING_SLACK_MS = 1_500;

  it("frees the target's slot at the deadline although a grandchild holds the output", async () => {
    const invoker = new CliInvoker({
      executable: process.execPath,
      environment: { PATH: process.env.PATH ?? "" },
      workingDirectory: process.cwd(),
      limiter: new ConcurrencyLimiter(1),
      longWaitLimiter: new ConcurrencyLimiter(1),
      runProcess,
    });
    const held = { ...INVOCATION, argv: ["-e", holdingScript()], timeoutMs: SHORT_TIMEOUT_MS };
    const envelope = JSON.stringify({ id: "1", ok: true, result: { next: true }, _meta: {} });
    const next = {
      ...INVOCATION,
      argv: ["-e", `process.stdout.write(${JSON.stringify(envelope)})`],
    };
    const started = performance.now();

    const [first, second] = await Promise.allSettled([invoker.invoke(held), invoker.invoke(next)]);

    expect(first).toMatchObject({ status: "rejected", reason: { code: "timeout" } });
    expect(second).toMatchObject({ status: "fulfilled", value: { result: { next: true } } });
    const bound = SHORT_TIMEOUT_MS + KILL_GRACE_PERIOD_MS + PIPE_DRAIN_MS + SCHEDULING_SLACK_MS;
    expect(performance.now() - started).toBeLessThan(bound);
  }, 15_000);
});

describe("CliInvoker with an answer too large to read", () => {
  const tooLarge = {
    code: "internal",
    orcaCode: REPLY_TOO_LARGE_CODE,
    message: ANSWER_TOO_LARGE_MESSAGE,
    target: INVOCATION.context.target,
    operation: INVOCATION.context.operation,
  };

  it("refuses output past the cap, saying the call ran", async () => {
    const error = await failureOf(invokerWith(endingWith("output_overflow")));

    expect(error).toMatchObject(tooLarge);
  });

  it("refuses an answer with more values than the budget, before parsing it", async () => {
    const values = "0,".repeat(ANSWER_TEXT_LIMITS.maxTokens);
    const stdout = `{"ok":true,"result":[${values}0]}`;

    const error = await failureOf(invokerWith(printing(stdout)));

    expect(error).toMatchObject(tooLarge);
  });

  it("refuses an answer nested deeper than the budget", async () => {
    const depth = ANSWER_TEXT_LIMITS.maxDepth;
    const stdout = `{"ok":true,"result":${"[".repeat(depth)}${"]".repeat(depth)}}`;

    const error = await failureOf(invokerWith(printing(stdout)));

    expect(error).toMatchObject(tooLarge);
  });

  it("refuses a string with more line breaks than the budget", async () => {
    const rows = "\\n".repeat(ANSWER_TEXT_LIMITS.maxTokensWithLineBreaks);
    const stdout = `{"ok":true,"result":"${rows}"}`;

    const error = await failureOf(invokerWith(printing(stdout)));

    expect(error).toMatchObject(tooLarge);
  });

  it("reads an answer of one long string", async () => {
    const text = "x".repeat(FREE_ANSWER_BYTES * 2);
    const stdout = JSON.stringify({ ok: true, result: { text } });

    const outcome = await invokerWith(printing(stdout)).invoke(INVOCATION);

    expect(outcome.result).toEqual({ text });
  });
});

describe("CliInvoker with the server's slots for large answers", () => {
  it(`lets output past ${FREE_ANSWER_BYTES} bytes be read only while the call holds a slot`, async () => {
    const admitted: string[] = [];
    const releases = new Map<string, () => void>();
    const runner: ProcessRunner = async (request) => {
      await request.largeOutput?.admit();
      const name = request.args[0] ?? "";
      admitted.push(name);
      await new Promise<void>((resolve) => releases.set(name, resolve));
      return { outcome: "exited", exitCode: 0, stdout: '{"ok":true,"result":{}}', stderr: "" };
    };
    const invoker = invokerWith(runner, 2, new AnswerSlots(1));

    const first = invoker.invoke(ordinary("first"));
    const second = invoker.invoke(ordinary("second"));
    await new Promise((resolve) => setImmediate(resolve));
    const admittedWhileFirstHeld = [...admitted];
    releases.get("first")?.();
    await first;
    await new Promise((resolve) => setImmediate(resolve));
    releases.get("second")?.();
    await second;

    expect(admittedWhileFirstHeld).toEqual(["first"]);
    expect(admitted).toEqual(["first", "second"]);
  });

  it("reads one target's large outputs one at a time while the server has slots free", async () => {
    const admitted: string[] = [];
    let finish: () => void = () => undefined;
    const finished = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const runner: ProcessRunner = async (request) => {
      await request.largeOutput?.admit();
      admitted.push(request.args[0] ?? "");
      await finished;
      return { outcome: "exited", exitCode: 0, stdout: '{"ok":true,"result":{}}', stderr: "" };
    };
    const invoker = invokerWith(runner, 3, new AnswerSlots(LARGE_ANSWER_SLOTS));
    const otherTarget = { ...ordinary("other target"), queueKey: "other" };

    const calls = [ordinary("first"), ordinary("second"), otherTarget].map((invocation) =>
      invoker.invoke(invocation),
    );
    await new Promise((resolve) => setImmediate(resolve));
    const admittedAtOnce = [...admitted];
    finish();
    await Promise.all(calls);

    expect(admittedAtOnce).toEqual(["first", "other target"]);
    expect(admitted).toEqual(["first", "other target", "second"]);
  });

  it("frees the slot of a call that failed", async () => {
    const slots = new AnswerSlots(1);
    const runner: ProcessRunner = async (request) => {
      await request.largeOutput?.admit();
      return { outcome: "exited", exitCode: 0, stdout: "not json", stderr: "" };
    };
    const invoker = invokerWith(runner, 1, slots);
    await failureOf(invoker);

    const free = await slots.hold(INVOCATION.queueKey);

    expect(free).toBeTypeOf("function");
  });
});

describe("CliInvoker: a call read in a given run", () => {
  it("keeps the answer's slot in the run until the run closes, and marks the answer heavy", async () => {
    const slots = new AnswerSlots(1);
    const runner: ProcessRunner = async (request) => {
      await request.largeOutput?.admit();
      return { outcome: "exited", exitCode: 0, stdout: '{"ok":true,"result":{}}', stderr: "" };
    };
    const run = new AnswerTurns().open();

    await invokerWith(runner, 1, slots).invoke({ ...INVOCATION, run });
    const blocked = await slots
      .hold(INVOCATION.queueKey, AbortSignal.timeout(50))
      .catch(() => "still held");

    expect(blocked).toBe("still held");
    expect(run.isHeavy).toBe(true);
    run.close();
    const release = await slots.hold(INVOCATION.queueKey, AbortSignal.timeout(5_000));
    release();
  });

  it("takes its turns in the server's queue when built with one", async () => {
    const turns = new AnswerTurns();
    const steps: string[] = [];
    turns.watch((record) => record.kind === "grant" && steps.push(record.step));
    const invoker = createCliInvoker({ concurrency: 1, cliPath: process.execPath, turns });

    await invoker.invoke({
      ...INVOCATION,
      argv: ["-e", "process.stdout.write(JSON.stringify({ ok: true, result: { n: 1 } }))"],
    });

    expect(steps).toEqual(["count-and-parse"]);
  });
});

describe("CliInvoker: the server's budget for answer text", () => {
  /** A budget whose half for one target is the never-refused size: longer output is refused. */
  const SMALL_BUDGET = 2 * NEVER_REFUSED_CHARACTERS;
  const ENVELOPE = '{"ok":true,"result":{}}';

  /** An invoker over a fake process runner, charging answers to this budget. */
  function invokerCharging(runProcess: ProcessRunner, answerBudget: AnswerBudget): CliInvoker {
    return new CliInvoker({
      executable: "/path/to/orca-ide",
      environment: { PATH: "/usr/bin" },
      workingDirectory: "/",
      limiter: new ConcurrencyLimiter(1),
      longWaitLimiter: new ConcurrencyLimiter(longWaitSlotsFor(1)),
      runProcess,
      answerBudget,
    });
  }

  /** Closes a run and waits the hop after which it has freed what it kept. */
  async function closed(run: { close(): void }): Promise<void> {
    run.close();
    await new Promise((resolve) => setImmediate(resolve));
  }

  it("charges a finished run's output to its target, and gives it back when the run closes", async () => {
    const budget = new AnswerBudget();
    const run = new AnswerTurns().open();

    await invokerCharging(printing(ENVELOPE), budget).invoke({ ...INVOCATION, run });
    const heldInRun = budget.heldBy(INVOCATION.queueKey);
    await closed(run);

    expect({ heldInRun, after: budget.heldCharacters }).toEqual({
      heldInRun: ENVELOPE.length,
      after: 0,
    });
  });

  it("drops output the budget refuses, before its turn, saying the call ran", async () => {
    const turns = new AnswerTurns();
    const steps: string[] = [];
    turns.watch((record) => record.kind === "grant" && steps.push(record.step));
    const run = turns.open();
    const stdout = JSON.stringify({ ok: true, result: "x".repeat(NEVER_REFUSED_CHARACTERS) });
    const invoker = invokerCharging(printing(stdout), new AnswerBudget(SMALL_BUDGET));

    const error = await failureOf(invoker, { ...INVOCATION, run });
    await closed(run);

    expect(error).toMatchObject({
      code: "internal",
      orcaCode: REPLY_TOO_LARGE_CODE,
      message: ANSWER_MEMORY_FULL_MESSAGE,
      retryable: false,
    });
    expect(error.serverNeverStarted).not.toBe(true);
    expect(steps).toEqual([]);
  });

  it("takes nothing for a run that ended without an envelope to read", async () => {
    const budget = new AnswerBudget();
    const run = new AnswerTurns().open();

    await failureOf(invokerCharging(endingWith("timed_out"), budget), { ...INVOCATION, run });

    expect(budget.heldCharacters).toBe(0);
    await closed(run);
  });

  it("charges the budget it is built with", async () => {
    const answerBudget = new AnswerBudget();
    const run = new AnswerTurns().open();
    const invoker = createCliInvoker({ concurrency: 1, cliPath: process.execPath, answerBudget });

    await invoker.invoke({
      ...INVOCATION,
      run,
      argv: ["-e", `process.stdout.write(${JSON.stringify(ENVELOPE)})`],
    });

    expect(answerBudget.heldCharacters).toBe(ENVELOPE.length);
    await closed(run);
  });
});
