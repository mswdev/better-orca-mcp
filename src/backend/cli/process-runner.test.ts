import { spawn } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { waitFor } from "../../test-support/_shared/wait-for.js";
import {
  holdingScript,
  isAlive,
  killLeftover,
  pidsFrom,
  waitUntilGone,
} from "../../test-support/processes/process-scripts.js";
import { MIN_PROCESS_SLOTS, ProcessSlots } from "../_shared/concurrency-limiter.js";
import { RunningProcesses } from "./process-groups.js";
import {
  KILL_GRACE_PERIOD_MS,
  type LargeOutputAdmission,
  PIPE_DRAIN_MS,
  type ProcessHost,
  type ProcessRunRequest,
  runProcess,
} from "./process-runner.js";

/** A deadline of a few hundred milliseconds, as a slow CLI call would hit. */
const SHORT_TIMEOUT_MS = 300;
/** Room for a loaded machine on top of the bounds the runner promises. */
const SCHEDULING_SLACK_MS = 1_500;
/** The latest a stopped run settles after its stop, whatever holds its pipes. */
const STOPPED_RUN_BOUND_MS = KILL_GRACE_PERIOD_MS + PIPE_DRAIN_MS + SCHEDULING_SLACK_MS;
/** A test that waits out the grace period needs more than vitest's default five seconds. */
const LONG_TEST_MS = 15_000;

/** Processes a test leaves alive on purpose, killed after it. */
const leftovers: number[] = [];

afterEach(() => {
  for (const pid of leftovers.splice(0)) {
    killLeftover(pid);
  }
});

/** The pids a holding script printed, kept for cleanup before anything is asserted. */
function trackedPids(stdout: string): ReturnType<typeof pidsFrom> {
  const pids = pidsFrom(stdout);
  leftovers.push(pids.child, pids.grandchild);
  return pids;
}

/** Process slots enough that no test of a single run waits for one. */
const OWN_SLOTS = 8;

/**
 * A host on this platform with a registry and slots of its own, whose exit hook is never called.
 */
function ownHost(
  platform: NodeJS.Platform = process.platform,
  slots = new ProcessSlots(OWN_SLOTS),
): ProcessHost {
  return { platform, running: new RunningProcesses({ on: () => undefined }), slots };
}

/** Runs a request and measures how long it took to settle. */
async function timed(request: ProcessRunRequest, host = ownHost()) {
  const started = performance.now();
  const result = await runProcess(request, host);
  return { result, elapsedMs: performance.now() - started };
}

/** Runs a short Node script as the child process: no Orca involved. */
function nodeScript(script: string, overrides: Partial<ProcessRunRequest> = {}): ProcessRunRequest {
  return {
    executable: process.execPath,
    args: ["-e", script],
    environment: { PATH: process.env.PATH ?? "" },
    workingDirectory: process.cwd(),
    timeoutMs: 10_000,
    maxStdoutBytes: 1024 * 1024,
    ...overrides,
  };
}

