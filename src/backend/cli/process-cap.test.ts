import { afterEach, describe, expect, it } from "vitest";
import { parseTargetName } from "../../fleet/target.js";
import { waitFor } from "../../test-support/_shared/wait-for.js";
import { type StandInBehaviour, StandInCli } from "../../test-support/processes/stand-in-cli.js";
import { ConcurrencyLimiter, ProcessSlots } from "../_shared/concurrency-limiter.js";
import { OrcaBackendError } from "../errors.js";
import { type CliInvocation, CliInvoker } from "./cli-invocation.js";
import { longWaitSlotsFor } from "./long-waits.js";
import { RunningProcesses } from "./process-groups.js";
import { type ProcessHost, runProcess } from "./process-runner.js";

/** How long an answering run of the stand-in takes. */
const ANSWER_MS = 150;
/** A test that starts dozens of processes needs more than vitest's default five seconds. */
const LONG_TEST_MS = 30_000;
/** A call's time in these tests, unless a test sets its own. */
const CALL_TIMEOUT_MS = 20_000;

/** Stand-ins made by the test, removed after it. */
const standIns: StandInCli[] = [];
/** Runs a test leaves holding, stopped after it. */
const controllers: AbortController[] = [];

/** Stops every run the test made through {@link callOf}. */
function stopAll(): void {
  for (const controller of controllers.splice(0)) {
    controller.abort();
  }
}

/** Lets a call reach the line it is to be stopped in. */
const IN_LINE_MS = 100;

afterEach(() => {
  stopAll();
  for (const standIn of standIns.splice(0)) {
    standIn.remove();
  }
});

/** The real invoker, limiters and runner over a pool of the given size and the stand-in CLI. */
function composition(processes: number, perTarget: number) {
  const slots = new ProcessSlots(processes);
  const host: ProcessHost = {
    platform: process.platform,
    running: new RunningProcesses({ on: () => undefined }),
    slots,
  };
  const invoker = new CliInvoker({
    executable: process.execPath,
    environment: { PATH: process.env.PATH ?? "" },
    workingDirectory: process.cwd(),
    limiter: new ConcurrencyLimiter(perTarget),
    longWaitLimiter: new ConcurrencyLimiter(longWaitSlotsFor(perTarget)),
    runProcess: (request) => runProcess(request, host),
  });
  const standIn = new StandInCli();
  standIns.push(standIn);
  return { slots, invoker, standIn };
}

/** What one call does and how it is made. */
interface CallShape {
  readonly target: string;
  readonly name: string;
  readonly behaviour?: StandInBehaviour;
  readonly isLongWait?: boolean;
  readonly isMachineCommand?: boolean;
  readonly timeoutMs?: number;
  readonly signal?: AbortSignal;
}

/** An invocation of the stand-in on a target, with a signal the test stops it by. */
function callOf(standIn: StandInCli, shape: CallShape): CliInvocation {
  const controller = new AbortController();
  controllers.push(controller);
  return {
    context: {
      target: parseTargetName(shape.target),
      operation: { surface: "cli", name: "status" },
    },
    argv: standIn.argsFor(shape.behaviour ?? "answer", shape.name, ANSWER_MS),
    queueKey: shape.isMachineCommand === true ? ":machine" : shape.target,
    timeoutMs: shape.timeoutMs ?? CALL_TIMEOUT_MS,
    signal: shape.signal ?? controller.signal,
    ...(shape.isLongWait === true ? { isLongWait: true } : {}),
    ...(shape.isMachineCommand === true ? { isMachineCommand: true } : {}),
  };
}

/** How a call ended: its answer's name, or its error's code. */
async function endOf(invoker: CliInvoker, invocation: CliInvocation): Promise<string> {
  try {
    const outcome = await invoker.invoke(invocation);
    return (outcome.result as { name: string }).name;
  } catch (error) {
    return error instanceof OrcaBackendError ? error.code : "thrown";
  }
}

/** Waits until a run of this name has started. */
async function startedRun(standIn: StandInCli, name: string): Promise<void> {
  await waitFor(async () => (standIn.hasStarted(name) ? true : undefined), {
    waitingFor: `${name} to start`,
    intervalMs: 10,
  });
}

/** The names `prefix-0` to `prefix-<count - 1>`. */
function names(prefix: string, count: number): string[] {
  return Array.from({ length: count }, (_, index) => `${prefix}-${index}`);
}

