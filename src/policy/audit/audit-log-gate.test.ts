import * as fs from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { AnswerTurns } from "../../backend/_shared/answer-turns.js";
import { getClassificationLookup } from "../../catalog/classification-lookup.js";
import { parseOperationAddress } from "../../catalog/operation.js";
import { createLocalTarget } from "../../fleet/target.js";
import {
  FakeBackend,
  FakeTargetRegistry,
  pairedTarget,
} from "../../test-support/gate/gate-fakes.js";
import { FakeStreamBackend } from "../../test-support/gate/stream-fakes.js";
import { callToolOnce, errorOf } from "../../test-support/gate/tool-client.js";
import { ORCA_RUN_READ_TOOL } from "../../tools/catalog/orca-run-read.js";
import { createPolicyConfig } from "../engine/policy-config.js";
import { AuditedPolicyGate } from "../engine/policy-gate.js";
import { AUDIT_UNAVAILABLE_MESSAGE, AuditUnavailableError, type PolicyCall } from "../gate.js";
import type { Tier } from "../tier.js";
import {
  AUDIT_FILE_FAILURE_MESSAGE,
  AUDIT_FILE_REFUSAL_MESSAGE,
  AuditLog,
  type AuditLogger,
} from "./audit-log.js";
import { RotatingFile, type RotatingFileSystem } from "./rotating-file.js";

/*
 * The real policy gate over the real audit log, whose real rotating file sits on a filesystem
 * that fails: what a full disk or a read-only volume does to a call, a subscription and a read.
 */

const LOCAL = createLocalTarget();
const ALPHA = pairedTarget("alpha");
const WORKTREE_LIST = parseOperationAddress("cli:worktree list");
const FILE_PATH = "/path/to/data/audit/audit.log";
const FILE_ERRORS = ["ENOSPC", "EROFS"] as const;

/** A logger that keeps every line it is given. */
class RecordingLogger implements AuditLogger {
  readonly infos: object[] = [];
  readonly errors: { fields: object; message: string }[] = [];

  info(fields: object): void {
    this.infos.push(fields);
  }

  error(fields: object, message: string): void {
    this.errors.push({ fields, message });
  }
}

/** A filesystem whose appends fail with `code` once `failsAfter` appends have succeeded. */
function failingFileSystem(code: string, failsAfter = 0): RotatingFileSystem {
  let appends = 0;
  return {
    stat: async () => Promise.reject(Object.assign(new Error("ENOENT"), { code: "ENOENT" })),
    appendFile: async () => {
      appends += 1;
      if (appends > failsAfter) {
        throw Object.assign(new Error(`${code}: write '${FILE_PATH}'`), { code });
      }
    },
    chmod: async () => undefined,
    truncate: fs.truncate,
    rename: fs.rename,
    rm: fs.rm,
  };
}

/** The real audit log over a rotating file on the given filesystem. */
function auditLogOn(fileSystem: RotatingFileSystem): { audit: AuditLog; logger: RecordingLogger } {
  const logger = new RecordingLogger();
  const file = new RotatingFile({ path: FILE_PATH, maxBytes: 1024, keptFiles: 1, fileSystem });
  return { audit: new AuditLog(logger, file), logger };
}

/** The real gate at a tier, over a router and an audit log. */
function gateOver(
  router: FakeBackend | FakeStreamBackend,
  audit: AuditLog,
  tier: Tier = "full",
): AuditedPolicyGate {
  return new AuditedPolicyGate({
    turns: new AnswerTurns(),
    lookup: getClassificationLookup(),
    config: createPolicyConfig({
      ORCA_MCP_TIER: tier,
      ORCA_MCP_TARGETS: undefined,
      ORCA_MCP_DENY: undefined,
    }),
    router,
    audit,
  });
}

/** `cli:worktree list` on the local target, at a tier. */
function worktreeList(tier: Tier = "full"): PolicyCall {
  return {
    auth: { scheme: "stdio", clientId: "stdio", tier },
    mode: "stdio",
    tool: "orca_run_read",
    origin: "tool",
    target: LOCAL,
    operation: WORKTREE_LIST,
    args: { kind: "cli", positionals: [], flags: {} },
    options: { answerRun: new AnswerTurns().open() },
  };
}

