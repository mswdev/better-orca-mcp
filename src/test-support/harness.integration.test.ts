/**
 * Container integration tests. They run only inside the harness runner container, against the
 * containerised Orca server it is paired with (see integration/run.sh); `npm test` never
 * includes them.
 */
import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { loadOrcaPin } from "../config/orca-pin.js";
import { HARNESS_ENVIRONMENT_NAME, type OrcaEnvelope, runOrcaJson } from "./orca-cli.js";

const PROJECT_WORKTREE = "path:/home/orca/project";
const READ_ATTEMPTS = 30;
const READ_INTERVAL_MS = 500;

interface StatusResult {
  runtime: { state: string; reachable: boolean; connectionState: string; appVersion: string };
}

interface TerminalCreateResult {
  terminal: { handle: string };
}

interface TerminalSendResult {
  send: { handle: string; accepted: boolean };
}

interface TerminalReadResult {
  terminal: { handle: string; tail: string[] };
}

/** Runs a command against the paired harness server. */
function onHarness<Result>(args: readonly string[]): Promise<OrcaEnvelope<Result>> {
  return runOrcaJson<Result>([...args, "--environment", HARNESS_ENVIRONMENT_NAME]);
}

/** Reads a terminal until a line equals `expected`, or gives up after a bounded number of tries. */
async function waitForLine(handle: string, expected: string): Promise<string[]> {
  let tail: string[] = [];
  for (let attempt = 0; attempt < READ_ATTEMPTS; attempt += 1) {
    const read = await onHarness<TerminalReadResult>(["terminal", "read", "--terminal", handle]);
    tail = (read.result?.terminal.tail ?? []).map((line) => line.trim());
    if (tail.includes(expected)) {
      return tail;
    }
    await new Promise((resolve) => setTimeout(resolve, READ_INTERVAL_MS));
  }
  return tail;
}

describe("paired harness server", () => {
  it("answers an authenticated remote status call", async () => {
    const status = await onHarness<StatusResult>(["status"]);

    expect(status.ok).toBe(true);
    expect(status.result?.runtime).toMatchObject({
      state: "ready",
      reachable: true,
      connectionState: "connected",
    });
  });

  it("runs the pinned Orca version", async () => {
    const status = await onHarness<StatusResult>(["status"]);

    expect(status.result?.runtime.appVersion).toBe(loadOrcaPin().version);
  });

  it("refuses an environment that was never paired", async () => {
    const status = await runOrcaJson(["status", "--environment", "never-paired"]);

    expect(status.ok).toBe(false);
    expect(status.error?.code).toEqual(expect.any(String));
  });
});

describe("terminal round trip on the harness server", () => {
  const handles: string[] = [];

  afterAll(async () => {
    for (const handle of handles) {
      await onHarness(["terminal", "close", "--terminal", handle]);
    }
  });

  it("creates a terminal, sends a command and reads its output back", async () => {
    const created = await onHarness<TerminalCreateResult>([
      "terminal",
      "create",
      "--worktree",
      PROJECT_WORKTREE,
    ]);
    expect(created.ok).toBe(true);
    const handle = created.result?.terminal.handle ?? "";
    handles.push(handle);
    expect(handle).toMatch(/^term_/);

    // The shell expands the arithmetic, so the echoed command line can never match on its own.
    const marker = `harness-${randomUUID().slice(0, 8)}`;
    const sent = await onHarness<TerminalSendResult>([
      "terminal",
      "send",
      "--terminal",
      handle,
      "--text",
      `echo ${marker}-$((40+2))`,
      "--enter",
    ]);
    expect(sent.result?.send).toMatchObject({ handle, accepted: true });

    expect(await waitForLine(handle, `${marker}-42`)).toContain(`${marker}-42`);
  });
});