describe("runProcess", () => {
  it("collects stdout, stderr and the exit code", async () => {
    const request = nodeScript(
      "process.stdout.write('out'); process.stderr.write('err'); process.exitCode = 3",
    );

    const result = await runProcess(request);

    expect(result).toEqual({ outcome: "exited", exitCode: 3, stdout: "out", stderr: "err" });
  });

  it("passes the given environment and working directory, and closes stdin", async () => {
    const request = nodeScript(
      "process.stdout.write(JSON.stringify([process.env.ONLY_THIS, process.cwd(), require('fs').readFileSync(0, 'utf8')]))",
      { environment: { ONLY_THIS: "yes" }, workingDirectory: "/" },
    );

    const result = await runProcess(request);

    expect(JSON.parse(result.stdout)).toEqual(["yes", "/", ""]);
  });

  it("decodes multi-byte characters split across chunks", async () => {
    const request = nodeScript(
      "const b = Buffer.from('é€😀'); process.stdout.write(b.subarray(0, 1)); setTimeout(() => process.stdout.write(b.subarray(1)), 20)",
    );

    const result = await runProcess(request);

    expect(result.stdout).toBe("é€😀");
  });

  it("stops a process at its timeout with SIGTERM", async () => {
    const request = nodeScript("setInterval(() => {}, 1000)", { timeoutMs: 100 });

    const result = await runProcess(request);

    expect(result.outcome).toBe("timed_out");
    expect(result.exitCode).toBeNull();
  });

  it("kills a process that ignores SIGTERM after the grace period", async () => {
    // The stop comes from output written after the handler is installed, so it never races the
    // child's start-up, however slow the machine. The child keeps writing while it waits, so the
    // stop is requested again and must change nothing.
    const request = nodeScript(
      "process.on('SIGTERM', () => {}); setInterval(() => process.stdout.write('x'.repeat(64)), 20)",
      { maxStdoutBytes: 16 },
    );
    const started = Date.now();

    const result = await runProcess(request);

    expect(result.outcome).toBe("output_overflow");
    expect(result.exitCode).toBeNull();
    expect(Date.now() - started).toBeGreaterThanOrEqual(KILL_GRACE_PERIOD_MS);
  }, 10_000);

  it("stops a process when the caller aborts", async () => {
    const controller = new AbortController();
    const request = nodeScript("setInterval(() => {}, 1000)", { signal: controller.signal });

    const running = runProcess(request);
    setTimeout(() => controller.abort(), 50);
    const result = await running;

    expect(result.outcome).toBe("cancelled");
  });

  it("never starts a process for an already aborted call", async () => {
    const request = nodeScript("process.stdout.write('ran')", { signal: AbortSignal.abort() });

    const result = await runProcess(request);

    expect(result).toEqual({ outcome: "cancelled", exitCode: null, stdout: "", stderr: "" });
  });

  it("stops a process whose output passes the cap, keeping only the cap", async () => {
    const request = nodeScript(
      "process.stdout.write('x'.repeat(100000)); setInterval(() => {}, 1000)",
      {
        maxStdoutBytes: 1000,
      },
    );

    const result = await runProcess(request);

    expect(result.outcome).toBe("output_overflow");
    expect(result.stdout.length).toBe(1000);
  });

  it("keeps stderr to its cap without stopping the process", async () => {
    const request = nodeScript(
      "process.stderr.write('e'.repeat(200000)); process.stdout.write('done')",
    );

    const result = await runProcess(request);

    expect(result.outcome).toBe("exited");
    expect(result.stdout).toBe("done");
    expect(result.stderr.length).toBe(64 * 1024);
  });

  it("reports a missing program as spawn_failed without its arguments", async () => {
    const request = nodeScript("", {
      executable: "/path/to/no-such-orca",
      args: ["--pairing-code=fake-secret"],
    });

    const result = await runProcess(request);

    expect(result).toEqual({ outcome: "spawn_failed", exitCode: null, stdout: "", stderr: "" });
  });

  it("lists the run's group while it runs, and forgets it once it exits by itself", async () => {
    const host = ownHost();

    const running = runProcess(nodeScript("setTimeout(() => {}, 500)"), host);
    const sizeWhileRunning = await waitFor(
      async () => (host.running.size > 0 ? host.running.size : undefined),
      {
        waitingFor: "the run's group to be listed",
        intervalMs: 10,
      },
    );
    await running;

    expect(sizeWhileRunning).toBe(1);
    expect(host.running.size).toBe(0);
  });

  it("reports a synchronous refusal as spawn_failed", async () => {
    const request = nodeScript("", { args: ["with\u0000nul"] });

    const result = await runProcess(request);

    expect(result.outcome).toBe("spawn_failed");
  });
});

/** Writes 2000 bytes, then 2000 more a little later, then exits. */
const WRITES_TWICE_THEN_EXITS =
  "process.stdout.write('x'.repeat(2000)); setTimeout(() => process.stdout.write('y'.repeat(2000)), 50)";

/** An admission whose slot the test hands over, and which counts how often it was asked. */
class HeldAdmission {
  asked = 0;
  private grant: () => void = () => undefined;
  private readonly granted = new Promise<void>((resolve) => {
    this.grant = resolve;
  });

  /** The run's admission: output past `freeBytes` waits for {@link admitNow}. */
  admission(freeBytes: number): LargeOutputAdmission {
    return {
      freeBytes,
      admit: () => {
        this.asked += 1;
        return this.granted;
      },
    };
  }

  /** Hands the slot over. */
  admitNow(): void {
    this.grant();
  }
}

/** Two of three slots, held by calls: the most calls may hold, the last kept for the listing. */
async function callsFillingSlots(): Promise<{ slots: ProcessSlots; releases: (() => void)[] }> {
  const slots = new ProcessSlots(MIN_PROCESS_SLOTS);
  const releases = [await slots.hold("call"), await slots.hold("call")];
  return { slots, releases };
}

/** A script that leaves a file behind, so a test can tell whether it ever ran. */
function markingScript(marker: string): string {
  return `require('node:fs').writeFileSync(${JSON.stringify(marker)}, 'ran')`;
}

/** Whether a file exists. */
async function exists(path: string): Promise<boolean> {
  return await readFile(path).then(
    () => true,
    () => false,
  );
}

