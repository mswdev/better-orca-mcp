import type { QuickJSContext } from "quickjs-emscripten-core";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import {
  DEFAULT_WORKER_LIMITS,
  FakeGuestChannel,
  LeakCheckedQuickJS,
  runInProcess,
} from "../../test-support/sandbox/in-process.js";
import { GuestCalls } from "./guest-calls.js";
import { GuestPrelude } from "./guest-prelude.js";
import { type GuestJobs, GuestScript } from "./guest-script.js";

let quickjs: LeakCheckedQuickJS;

beforeAll(async () => {
  quickjs = await LeakCheckedQuickJS.create();
});

afterEach(() => {
  quickjs.assertNoMemoryAllocated();
});

describe("GuestScript", () => {
  it("runs a long chain of jobs to its end, a batch at a time", async () => {
    const script = "let i = 0; while (i < 1500) { await null; i += 1 } return i";

    expect(await runInProcess(script, { quickjs })).toEqual({ status: "returned", result: "1500" });
  });

  it("stops a script that catches each interrupt and queues more work", async () => {
    let isStopped = false;
    const channel = new FakeGuestChannel((message) => {
      isStopped ||= message.kind === "output";
    });
    const script = `console.log("stop");
      function spin() { return Promise.resolve().then(() => { while (true) {} }).catch(spin) }
      await spin();`;

    const outcome = await runInProcess(script, { quickjs, channel, shouldStop: () => isStopped });

    expect(outcome).toEqual({ status: "stopped" });
  });

  it("reports a job that failed in the engine as what it threw", async () => {
    const failingJobs: GuestJobs = {
      executePendingJobs: () => ({
        error: setUp.vm.newError({ name: "InternalError", message: "out of memory" }),
      }),
      hasPendingJob: () => false,
    };
    const setUp = setUpScript(failingJobs);

    const outcome = await setUp.script.run("await null");

    expect(outcome).toEqual({
      status: "threw",
      error: "InternalError: out of memory",
      limit: "memory",
    });
    setUp.dispose();
  });
});

/**
 * A script over a fresh engine, run by the jobs the test gives instead of the engine's own.
 * The jobs are called only once the script runs, after this has returned.
 */
function setUpScript(jobs: GuestJobs): {
  vm: QuickJSContext;
  script: GuestScript;
  dispose: () => void;
} {
  const runtime = quickjs.newRuntime();
  const vm = runtime.newContext();
  const channel = new FakeGuestChannel();
  const calls = new GuestCalls(vm, { sender: channel, limits: DEFAULT_WORKER_LIMITS });
  const hooks = calls.createHooks();
  const prelude = GuestPrelude.install(
    vm,
    hooks,
    DEFAULT_WORKER_LIMITS.outputBytes,
  ) as GuestPrelude;
  hooks.rawCall.dispose();
  hooks.rawLog.dispose();
  const parts = { jobs, vm, calls, prelude, channel, limits: DEFAULT_WORKER_LIMITS };
  const script = new GuestScript({ ...parts, shouldStop: () => false });
  const dispose = (): void => {
    script.dispose();
    prelude.dispose();
    calls.dispose();
    vm.dispose();
    runtime.dispose();
  };
  return { vm, script, dispose };
}
