import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AnswerSlots, FREE_ANSWER_BYTES } from "../../backend/_shared/answer-slots.js";
import { AnswerTurns } from "../../backend/_shared/answer-turns.js";
import { OutputPageStore } from "../../backend/_shared/output-pages.js";
import { SurfaceBackendRouter } from "../../backend/backend-router.js";
import { createCliInvoker } from "../../backend/cli/cli-invocation.js";
import { CliBackend } from "../../backend/cli/routed/cli-backend.js";
import { NativeBackend } from "../../backend/native/backend/native-backend.js";
import { createOrcaAccess } from "../../backend/orca-access.js";
import { getClassificationLookup } from "../../catalog/classification-lookup.js";
import { loadEnv } from "../../config/env.js";
import { createLocalTarget, createPairedTarget } from "../../fleet/target.js";
import { EVERY_RUNTIME_SERVED } from "../../test-support/cli-fakes.js";
import { FakeTargetRegistry, manyWorktreesAnswer } from "../../test-support/gate/gate-fakes.js";
import { connectToolClient, type ToolClient } from "../../test-support/gate/tool-client.js";
import { FakeOrcaClient } from "../../test-support/native/fake-orca-client.js";
import { compatibleStatus, okReply } from "../../test-support/native/fake-replies.js";
import { ORCA_RUN_READ_TOOL, ORCA_RUN_READ_TOOL_NAME } from "../../tools/catalog/orca-run-read.js";
import {
  ORCA_WORKTREE_LIST_TOOL,
  ORCA_WORKTREE_LIST_TOOL_NAME,
} from "../../tools/worktrees/orca-worktree-list.js";
import type { PolicyGate } from "../gate.js";
import { createPolicyConfig } from "./policy-config.js";
import { AuditedPolicyGate, createServerGate } from "./policy-gate.js";

/**
 * The work of each step runs in the loop iteration of its grant, not later: the content
 * redaction passes, the curated answer's read and the tool's output are marked where they run, a
 * `setImmediate` counter numbers the loop's iterations, and each mark must fall in the iteration
 * of the last grant before it. A step whose work ran a loop turn after its grant (a caller that
 * awaited something between the gate's outcome and its output) would fail here.
 */

/** The loop iteration, and every grant and mark, in the order they happened. */
const seen = vi.hoisted(() => ({
  iteration: 0,
  events: [] as { kind: string; iteration: number }[],
}));

vi.mock("../../redaction.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../redaction.js")>();
  const mark = (kind: string) => seen.events.push({ kind, iteration: seen.iteration });
  return {
    ...actual,
    redactValue: (value: unknown, level?: "content" | "strict") => {
      if (level === "content") {
        mark("redaction");
      }
      return actual.redactValue(value, level);
    },
    isWithheldValue: (value: unknown) => {
      mark("answer read");
      return actual.isWithheldValue(value);
    },
  };
});

vi.mock("../../tools/_shared/tool-result.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../tools/_shared/tool-result.js")>();
  return {
    ...actual,
    toolResult: (output: Record<string, unknown>) => {
      seen.events.push({ kind: "tool output", iteration: seen.iteration });
      return actual.toolResult(output);
    },
  };
});

const EXECUTABLE_MODE = 0o755;
const VARIABLES = { MCP_TRANSPORT: "stdio", ORCA_MCP_TIER: "observe" };
const opened: { directory?: string; client?: ToolClient; counting: boolean } = { counting: false };

/** Numbers the loop's iterations with a `setImmediate` chain. */
function countIterations(): void {
  if (!opened.counting) {
    return;
  }
  seen.iteration += 1;
  setImmediate(countIterations);
}

beforeEach(() => {
  seen.events.length = 0;
  opened.counting = true;
  setImmediate(countIterations);
});

afterEach(async () => {
  opened.counting = false;
  await opened.client?.close();
  if (opened.directory !== undefined) {
    rmSync(opened.directory, { recursive: true, force: true });
  }
});

/** A stand-in CLI printing one result, in a directory removed after the test. */
function standInCli(result: unknown): string {
  const directory = mkdtempSync(join(tmpdir(), "server-gate-steps-"));
  opened.directory = directory;
  const answerFile = join(directory, "answer.json");
  writeFileSync(answerFile, JSON.stringify({ id: "cli", ok: true, result }));
  const cliPath = join(directory, "orca");
  writeFileSync(cliPath, `#!/bin/sh\nexec cat "${answerFile}"\n`);
  chmodSync(cliPath, EXECUTABLE_MODE);
  return cliPath;
}

/** Records each grant, with its iteration, among the marks. */
function recordGrants(turns: AnswerTurns): void {
  turns.watch((record) => {
    if (record.kind === "grant") {
      seen.events.push({ kind: `grant:${record.step}`, iteration: seen.iteration });
    }
  });
}