describe("the server's process cap, through the real invoker and runner", () => {
  it(
    "never runs more processes than the cap, however many targets call",
    async () => {
      const { invoker, standIn } = composition(4, 4);
      const calls = ["alpha", "bravo", "charlie", "delta", "echo"].flatMap((target) =>
        names(target, 4).map((name) => callOf(standIn, { target, name })),
      );

      const ends = await Promise.all(calls.map((call) => endOf(invoker, call)));

      expect(ends).toEqual(calls.map((call) => call.argv[3]));
      expect(standIn.peak()).toBeLessThanOrEqual(3);
    },
    LONG_TEST_MS,
  );

  it(
    "runs the listing while calls hold every other slot",
    async () => {
      const { slots, invoker, standIn } = composition(3, 2);
      const holds = ["alpha", "bravo"].map((target) =>
        endOf(invoker, callOf(standIn, { target, name: target, behaviour: "hold" })),
      );
      await Promise.all(["alpha", "bravo"].map((name) => startedRun(standIn, name)));

      const listing = await endOf(
        invoker,
        callOf(standIn, { target: "local", name: "listing", isMachineCommand: true }),
      );
      const heldMeanwhile = slots.inUse.call;
      stopAll();
      await Promise.all(holds);

      expect(listing).toBe("listing");
      expect(heldMeanwhile).toBe(2);
      expect(standIn.peak()).toBe(3);
    },
    LONG_TEST_MS,
  );

  it(
    "keeps waits on many targets to their limit, so an ordinary call behind a queued wait is answered",
    async () => {
      const { slots, invoker, standIn } = composition(4, 4);
      const waits = ["alpha", "bravo", "charlie"].map((target) =>
        endOf(
          invoker,
          callOf(standIn, { target, name: target, behaviour: "hold", isLongWait: true }),
        ),
      );
      await Promise.all(["alpha", "bravo"].map((name) => startedRun(standIn, name)));

      const ordinary = await endOf(invoker, callOf(standIn, { target: "delta", name: "ordinary" }));
      const listing = await endOf(
        invoker,
        callOf(standIn, { target: "local", name: "listing", isMachineCommand: true }),
      );
      const isThirdWaitStarted = standIn.hasStarted("charlie");
      const waitsHeld = slots.inUse["long-wait"];
      stopAll();
      await Promise.all(waits);

      expect([ordinary, listing]).toEqual(["ordinary", "listing"]);
      expect(isThirdWaitStarted).toBe(false);
      expect(waitsHeld).toBe(2);
    },
    LONG_TEST_MS,
  );

  it(
    "serves another target's call at the next free slot, ahead of a flood on one target",
    async () => {
      const { invoker, standIn } = composition(3, 2);
      const flood = names("flood", 8).map((name) =>
        endOf(invoker, callOf(standIn, { target: "alpha", name })),
      );
      await Promise.all(["flood-0", "flood-1"].map((name) => startedRun(standIn, name)));

      const other = await endOf(invoker, callOf(standIn, { target: "bravo", name: "other" }));
      await Promise.all(flood);

      const order = standIn.startedNames();
      expect(other).toBe("other");
      expect(order.indexOf("other")).toBeLessThan(order.indexOf("flood-3"));
    },
    LONG_TEST_MS,
  );

  it(
    "reports a call whose time ran out waiting for a server slot as not run, and starts nothing for it",
    async () => {
      const { invoker, standIn } = composition(3, 2);
      const holds = ["alpha", "bravo"].map((target) =>
        endOf(invoker, callOf(standIn, { target, name: target, behaviour: "hold" })),
      );
      await Promise.all(["alpha", "bravo"].map((name) => startedRun(standIn, name)));

      const error = await invoker
        .invoke(callOf(standIn, { target: "charlie", name: "late", timeoutMs: 300 }))
        .catch((caught: unknown) => caught);
      stopAll();
      await Promise.all(holds);

      expect(error).toMatchObject({ code: "timeout", orcaData: { requestSent: false } });
      expect(standIn.hasStarted("late")).toBe(false);
    },
    LONG_TEST_MS,
  );

  it(
    "frees each slot once whichever way a call ends",
    async () => {
      const { slots, invoker, standIn } = composition(3, 1);
      const holding = new AbortController();
      const hold = endOf(
        invoker,
        callOf(standIn, {
          target: "alpha",
          name: "hold",
          behaviour: "hold",
          signal: holding.signal,
        }),
      );
      const other = endOf(
        invoker,
        callOf(standIn, { target: "bravo", name: "bravo-hold", behaviour: "hold" }),
      );
      await Promise.all(["hold", "bravo-hold"].map((name) => startedRun(standIn, name)));
      const leavingTarget = new AbortController();
      const leavingServer = new AbortController();

      const waiting = [
        endOf(
          invoker,
          callOf(standIn, { target: "alpha", name: "target-cancel", signal: leavingTarget.signal }),
        ),
        endOf(invoker, callOf(standIn, { target: "alpha", name: "target-late", timeoutMs: 200 })),
        endOf(
          invoker,
          callOf(standIn, {
            target: "charlie",
            name: "server-cancel",
            signal: leavingServer.signal,
          }),
        ),
        endOf(invoker, callOf(standIn, { target: "delta", name: "server-late", timeoutMs: 200 })),
      ];
      await new Promise((resolve) => setTimeout(resolve, IN_LINE_MS));
      leavingTarget.abort();
      leavingServer.abort();
      const waitedOut = await Promise.all(waiting);
      holding.abort();
      stopAll();
      const ran = [
        await hold,
        await other,
        await endOf(invoker, callOf(standIn, { target: "alpha", name: "answered" })),
        await endOf(
          invoker,
          callOf(standIn, { target: "alpha", name: "failed", behaviour: "fail" }),
        ),
        await endOf(
          invoker,
          callOf(standIn, { target: "alpha", name: "slow", behaviour: "hold", timeoutMs: 300 }),
        ),
      ];

      expect(waitedOut).toEqual(["cancelled", "timeout", "cancelled", "timeout"]);
      expect(ran).toEqual(["cancelled", "cancelled", "answered", "orca_error", "timeout"]);
      expect(slots.inUse).toEqual({ machine: 0, call: 0, "long-wait": 0 });
      const again = await Promise.all(
        ["alpha", "bravo"].map((target) =>
          endOf(invoker, callOf(standIn, { target, name: `${target}-again` })),
        ),
      );
      expect(again).toEqual(["alpha-again", "bravo-again"]);
      expect(standIn.peak()).toBeLessThanOrEqual(2);
    },
    LONG_TEST_MS,
  );
});