/** How long a run waits for its slot in the slot tests, then how long it may take in all. */
const SLOT_WAIT_MS = 1_000;
const RUN_TIME_MS = 1_500;

describe("runProcess and the server's process slots", () => {
  it("starts nothing until a slot is free, then gives the process what is left of its time", async () => {
    const { slots, releases } = await callsFillingSlots();
    const host = ownHost(process.platform, slots);
    const request = nodeScript("setTimeout(() => {}, 10_000)", { timeoutMs: RUN_TIME_MS });

    const run = timed(request, host);
    await new Promise((resolve) => setTimeout(resolve, SLOT_WAIT_MS));
    const groupsWhileWaiting = host.running.size;
    releases[0]?.();
    const { result, elapsedMs } = await run;

    expect(groupsWhileWaiting).toBe(0);
    expect(result.outcome).toBe("timed_out");
    expect(elapsedMs).toBeGreaterThanOrEqual(RUN_TIME_MS - SCHEDULING_SLACK_MS / 10);
    expect(elapsedMs).toBeLessThan(RUN_TIME_MS + SLOT_WAIT_MS - SCHEDULING_SLACK_MS / 10);
    releases[1]?.();
  });

  it("ends as not_started when no slot comes within its time, and starts nothing", async () => {
    const { slots, releases } = await callsFillingSlots();
    const directory = await mkdtemp(join(tmpdir(), "slots-"));
    const marker = join(directory, "marker");
    const request = nodeScript(markingScript(marker), { timeoutMs: SHORT_TIMEOUT_MS });

    const result = await runProcess(request, ownHost(process.platform, slots));

    expect(result).toEqual({ outcome: "not_started", exitCode: null, stdout: "", stderr: "" });
    expect(await exists(marker)).toBe(false);
    expect(slots.inUse).toEqual({ machine: 0, call: 2, "long-wait": 0 });
    for (const release of releases) {
      release();
    }
    await rm(directory, { recursive: true, force: true });
  });

  it("ends as cancelled when aborted while it waits for a slot, and starts nothing", async () => {
    const { slots, releases } = await callsFillingSlots();
    const controller = new AbortController();
    const directory = await mkdtemp(join(tmpdir(), "slots-"));
    const marker = join(directory, "marker");
    const request = nodeScript(markingScript(marker), { signal: controller.signal });

    const run = runProcess(request, ownHost(process.platform, slots));
    controller.abort();
    const result = await run;

    expect(result).toEqual({ outcome: "cancelled", exitCode: null, stdout: "", stderr: "" });
    expect(await exists(marker)).toBe(false);
    for (const release of releases) {
      release();
    }
    await rm(directory, { recursive: true, force: true });
  });

  it("starts a machine command in the slot kept for it while calls hold every other", async () => {
    const { slots, releases } = await callsFillingSlots();
    const request = nodeScript("process.stdout.write('listed')", { kind: "machine" });

    const result = await runProcess(request, ownHost(process.platform, slots));

    expect(result).toMatchObject({ outcome: "exited", stdout: "listed" });
    expect(slots.inUse).toEqual({ machine: 0, call: 2, "long-wait": 0 });
    for (const release of releases) {
      release();
    }
  });

  it("gives the slot back once the process exits, before a run whose output its child holds settles", async () => {
    const slots = new ProcessSlots(MIN_PROCESS_SLOTS);
    const host = ownHost(process.platform, slots);
    let isSettled = false;

    const run = runProcess(nodeScript(holdingScript({ childExits: true })), host).then((result) => {
      isSettled = true;
      return result;
    });
    await waitFor(async () => (slots.inUse.call === 1 ? true : undefined), {
      waitingFor: "the run to take its slot",
      intervalMs: 5,
    });
    await waitFor(async () => (slots.inUse.call === 0 ? true : undefined), {
      waitingFor: "the slot to come back at the child's exit",
      intervalMs: 5,
    });
    const isSettledAtRelease = isSettled;
    const result = await run;

    const pids = trackedPids(result.stdout);
    expect(isSettledAtRelease).toBe(false);
    expect(result).toMatchObject({ outcome: "exited", exitCode: 0 });
    await waitUntilGone([pids.grandchild]);
  });

  it("gives back the slot of a process that could not start", async () => {
    const slots = new ProcessSlots(MIN_PROCESS_SLOTS);
    const host = ownHost(process.platform, slots);
    const missing = nodeScript("", { executable: "/path/to/no-such-orca" });
    const refused = nodeScript("", { args: ["with\u0000nul"] });

    const results = [await runProcess(missing, host), await runProcess(refused, host)];

    expect(results.map((result) => result.outcome)).toEqual(["spawn_failed", "spawn_failed"]);
    expect(slots.inUse).toEqual({ machine: 0, call: 0, "long-wait": 0 });
  });
});

