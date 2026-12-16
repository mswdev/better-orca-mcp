import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { FREE_ANSWER_BYTES } from "../../backend/_shared/answer-slots.js";
import type { TurnRecord } from "../../backend/_shared/answer-turns.js";
import { createOrcaAccess } from "../../backend/orca-access.js";
import { loadEnv } from "../../config/env.js";
import { createLocalTarget } from "../../fleet/target.js";
import { FakeTargetRegistry } from "../../test-support/gate/gate-fakes.js";
import { connectToolClient, type ToolClient } from "../../test-support/gate/tool-client.js";
import { ORCA_RUN_READ_TOOL, ORCA_RUN_READ_TOOL_NAME } from "../../tools/catalog/orca-run-read.js";
import { createPolicyConfig } from "./policy-config.js";
import { createServerGate } from "./policy-gate.js";

/**
 * The server's own composition (`createOrcaAccess` and `createServerGate`, as `index.ts` builds
 * them), a stand-in CLI and the real `orca_run_read`: every step of reading an answer takes its
 * turn in the one queue, the gate's redaction pass and the tool's output included. A wiring slip
 * that read an answer outside the turns would leave steps out of the record.
 */

const EXECUTABLE_MODE = 0o755;
const VARIABLES = { MCP_TRANSPORT: "stdio", ORCA_MCP_TIER: "observe" };

const opened: { directory?: string; client?: ToolClient } = {};

afterEach(async () => {
  await opened.client?.close();
  if (opened.directory !== undefined) {
    rmSync(opened.directory, { recursive: true, force: true });
  }
});

/** The server, behind a client, with a stand-in CLI that prints the answer it is given. */
async function serverPrinting(result: unknown): Promise<{ records: TurnRecord[] }> {
  const directory = mkdtempSync(join(tmpdir(), "server-gate-turns-"));
  opened.directory = directory;
  const answerFile = join(directory, "answer.json");
  writeFileSync(answerFile, JSON.stringify({ id: "cli", ok: true, result }));
  const cliPath = join(directory, "orca");
  writeFileSync(cliPath, `#!/bin/sh\nexec cat "${answerFile}"\n`);
  chmodSync(cliPath, EXECUTABLE_MODE);
  const env = loadEnv({ variables: { ...VARIABLES, ORCA_CLI_PATH: cliPath } });
  const access = createOrcaAccess(env);
  const audit = { record: async () => undefined };
  const gate = createServerGate({ config: createPolicyConfig(env), access, audit });
  const records: TurnRecord[] = [];
  access.turns.watch((record) => records.push(record));
  const targets = new FakeTargetRegistry([createLocalTarget()]);
  opened.client = await connectToolClient({
    tools: [ORCA_RUN_READ_TOOL],
    gate,
    targets,
    tier: "observe",
    variables: VARIABLES,
  });
  return { records };
}

/** Reads `cli:worktree list` on `local` through the tool. */
async function readOnce(): Promise<boolean> {
  const result = await opened.client?.client.callTool({
    name: ORCA_RUN_READ_TOOL_NAME,
    arguments: { target: "local", operation: "cli:worktree list" },
  });
  return result?.isError !== true;
}

/** The grants and the steps run without one, as `kind:step`. */
function stepsOf(records: readonly TurnRecord[]): string[] {
  return records.flatMap((record) =>
    record.kind === "grant" || record.kind === "step" ? [`${record.kind}:${record.step}`] : [],
  );
}

describe("the server's composition reads every answer in turns", () => {
  it("gives each step of a large answer a grant of its own, two hops after the one before", async () => {
    const { records } = await serverPrinting({ rows: "r".repeat(FREE_ANSWER_BYTES + 1) });

    expect(await readOnce()).toBe(true);

    expect(stepsOf(records)).toEqual([
      "grant:count-and-parse",
      "grant:backend-redaction",
      "grant:result",
      "grant:gate-redaction",
      "grant:tool-output",
    ]);
    // Two hops after each step; one more after a step that held the loop long enough to wait out
    // a gap on a timer (a slow machine can make one of these steps take 100 ms).
    const grants = records.filter((record) => record.kind === "grant");
    for (const grant of grants.slice(1)) {
      expect([2, 3]).toContain(grant.hopsSincePrevious);
    }
    // The run frees the answer's slot in the check phase after the output's step.
    await new Promise((resolve) => setImmediate(resolve));
    expect(records.at(-1)).toMatchObject({ kind: "release" });
  });

  it("runs a small answer's steps in two grants: the backend's, then the gate's and the output", async () => {
    const { records } = await serverPrinting({ worktrees: [] });

    expect(await readOnce()).toBe(true);

    expect(stepsOf(records)).toEqual([
      "grant:count-and-parse",
      "step:backend-redaction",
      "step:result",
      "grant:gate-redaction",
      "step:tool-output",
    ]);
  });
});
