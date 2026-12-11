import { afterAll, describe, expect, it } from "vitest";
import { waitFor } from "../_shared/wait-for.js";
import { recordEnvelope } from "./envelope-recorder.js";
import { onHarness, requireResult } from "./harness-client.js";
import {
  closeTerminal,
  findPsAgentRow,
  launchTerminalStub,
  STUB_DIRECTIVES,
  type TerminalStub,
  waitForProgramStatus,
} from "./stub-agents.js";
import { waitForStubRecord } from "./stub-records.js";
import { removeCreatedWorktrees } from "./workspace-cleanup.js";

/** The parts of `agent read` the tests read. */
interface AgentReadResult {
  source: string;
  kind: string;
  entries: Array<{ kind: string; role?: string; text?: string }>;
}

describe("terminal stub agent session", () => {
  const handles: string[] = [];

  /** Starts a stub for one test and closes its terminal after the file. */
  async function startStub(name: string, prompt?: string): Promise<TerminalStub> {
    const stub = await launchTerminalStub({ name, prompt });
    handles.push(stub.handle);
    return stub;
  }

  afterAll(async () => {
    await Promise.all(handles.map((handle) => closeTerminal(handle)));
    await removeCreatedWorktrees();
  });

  it("serves the stub's synthetic transcript through agent read", async () => {
    const stub = await startStub("transcript", "a synthetic transcript prompt");
    const reply = {
      kind: "message",
      role: "assistant",
      text: "Stub reply: a synthetic transcript prompt",
    };

    const read = await waitFor(
      async () => {
        const answer = await onHarness<AgentReadResult>(["agent", "read", stub.orcaSessionId]);
        const entries = answer.envelope.result?.entries ?? [];
        return entries.some((entry) => entry.text === reply.text) ? answer : undefined;
      },
      { waitingFor: "agent read to return the stub's reply from its transcript" },
    );

    recordEnvelope("agent-read-transcript", read);
    expect(requireResult(read)).toMatchObject({ kind: "terminal", source: "transcript" });
    expect(requireResult(read).entries).toEqual([
      { kind: "message", role: "user", text: "a synthetic transcript prompt" },
      reply,
    ]);
  });

  it("reports a turn that failed with the reason the stub gave", async () => {
    const stub = await startStub("failed", `please ${STUB_DIRECTIVES.fail}`);

    const row = await waitFor(
      async () => {
        const found = await findPsAgentRow((agent) => agent.address === stub.handle);
        return found?.mainAgent?.outcome === "failure" ? found : undefined;
      },
      { waitingFor: "worktree ps to show the stub's failed turn" },
    );

    expect(row.mainAgent?.failure).toEqual({
      error: "unknown",
      message: "Stub turn failed on purpose.",
    });
  });

  it("ends its session and exits cleanly when asked to", async () => {
    const stub = await startStub("exit");
    await waitForProgramStatus(stub.handle, "idle");

    const answer = await onHarness([
      "terminal",
      "send",
      `--terminal=${stub.handle}`,
      `--text=${STUB_DIRECTIVES.exit}`,
      "--enter",
    ]);

    expect(answer.envelope.ok).toBe(true);
    const records = await waitForStubRecord(
      stub.handle,
      (record) => record.label === "exit",
      "the stub to report the end of its session",
    );
    expect(records.find((record) => record.label === "exit")?.text).toBe(
      records.find((record) => record.label === "ready")?.text,
    );
  });
});