describe("runProcess with a slot for large output", () => {
  it("reads output past the free size only once admitted, and keeps all of it", async () => {
    const held = new HeldAdmission();
    const request = nodeScript("process.stdout.write('x'.repeat(300000))", {
      largeOutput: held.admission(1000),
    });

    const running = runProcess(request);
    await waitFor(async () => (held.asked > 0 ? true : undefined), {
      waitingFor: "the run to ask for a slot",
      timeoutMs: LONG_TEST_MS,
      intervalMs: 10,
    });
    held.admitNow();
    const result = await running;

    expect(result.outcome).toBe("exited");
    expect(result.stdout.length).toBe(300000);
    expect(held.asked).toBe(1);
  });

  it("never asks for a slot for output within the free size", async () => {
    const held = new HeldAdmission();
    const request = nodeScript("process.stdout.write('small')", {
      largeOutput: held.admission(1000),
    });

    const result = await runProcess(request);

    expect(result).toMatchObject({ outcome: "exited", stdout: "small" });
    expect(held.asked).toBe(0);
  });

  it("settles a run whose output was all read before its slot came", async () => {
    const held = new HeldAdmission();
    const request = nodeScript("process.stdout.write('x'.repeat(2000))", {
      largeOutput: held.admission(10),
    });

    const result = await runProcess(request);
    held.admitNow();

    expect(result).toMatchObject({ outcome: "exited", exitCode: 0 });
    expect(result.stdout.length).toBe(2000);
    expect(held.asked).toBe(1);
  });

  it("reads what the pipe held once a process exits while it waits for a slot", async () => {
    const held = new HeldAdmission();
    const request = nodeScript(WRITES_TWICE_THEN_EXITS, { largeOutput: held.admission(10) });

    const result = await runProcess(request);

    expect(result).toMatchObject({ outcome: "exited", exitCode: 0 });
    expect(result.stdout.length).toBe(4000);
    expect(held.asked).toBe(1);
  });

  it("stops at its deadline a process still blocked on a full pipe while it waits", async () => {
    const held = new HeldAdmission();
    const request = nodeScript("process.stdout.write('x'.repeat(4 * 1024 * 1024))", {
      largeOutput: held.admission(10),
      timeoutMs: SHORT_TIMEOUT_MS,
    });

    const { result, elapsedMs } = await timed(request);

    expect(result.outcome).toBe("timed_out");
    expect(elapsedMs).toBeLessThan(SHORT_TIMEOUT_MS + STOPPED_RUN_BOUND_MS);
  });
});

describe("runProcess when a process the child started holds its output", () => {
  it(
    "times out within the bound and leaves neither process behind",
    async () => {
      const host = ownHost();
      const request = nodeScript(holdingScript(), { timeoutMs: SHORT_TIMEOUT_MS });

      const { result, elapsedMs } = await timed(request, host);

      const pids = trackedPids(result.stdout);
      expect(result.outcome).toBe("timed_out");
      expect(elapsedMs).toBeLessThan(SHORT_TIMEOUT_MS + STOPPED_RUN_BOUND_MS);
      await waitUntilGone([pids.child, pids.grandchild]);
    },
    LONG_TEST_MS,
  );

  it(
    "kills both with SIGKILL when they ignore SIGTERM, and settles by the bound",
    async () => {
      const host = ownHost();
      const script = holdingScript({ childIgnoresTerm: true, grandchildIgnoresTerm: true });
      const request = nodeScript(script, { timeoutMs: SHORT_TIMEOUT_MS });

      const { result, elapsedMs } = await timed(request, host);

      const pids = trackedPids(result.stdout);
      expect(result).toMatchObject({ outcome: "timed_out", exitCode: null });
      expect(elapsedMs).toBeLessThan(SHORT_TIMEOUT_MS + STOPPED_RUN_BOUND_MS);
      await waitUntilGone([pids.child, pids.grandchild]);
      expect(host.running.size).toBe(0);
    },
    LONG_TEST_MS,
  );

  it(
    "stops at the caller's cancellation within the bound",
    async () => {
      const controller = new AbortController();
      const request = nodeScript(holdingScript({ grandchildIgnoresTerm: true }), {
        signal: controller.signal,
      });

      setTimeout(() => controller.abort(), SHORT_TIMEOUT_MS);
      const { result, elapsedMs } = await timed(request);

      const pids = trackedPids(result.stdout);
      expect(result.outcome).toBe("cancelled");
      expect(elapsedMs).toBeLessThan(SHORT_TIMEOUT_MS + STOPPED_RUN_BOUND_MS);
      await waitUntilGone([pids.child, pids.grandchild]);
    },
    LONG_TEST_MS,
  );

  it("settles a child that exits by itself after the drain, with its whole output", async () => {
    const request = nodeScript(holdingScript({ childExits: true }));

    const { result, elapsedMs } = await timed(request);

    const pids = trackedPids(result.stdout);
    expect(result).toMatchObject({ outcome: "exited", exitCode: 0 });
    expect(result.stdout.endsWith("done")).toBe(true);
    expect(elapsedMs).toBeLessThan(PIPE_DRAIN_MS + SCHEDULING_SLACK_MS);
    await waitUntilGone([pids.grandchild]);
  });

  it(
    "on Windows stops the child alone, and still settles within the bound",
    async () => {
      const host = ownHost("win32");
      const request = nodeScript(holdingScript(), { timeoutMs: SHORT_TIMEOUT_MS });

      const { result, elapsedMs } = await timed(request, host);

      const pids = trackedPids(result.stdout);
      expect(result.outcome).toBe("timed_out");
      expect(elapsedMs).toBeLessThan(SHORT_TIMEOUT_MS + STOPPED_RUN_BOUND_MS);
      await waitUntilGone([pids.child]);
      // Without a process group the grandchild is out of reach: Windows' known weaker bound.
      expect(isAlive(pids.grandchild)).toBe(true);
    },
    LONG_TEST_MS,
  );
});

