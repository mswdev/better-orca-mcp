import { describe, expect, it } from "vitest";
import { KILL_GRACE_PERIOD_MS, type ProcessRunRequest, runProcess } from "./process-runner.js";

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

  it("reports a synchronous refusal as spawn_failed", async () => {
    const request = nodeScript("", { args: ["with\u0000nul"] });

    const result = await runProcess(request);

    expect(result.outcome).toBe("spawn_failed");
  });
});
