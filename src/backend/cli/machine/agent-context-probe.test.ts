import { describe, expect, it } from "vitest";
import recorded from "../../../catalog/installed/fixtures/agent-context-1.4.302.json" with {
  type: "json",
};
import type { ProcessOutcome, ProcessRunRequest, ProcessRunResult } from "../process-runner.js";
import {
  AGENT_CONTEXT_TIMEOUT_MS,
  AgentContextProbe,
  MAX_AGENT_CONTEXT_OUTPUT_BYTES,
  sharedAgentContextProbe,
} from "./agent-context-probe.js";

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

/** A finished run. */
function exited(stdout: string, exitCode = 0): ProcessRunResult {
  return { outcome: "exited", exitCode, stdout, stderr: "" };
}

/** A run that ended some other way. */
function ended(outcome: Exclude<ProcessOutcome, "exited">): ProcessRunResult {
  return { outcome, exitCode: null, stdout: "", stderr: "" };
}

/** A probe over a fake runner. */
function probeWith(answer: ProcessRunResult | Error) {
  const runner = new FakeRunner(answer);
  const probe = new AgentContextProbe({
    executable: "/path/to/orca",
    environment: { PATH: "/usr/bin" },
    workingDirectory: "/",
    runProcess: runner.run,
  });
  return { probe, runner };
}

describe("AgentContextProbe", () => {
  it("runs the CLI with agent-context --json and nothing else, with its environment, directory and limits", async () => {
    const { probe, runner } = probeWith(exited(JSON.stringify(recorded)));

    const reading = await probe.read();

    expect(reading.status).toBe("read");
    expect(runner.requests).toEqual([
      {
        executable: "/path/to/orca",
        args: ["agent-context", "--json"],
        environment: { PATH: "/usr/bin" },
        workingDirectory: "/",
        timeoutMs: AGENT_CONTEXT_TIMEOUT_MS,
        maxStdoutBytes: MAX_AGENT_CONTEXT_OUTPUT_BYTES,
      },
    ]);
  });

  it("keeps only the fields the comparison reads", async () => {
    const { probe } = probeWith(exited(JSON.stringify({ ...recorded, extra: "x".repeat(64) })));

    const reading = await probe.read();

    expect(reading.status === "read" && Object.keys(reading.context)).toEqual([
      "schemaVersion",
      "commands",
    ]);
  });

  it.each([
    ["no CLI", ended("spawn_failed"), "no_cli"],
    ["no process slot", ended("not_started"), "not_started"],
    ["a withdrawn run", ended("withdrawn"), "not_started"],
    ["a cancelled run", ended("cancelled"), "failed"],
    ["a timeout", ended("timed_out"), "timed_out"],
    ["too much output", ended("output_overflow"), "too_large"],
    ["a failed exit", exited(JSON.stringify(recorded), 1), "failed"],
    ["output that is not JSON", exited("Unknown command: agent-context"), "not_json"],
    [
      "another schema version",
      exited(JSON.stringify({ ...recorded, schemaVersion: 2 })),
      "wrong_schema",
    ],
    ["an envelope", exited(JSON.stringify({ ok: true, result: recorded })), "wrong_schema"],
  ])("reports %s as a problem, never the output", async (_label, answer, problem) => {
    const { probe } = probeWith(answer);

    expect(await probe.read()).toEqual({ status: "failed", problem });
  });

  it("reports a runner that throws as failed, without its error", async () => {
    const { probe } = probeWith(new Error("spawn /path/to/orca agent-context --json"));

    expect(await probe.read()).toEqual({ status: "failed", problem: "failed" });
  });
});

describe("sharedAgentContextProbe", () => {
  it("gives every reader of one CLI the same probe, and another CLI its own", () => {
    const first = sharedAgentContextProbe("/path/to/orca-ide");

    const again = sharedAgentContextProbe("/path/to/orca-ide");
    const other = sharedAgentContextProbe("/path/to/other-orca");

    expect(again).toBe(first);
    expect(other).not.toBe(first);
  });

  it("reads through the real runner: a CLI path that does not exist is no CLI", async () => {
    // Nothing exists at this path, so no program runs: the spawn itself fails.
    const probe = sharedAgentContextProbe("/path/to/missing-orca-cli");

    expect(await probe.read()).toEqual({ status: "failed", problem: "no_cli" });
  });
});