/** Each mark, with whether it ran in the iteration of the last grant before it. */
function marksInTheirGrant(): { kind: string; inGrant: boolean }[] {
  let grantIteration: number | undefined;
  return seen.events.flatMap((event) => {
    if (event.kind.startsWith("grant:")) {
      grantIteration = event.iteration;
      return [];
    }
    return [{ kind: event.kind, inGrant: event.iteration === grantIteration }];
  });
}

/** Connects a client offering the given tools behind the gate. */
async function clientOf(
  gate: PolicyGate,
  tools: Parameters<typeof connectToolClient>[0]["tools"],
  targets: FakeTargetRegistry,
) {
  opened.client = await connectToolClient({
    tools,
    gate,
    targets,
    tier: "observe",
    variables: VARIABLES,
  });
  return opened.client.client;
}

describe("the work of each answer step runs in the iteration of its grant", () => {
  it("in orca_run_read on the CLI path, through the server's own composition", async () => {
    const env = loadEnv({
      variables: {
        ...VARIABLES,
        ORCA_CLI_PATH: standInCli({ rows: "r".repeat(FREE_ANSWER_BYTES + 1) }),
      },
    });
    const access = createOrcaAccess(env);
    const gate = createServerGate({
      config: createPolicyConfig(env),
      access,
      audit: { record: async () => undefined },
    });
    recordGrants(access.turns);
    const client = await clientOf(
      gate,
      [ORCA_RUN_READ_TOOL],
      new FakeTargetRegistry([createLocalTarget()]),
    );

    await client.callTool({
      name: ORCA_RUN_READ_TOOL_NAME,
      arguments: { target: "local", operation: "cli:worktree list" },
    });

    const marks = marksInTheirGrant();
    expect(new Set(marks.map((mark) => mark.kind))).toEqual(
      new Set(["redaction", "answer read", "tool output"]),
    );
    expect(marks.filter((mark) => mark.kind === "redaction")).toHaveLength(2);
    expect(marks.every((mark) => mark.inGrant)).toBe(true);
  });

  it("in a curated tool that reads through callGated", async () => {
    const env = loadEnv({
      variables: { ...VARIABLES, ORCA_CLI_PATH: standInCli(manyWorktreesAnswer(2)) },
    });
    const access = createOrcaAccess(env);
    const gate = createServerGate({
      config: createPolicyConfig(env),
      access,
      audit: { record: async () => undefined },
    });
    recordGrants(access.turns);
    const client = await clientOf(
      gate,
      [ORCA_WORKTREE_LIST_TOOL],
      new FakeTargetRegistry([createLocalTarget()]),
    );

    const result = await client.callTool({
      name: ORCA_WORKTREE_LIST_TOOL_NAME,
      arguments: { target: "local" },
    });

    expect(result.isError).not.toBe(true);
    const marks = marksInTheirGrant();
    expect(marks.map((mark) => mark.kind)).toEqual(
      expect.arrayContaining(["redaction", "answer read", "tool output"]),
    );
    expect(marks.every((mark) => mark.inGrant)).toBe(true);
  });

  it("in orca_run_read on a paired runtime's one-frame answer", async () => {
    const client = new FakeOrcaClient();
    client.responder = (request) =>
      request.method === "status.get"
        ? okReply(compatibleStatus())
        : okReply({ rows: "r".repeat(FREE_ANSWER_BYTES + 1) });
    const turns = new AnswerTurns();
    const shared = { answerSlots: new AnswerSlots(), pages: new OutputPageStore(), turns };
    const defaults = { timeoutMs: 30_000, outputLimitBytes: 65_536 };
    const native = new NativeBackend({
      ...shared,
      orcaUserDataPath: "/path/to/data",
      defaults,
      dialConcurrency: 2,
      client,
    });
    const runner = createCliInvoker({ concurrency: 1, turns });
    const cli = new CliBackend({
      runner,
      ...shared,
      actsOnThisMachine: () => false,
      defaults,
      served: EVERY_RUNTIME_SERVED,
    });
    const env = loadEnv({ variables: VARIABLES });
    const gate = new AuditedPolicyGate({
      turns,
      lookup: getClassificationLookup(),
      config: createPolicyConfig(env),
      router: new SurfaceBackendRouter({ cli, rpc: native }),
      audit: { record: async () => undefined },
    });
    recordGrants(turns);
    const mcp = await clientOf(
      gate,
      [ORCA_RUN_READ_TOOL],
      new FakeTargetRegistry([createPairedTarget({ name: "harness", environmentName: "harness" })]),
    );

    const result = await mcp.callTool({
      name: ORCA_RUN_READ_TOOL_NAME,
      arguments: { target: "harness", operation: "rpc:worktree.ps" },
    });

    expect(result.isError).not.toBe(true);

    const marks = marksInTheirGrant();
    expect(new Set(marks.map((mark) => mark.kind))).toEqual(
      new Set(["redaction", "answer read", "tool output"]),
    );
    expect(marks.filter((mark) => mark.kind === "redaction")).toHaveLength(2);
    expect(marks.every((mark) => mark.inGrant)).toBe(true);
  });
});