describe("runProcess when a stop reaches nothing", () => {
  it(
    "still settles once the SIGKILL had time to free the pipes",
    async () => {
      const host = { ...ownHost(), send: () => undefined };
      const script = "process.stdout.write(String(process.pid)); setInterval(() => {}, 1000)";
      const request = nodeScript(script, { timeoutMs: SHORT_TIMEOUT_MS });

      const { result, elapsedMs } = await timed(request, host);

      leftovers.push(Number(result.stdout));
      expect(result).toMatchObject({ outcome: "timed_out", exitCode: null });
      expect(elapsedMs).toBeGreaterThanOrEqual(KILL_GRACE_PERIOD_MS + PIPE_DRAIN_MS);
      expect(elapsedMs).toBeLessThan(SHORT_TIMEOUT_MS + STOPPED_RUN_BOUND_MS);
    },
    LONG_TEST_MS,
  );
});

describe("runProcess when the server stops", () => {
  let directory = "";

  afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  it.each(["SIGTERM", "SIGINT"] as const)(
    "leaves no process of a running call behind after %s",
    async (signal) => {
      directory = await mkdtemp(join(tmpdir(), "shutdown-"));
      const pidsFile = join(directory, "pids.json");
      const server = spawn(
        process.execPath,
        ["--import", "tsx", "src/test-support/processes/shutdown-harness.ts", pidsFile],
        { stdio: "ignore" },
      );
      if (server.pid !== undefined) {
        leftovers.push(server.pid);
      }
      const exited = new Promise((resolve) => server.once("exit", resolve));
      const pids = await waitFor(async () => readFile(pidsFile, "utf8").catch(() => undefined), {
        waitingFor: "the harness's call to start its processes",
        timeoutMs: LONG_TEST_MS,
        intervalMs: 50,
      });
      const { child, grandchild } = trackedPids(pids);

      server.kill(signal);
      await exited;

      await waitUntilGone([child, grandchild]);
    },
    LONG_TEST_MS * 2,
  );
});

/** The product source tree: `src/`, two levels above this file. */
const SOURCE_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

/** Product files: every `.ts` and `.js` under `src/` but tests and the test-only helpers. */
function productFiles(): string[] {
  return readdirSync(SOURCE_ROOT, { recursive: true, encoding: "utf8" })
    .filter((path) => /\.(ts|js)$/.test(path) && !/\.test\.ts$/.test(path))
    .filter((path) => !path.startsWith("test-support"));
}

describe("the only way to start a process", () => {
  it("is runProcess: no other product file reaches node:child_process but for its types", () => {
    const reaching = productFiles().filter((path) =>
      readFileSync(join(SOURCE_ROOT, path), "utf8").includes("child_process"),
    );
    const groupsImport = readFileSync(join(SOURCE_ROOT, "backend/cli/process-groups.ts"), "utf8");

    expect(reaching.sort()).toEqual([
      "backend/cli/process-groups.ts",
      "backend/cli/process-runner.ts",
    ]);
    expect(groupsImport).toMatch(/^import type \{ ChildProcess \} from "node:child_process";$/m);
  });
});