describe.each(FILE_ERRORS)("the policy gate when the audit file fails with %s", (code) => {
  it("refuses an allowed call with the audit error and sends nothing", async () => {
    const backend = new FakeBackend(() => ({ worktrees: [] }));
    const { audit, logger } = auditLogOn(failingFileSystem(code));

    const execution = await gateOver(backend, audit).execute(worktreeList());

    expect(execution).toMatchObject({
      status: "failed",
      decision: { allowed: true },
      error: { code: "internal", message: AUDIT_UNAVAILABLE_MESSAGE },
    });
    expect(backend.requests).toEqual([]);
    expect(logger.errors).toEqual([
      {
        fields: { auditFileError: code, auditKind: "decision" },
        message: AUDIT_FILE_REFUSAL_MESSAGE,
      },
    ]);
  });

  it("gives the client the internal audit error from a tool", async () => {
    const backend = new FakeBackend(() => ({ worktrees: [] }));
    const { audit } = auditLogOn(failingFileSystem(code));
    const setup = {
      tools: [ORCA_RUN_READ_TOOL],
      gate: gateOver(backend, audit),
      targets: new FakeTargetRegistry([LOCAL]),
    };

    const result = await callToolOnce(setup, "orca_run_read", {
      target: "local",
      operation: "cli:worktree list",
    });

    expect(result.isError).toBe(true);
    expect(errorOf(result)).toMatchObject({ code: "internal", message: AUDIT_UNAVAILABLE_MESSAGE });
    expect(backend.requests).toEqual([]);
  });

  it("still denies a refused call, whose record gates nothing", async () => {
    const backend = new FakeBackend(() => ({ closed: true }));
    const { audit, logger } = auditLogOn(failingFileSystem(code));
    const call = {
      ...worktreeList("observe"),
      operation: parseOperationAddress("cli:terminal close"),
      args: { kind: "cli", positionals: [], flags: { terminal: "term-1" } },
    } as const;

    const execution = await gateOver(backend, audit, "observe").execute(call);

    expect(execution.status).toBe("denied");
    expect(backend.requests).toEqual([]);
    expect(logger.errors.map((line) => line.message)).toEqual([AUDIT_FILE_FAILURE_MESSAGE]);
  });

  it("keeps a finished call's result when only its outcome cannot be written", async () => {
    const backend = new FakeBackend(() => ({ worktrees: [] }));
    const { audit, logger } = auditLogOn(failingFileSystem(code, 1));

    const execution = await gateOver(backend, audit).execute(worktreeList());
    await audit.close();

    expect(execution.status).toBe("succeeded");
    expect(backend.requests).toHaveLength(1);
    expect(logger.errors).toEqual([
      {
        fields: { auditFileError: code, auditKind: "outcome" },
        message: AUDIT_FILE_FAILURE_MESSAGE,
      },
    ]);
  });

  it("opens no server subscription", async () => {
    const backend = new FakeStreamBackend();
    const { audit } = auditLogOn(failingFileSystem(code));

    const opening = await gateOver(backend, audit).openServerSubscription({
      stream: "notifications",
      target: ALPHA,
      mode: "http",
      onEvent: () => undefined,
    });

    expect(opening).toMatchObject({
      status: "failed",
      error: { code: "internal", message: AUDIT_UNAVAILABLE_MESSAGE },
    });
    expect(backend.streams).toEqual([]);
  });

  it("returns nothing from a read of the journal", async () => {
    const { audit } = auditLogOn(failingFileSystem(code));

    const recording = gateOver(new FakeStreamBackend(), audit).recordStreamRead({
      auth: { scheme: "stdio", clientId: "stdio", tier: "full" },
      tool: "orca_events_since",
      origin: "tool",
      reads: [],
    });

    await expect(recording).rejects.toBeInstanceOf(AuditUnavailableError);
  });
});

/** A filesystem that keeps every appended line, each append finishing on a later turn. */
function slowRecordingFileSystem(lines: string[]): RotatingFileSystem {
  return {
    ...failingFileSystem("ENOSPC", Number.POSITIVE_INFINITY),
    appendFile: async (_path, text) => {
      await new Promise((resolve) => setImmediate(resolve));
      lines.push(text);
    },
  };
}

/** The `event` field of each audit line. */
function eventsOf(lines: readonly string[]): string[] {
  return lines.map((line) => (JSON.parse(line) as { event: string }).event);
}

describe("the policy gate over an audit file that is slow to write", () => {
  it("runs a call only once its decision is on disk", async () => {
    const lines: string[] = [];
    const seenWhenCalled: string[][] = [];
    const backend = new FakeBackend(() => {
      seenWhenCalled.push(eventsOf(lines));
      return { worktrees: [] };
    });
    const { audit } = auditLogOn(slowRecordingFileSystem(lines));

    await gateOver(backend, audit).execute(worktreeList());

    expect(seenWhenCalled).toEqual([["decision"]]);
  });

  it("writes each call's outcome after its decision and before the next call's decision", async () => {
    const lines: string[] = [];
    const backend = new FakeBackend(() => ({ worktrees: [] }));
    const { audit } = auditLogOn(slowRecordingFileSystem(lines));
    const gate = gateOver(backend, audit);

    await gate.execute(worktreeList());
    await gate.execute(worktreeList());
    await audit.close();

    expect(eventsOf(lines)).toEqual(["decision", "outcome", "decision", "outcome"]);
  });

  it("returns a call's result before its outcome is on disk", async () => {
    const lines: string[] = [];
    const backend = new FakeBackend(() => ({ worktrees: [] }));
    const { audit } = auditLogOn(slowRecordingFileSystem(lines));

    const execution = await gateOver(backend, audit).execute(worktreeList());

    expect(execution.status).toBe("succeeded");
    expect(eventsOf(lines)).toEqual(["decision"]);
    await audit.close();
    expect(eventsOf(lines)).toEqual(["decision", "outcome"]);
  });
});
