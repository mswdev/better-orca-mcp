import { describe, expect, it } from "vitest";
import {
  CLI_VERSION_CACHE_MS,
  CLI_VERSION_TIMEOUT_MS,
  CliVersionProbe,
  MAX_CLI_VERSION_OUTPUT_BYTES,
  sharedCliVersionProbe,
} from "./cli-version.js";
import type { ProcessRunRequest, ProcessRunResult } from "./process-runner.js";

/** A process runner that answers every run the same way and records each request. */
class FakeRunner {
  readonly requests: ProcessRunRequest[] = [];

  constructor(private readonly answer: ProcessRunResult | Error) {}

  readonly run = async (request: ProcessRunRequest): Promise<ProcessRunResult> => {
    this.requests.push(request);
    if (this.answer instanceof Error) {
      throw this.answer;
    }
    return this.answer;
  };
}

/** A clock the test moves by hand. */
class FakeClock {
  time = 1_000;

  readonly now = () => this.time;
}

/** A finished run. */
function exited(stdout: string, exitCode = 0): ProcessRunResult {
  return { outcome: "exited", exitCode, stdout, stderr: "" };
}

/** A run that no process slot came for in time: nothing ran. */
const NOT_STARTED: ProcessRunResult = {
  outcome: "not_started",
  exitCode: null,
  stdout: "",
  stderr: "",
};

/** A probe over a fake runner and clock. */
function probeWith(answer: ProcessRunResult | Error) {
  const runner = new FakeRunner(answer);
  const clock = new FakeClock();
  const probe = new CliVersionProbe({
    executable: "/path/to/orca",
    environment: { PATH: "/usr/bin" },
    workingDirectory: "/",
    runProcess: runner.run,
    now: clock.now,
  });
  return { probe, runner, clock };
}

describe("CliVersionProbe", () => {
  it("runs the CLI with --version and nothing else, with its environment, directory and limits", async () => {
    const { probe, runner } = probeWith(exited("1.4.302\n"));

    const reading = await probe.read();

    expect(reading).toEqual({ status: "found", version: "1.4.302" });
    expect(runner.requests).toEqual([
      {
        executable: "/path/to/orca",
        args: ["--version"],
        environment: { PATH: "/usr/bin" },
        workingDirectory: "/",
        timeoutMs: CLI_VERSION_TIMEOUT_MS,
        maxStdoutBytes: MAX_CLI_VERSION_OUTPUT_BYTES,
      },
    ]);
  });

  it("reports a CLI that cannot be started as not found", async () => {
    const { probe } = probeWith({
      outcome: "spawn_failed",
      exitCode: null,
      stdout: "",
      stderr: "",
    });

    expect(await probe.read()).toEqual({ status: "not_found" });
  });

  it.each([
    ["a non-zero exit", exited("1.4.302", 1)],
    ["text that is not a version", exited("Could not determine the Orca version for this build.")],
    ["a version with more after it", exited("1.4.302 \u001b[2J")],
    ["a prerelease version", exited("1.5.0-rc.1")],
    ["no output", exited("")],
    ["a timeout", { outcome: "timed_out", exitCode: null, stdout: "1.4.302", stderr: "" }],
    ["too much output", { outcome: "output_overflow", exitCode: null, stdout: "1", stderr: "" }],
  ] as const)("reports %s as unreadable, without the output", async (_label, answer) => {
    const { probe } = probeWith(answer);

    expect(await probe.read()).toEqual({ status: "unreadable" });
  });

  it("reports a runner that throws as unreadable", async () => {
    const { probe } = probeWith(new Error("spawn /path/to/orca --version ENOENT"));

    expect(await probe.read()).toEqual({ status: "unreadable" });
  });

  it("starts one process for any number of reads while the reading is fresh", async () => {
    const { probe, runner, clock } = probeWith(exited("1.4.302"));

    await Promise.all([probe.read(), probe.read()]);
    clock.time += CLI_VERSION_CACHE_MS - 1;
    for (let read = 0; read < 50; read += 1) {
      await probe.read();
    }

    expect(runner.requests).toHaveLength(1);
  });

  it("keeps a failed reading too, so a missing CLI is not started on every read", async () => {
    const { probe, runner } = probeWith({
      outcome: "spawn_failed",
      exitCode: null,
      stdout: "",
      stderr: "",
    });

    await probe.read();
    await probe.read();

    expect(runner.requests).toHaveLength(1);
  });

  it("does not keep a reading whose process never started, so the next read asks again", async () => {
    const { probe, runner } = probeWith(NOT_STARTED);

    const first = await probe.read();
    await probe.read();

    expect(first).toEqual({ status: "unreadable" });
    expect(runner.requests).toHaveLength(2);
  });

  it("keeps a newer reading when an older one that never started ends after it", async () => {
    const results: ((result: ProcessRunResult) => void)[] = [];
    const clock = new FakeClock();
    const probe = new CliVersionProbe({
      executable: "/path/to/orca",
      environment: { PATH: "/usr/bin" },
      workingDirectory: "/",
      runProcess: () => new Promise((resolve) => results.push(resolve)),
      now: clock.now,
    });

    const older = probe.read();
    clock.time += CLI_VERSION_CACHE_MS;
    const newer = probe.read();
    results[1]?.(exited("1.4.302"));
    await newer;
    results[0]?.(NOT_STARTED);
    await older;

    expect(await probe.read()).toEqual({ status: "found", version: "1.4.302" });
    expect(results).toHaveLength(2);
  });

  it("asks again once the reading is as old as the cache time", async () => {
    const { probe, runner, clock } = probeWith(exited("1.4.302"));

    await probe.read();
    clock.time += CLI_VERSION_CACHE_MS;
    await probe.read();

    expect(runner.requests).toHaveLength(2);
  });
});

describe("sharedCliVersionProbe", () => {
  it("gives every reader of one CLI the same probe, and another CLI its own", () => {
    const first = sharedCliVersionProbe("/path/to/orca-ide");

    const again = sharedCliVersionProbe("/path/to/orca-ide");
    const other = sharedCliVersionProbe("/path/to/other-orca");

    expect(again).toBe(first);
    expect(other).not.toBe(first);
  });
});
