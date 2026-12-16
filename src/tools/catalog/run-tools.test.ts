import { describe, expect, it } from "vitest";
import { AnswerTurns } from "../../backend/_shared/answer-turns.js";
import {
  DEFAULT_ORCA_BACKEND_ERROR_MESSAGES,
  OrcaBackendError,
  type OrcaBackendErrorCode,
} from "../../backend/errors.js";
import type { BackendRequest } from "../../backend/request.js";
import { getClassificationLookup } from "../../catalog/classification-lookup.js";
import { parseOperationAddress } from "../../catalog/operation.js";
import { createLocalTarget } from "../../fleet/target.js";
import { redactLogLine } from "../../logging.js";
import { UNTRUSTED_EXPLANATION_SENTENCE } from "../../policy/access/untrusted-text.js";
import { buildAuditRecord } from "../../policy/audit/audit-record.js";
import type { AuditEvent } from "../../policy/audit-event.js";
import { createPolicyConfig } from "../../policy/engine/policy-config.js";
import { AuditedPolicyGate } from "../../policy/engine/policy-gate.js";
import { type MatrixColumn, TIER_MATRIX } from "../../policy/engine/tier-matrix.js";
import { TIERS, type Tier, type TransportMode } from "../../policy/tier.js";
import { REDACTED, REDACTION_BUDGET, redactValue } from "../../redaction.js";
import {
  FakeBackend,
  FakeTargetRegistry,
  pairedTarget,
} from "../../test-support/gate/gate-fakes.js";
import {
  callToolOnce,
  errorOf,
  type ToolServerSetup,
} from "../../test-support/gate/tool-client.js";
import {
  FAKE_OFFERS,
  fakePairingCode,
  findKeptPiece,
  wrapWithShortLastPiece,
} from "../../test-support/redaction/fake-offers.js";
import { EARLIER_STEPS_SENTENCE } from "../_shared/action-errors.js";
import { ORCA_RUN_READ_TOOL, RUN_READ_CLASS_HINT } from "./orca-run-read.js";
import { ORCA_RUN_WRITE_TOOL } from "./orca-run-write.js";

/**
 * The run tools through the real policy gate (`AuditedPolicyGate` with the checked-in
 * classification and the pinned catalog) over a fake backend, called by a real MCP client.
 */

const MODES: readonly TransportMode[] = ["stdio", "http"];
const RUN_TOOLS = ["orca_run_read", "orca_run_write"] as const;

/** One plain call for each matrix column, on the local target. */
const CALL_FOR_COLUMN: Readonly<Record<MatrixColumn, Record<string, unknown>>> = {
  read: { operation: "cli:agent list" },
  message: { operation: "cli:agent send", positionals: ["agent-1", "hello"] },
  write: { operation: "cli:chat rename" },
  exec: { operation: "cli:terminal create" },
  destructive: { operation: "cli:terminal close" },
  admin: { operation: "cli:host name" },
  self: { operation: "cli:account list" },
  unclassified: { operation: "cli:not-a-command" },
};
const COLUMNS = Object.keys(CALL_FOR_COLUMN) as MatrixColumn[];

/** A gate over a fake backend, with the audit events it records and the targets it knows. */
function buildWorld(answer: (request: BackendRequest) => unknown = () => ({ ok: true })) {
  const events: AuditEvent[] = [];
  const backend = new FakeBackend(answer);
  const gate = new AuditedPolicyGate({
    turns: new AnswerTurns(),
    lookup: getClassificationLookup(),
    config: createPolicyConfig({
      ORCA_MCP_TIER: "full",
      ORCA_MCP_TARGETS: undefined,
      ORCA_MCP_DENY: undefined,
    }),
    router: backend,
    audit: { record: async (event) => void events.push(event) },
  });
  const targets = new FakeTargetRegistry([createLocalTarget(), pairedTarget("paired")]);
  return { gate, backend, events, targets };
}

/** The server setup for a world, a tier and a transport mode. */
function setupFor(
  world: ReturnType<typeof buildWorld>,
  tier: Tier,
  mode: TransportMode,
): ToolServerSetup {
  return {
    tools: [ORCA_RUN_READ_TOOL, ORCA_RUN_WRITE_TOOL],
    gate: world.gate,
    targets: world.targets,
    tier,
    mode,
  };
}

/** What a run tool does with a column at a tier over a mode: run it, or refuse with a reason. */
function expectedReason(
  tool: (typeof RUN_TOOLS)[number],
  column: MatrixColumn,
  context: { tier: Tier; mode: TransportMode },
): string | undefined {
  if (column === "unclassified" && context.mode === "http") {
    return "uncatalogued_over_http";
  }
  if (tool === "orca_run_read" && column !== "read") {
    return "class_limit";
  }
  const rule = TIER_MATRIX[context.mode][context.tier][column];
  if (rule === "allow") {
    return undefined;
  }
  return rule === "confirm" ? "confirmation_unavailable" : rule;
}

describe("the run tools' tier matrix", () => {
  it("uses a command of each class for its column", () => {
    const lookup = getClassificationLookup();

    const classes = COLUMNS.map((column) =>
      lookup.lookup(parseOperationAddress(String(CALL_FOR_COLUMN[column].operation))),
    );

    expect(classes).toEqual([...COLUMNS.slice(0, -1), undefined]);
  });

  for (const tool of RUN_TOOLS) {
    for (const mode of MODES) {
      for (const tier of TIERS) {
        it.each(COLUMNS)(`${tool} over ${mode} at ${tier}: %s`, async (column) => {
          const world = buildWorld();
          const args = { target: "local", ...CALL_FOR_COLUMN[column] };

          const result = await callToolOnce(setupFor(world, tier, mode), tool, args);

          const reason = expectedReason(tool, column, { tier, mode });
          if (reason === undefined) {
            expect(result.isError).toBeUndefined();
            expect(result.structuredContent).toMatchObject({
              target: "local",
              untrusted: { ok: true },
            });
          } else {
            expect(errorOf(result)).toMatchObject({ code: "policy_denied", reason });
            expect(world.backend.requests).toEqual([]);
          }
          expect(world.events.filter((event) => event.kind === "decision")).toHaveLength(1);
        });
      }
    }
  }
});

describe("orca_run_read", () => {
  it("runs a read call at observe and reports the class the gate applied", async () => {
    const world = buildWorld(() => ({ agents: [] }));

    const result = await callToolOnce(setupFor(world, "observe", "stdio"), "orca_run_read", {
      target: "paired",
      operation: "cli:agent list",
    });

    expect(result.structuredContent).toEqual({
      target: "paired",
      operation: "cli:agent list",
      operationClass: "read",
      confirmedByHuman: false,
      backend: "cli",
      untrusted: { agents: [] },
    });
  });

  it("runs a runtime method with its parameters at observe over HTTP, served by native", async () => {
    const world = buildWorld(() => ({ files: [] }));

    const result = await callToolOnce(setupFor(world, "observe", "http"), "orca_run_read", {
      target: "paired",
      operation: "rpc:git.diff",
      params: { worktree: "id:wt-1", filePath: "a.ts", staged: false },
    });

    expect(result.structuredContent).toEqual({
      target: "paired",
      operation: "rpc:git.diff",
      operationClass: "read",
      confirmedByHuman: false,
      backend: "native",
      untrusted: { files: [] },
    });
    expect(world.backend.requests[0]?.args).toEqual({
      kind: "rpc",
      params: { worktree: "id:wt-1", filePath: "a.ts", staged: false },
    });
  });

  it("answers rpc:ui.get with no session token in the answer, the audit record or a log line", async () => {
    const token = "session-sentinel-4d7e";
    const link = `https://search.example.com/search?token=${token}&q=orca`;
    const world = buildWorld(() => ({
      browserKagiSessionLink: link,
      recent: [link],
      note: `Saved ${link} for later.`,
    }));

    const result = await callToolOnce(setupFor(world, "full", "stdio"), "orca_run_write", {
      target: "local",
      operation: "rpc:ui.get",
      params: {},
    });
    const records = world.events.map(buildAuditRecord);
    const logLines = records.map((record) => redactLogLine(JSON.stringify(record)));

    expect(result.structuredContent).toMatchObject({ operation: "rpc:ui.get", backend: "native" });
    expect(JSON.stringify(result.structuredContent)).toContain("search?token=[redacted]&q=orca");
    expect(JSON.stringify(result)).not.toContain(token);
    expect(JSON.stringify(records)).not.toContain(token);
    expect(logLines.join("")).not.toContain(token);
  });

  it("keeps a __proto__ parameter as the key it is, so the gate refuses it as undeclared", async () => {
    const world = buildWorld();
    const params = JSON.parse('{"worktree": "id:wt-1", "__proto__": {"x": 1}}');

    const result = await callToolOnce(setupFor(world, "full", "stdio"), "orca_run_read", {
      target: "local",
      operation: "rpc:git.status",
      params,
    });

    expect(errorOf(result)).toMatchObject({ code: "policy_denied", reason: "arguments_refused" });
    expect(String(errorOf(result).message)).toContain("__proto__");
    expect(world.backend.requests).toEqual([]);
  });

  it("refuses a read command whose arguments raise its class, and points to orca_run_write", async () => {
    const world = buildWorld();

    const result = await callToolOnce(setupFor(world, "full", "stdio"), "orca_run_read", {
      target: "local",
      operation: "cli:drive read",
      flags: { download: "file-1" },
    });

    expect(errorOf(result)).toMatchObject({ code: "policy_denied", reason: "class_limit" });
    expect(String(errorOf(result).message)).toContain(RUN_READ_CLASS_HINT);
    expect(world.backend.requests).toEqual([]);
  });

  it("records the class the gate applied in the one decision it audits", async () => {
    const world = buildWorld();

    await callToolOnce(setupFor(world, "observe", "stdio"), "orca_run_read", {
      target: "local",
      operation: "cli:terminal close",
    });

    const decisions = world.events.filter((event) => event.kind === "decision");
    expect(decisions).toEqual([
      expect.objectContaining({
        call: expect.objectContaining({ tool: "orca_run_read" }),
        decision: expect.objectContaining({ reason: "class_limit", operationClass: "destructive" }),
      }),
    ]);
  });
});

describe("the run tools' refusals", () => {
  it.each(TIERS)("refuses a local-path flag over HTTP at %s", async (tier) => {
    const world = buildWorld();

    const result = await callToolOnce(setupFor(world, tier, "http"), "orca_run_write", {
      target: "local",
      operation: "cli:drive read",
      positionals: ["file-1"],
      flags: { out: "/path/to/data" },
    });

    expect(errorOf(result)).toMatchObject({
      code: "policy_denied",
      reason: "local_path_over_http",
    });
    expect(world.backend.requests).toEqual([]);
  });

  it("refuses a self command over HTTP even at full", async () => {
    const world = buildWorld();

    const result = await callToolOnce(setupFor(world, "full", "http"), "orca_run_write", {
      target: "local",
      operation: "cli:account list",
    });

    expect(errorOf(result)).toMatchObject({ code: "policy_denied", reason: "self_over_http" });
  });

  it.each(MODES)("points an unknown command to orca_search over %s", async (mode) => {
    const world = buildWorld();

    const result = await callToolOnce(setupFor(world, "observe", mode), "orca_run_read", {
      target: "local",
      operation: "cli:worktree frobnicate",
    });

    expect(String(errorOf(result).message)).toContain("orca_search");
  });

  it("points an unknown command to orca_search when it fails after the gate allowed it", async () => {
    const world = buildWorld(() => {
      throw new Error("not reached");
    });

    const result = await callToolOnce(setupFor(world, "full", "stdio"), "orca_run_write", {
      target: "local",
      operation: "cli:worktree frobnicate",
    });

    expect(errorOf(result)).toMatchObject({ code: "internal" });
    expect(String(errorOf(result).message)).toContain("orca_search");
  });

  it("does not point an entry point Orca runs before its parser to orca_search", async () => {
    const world = buildWorld();

    const result = await callToolOnce(setupFor(world, "full", "stdio"), "orca_run_write", {
      target: "local",
      operation: "cli:agent-teams-tmux",
    });

    expect(result.isError).toBe(true);
    expect(String(errorOf(result).message)).not.toContain("orca_search");
  });

  it.each([
    { name: "params on a cli: command", operation: "cli:agent list", extra: { params: {} } },
    { name: "flags on an rpc: method", operation: "rpc:git.diff", extra: { flags: { a: "b" } } },
  ])("refuses $name before the gate", async ({ operation, extra }) => {
    const world = buildWorld();

    const result = await callToolOnce(setupFor(world, "full", "stdio"), "orca_run_write", {
      target: "local",
      operation,
      ...extra,
    });

    expect(errorOf(result)).toMatchObject({ code: "invalid_arguments" });
    expect(world.events).toEqual([]);
  });

  it.each([
    { name: "a list", params: [] },
    { name: "a string", params: "x" },
    { name: "a name too long", params: { ["n".repeat(129)]: 1 } },
  ])("refuses params that are $name", async ({ params }) => {
    const world = buildWorld();

    const result = await callToolOnce(setupFor(world, "full", "stdio"), "orca_run_read", {
      target: "local",
      operation: "rpc:git.diff",
      params,
    });

    expect(result.isError).toBe(true);
    expect(world.events).toEqual([]);
  });

  it("refuses a target-selection flag on a catalogued command", async () => {
    const world = buildWorld();

    const result = await callToolOnce(setupFor(world, "full", "stdio"), "orca_run_write", {
      target: "local",
      operation: "cli:agent list",
      flags: { "pairing-code": "fake" },
    });

    expect(result.isError).toBe(true);
    expect(world.backend.requests).toEqual([]);
  });

  it.each([
    ["a malformed operation", { operation: "worktree list" }],
    ["a flag in the operation", { operation: "cli:worktree list --all" }],
    ["a positional that is a flag", { operation: "cli:agent show", positionals: ["--all"] }],
    ["a malformed flag name", { operation: "cli:agent list", flags: { "--all": true } }],
    ["a false switch", { operation: "cli:agent list", flags: { all: false } }],
  ])("refuses %s as invalid arguments", async (_label, args) => {
    const world = buildWorld();

    const result = await callToolOnce(setupFor(world, "full", "stdio"), "orca_run_write", {
      target: "local",
      ...args,
    });

    expect(errorOf(result)).toMatchObject({ code: "invalid_arguments" });
    expect(world.events).toEqual([]);
  });

  it("refuses a target this client may not use", async () => {
    const world = buildWorld();

    const result = await callToolOnce(setupFor(world, "full", "stdio"), "orca_run_read", {
      target: "elsewhere",
      operation: "cli:agent list",
    });

    expect(errorOf(result)).toMatchObject({ code: "unknown_target" });
  });
});

describe("the run tools' output", () => {
  it("removes a pairing link and code from real-shaped output", async () => {
    const pairingLink = "orca://pair?code=eyJ2IjoxLCJ0IjoiZmFrZSJ9";
    const world = buildWorld(() => ({
      environments: [
        { name: "lab", note: `paired with ${pairingLink}`, pairingCode: "fake-code-1" },
      ],
    }));

    const result = await callToolOnce(setupFor(world, "full", "stdio"), "orca_run_read", {
      target: "local",
      operation: "cli:agent list",
    });

    const text = JSON.stringify(result);
    expect(text).not.toContain(pairingLink);
    expect(text).not.toContain("fake-code-1");
    expect(text).toContain(REDACTED);
  });

  it("removes a pairing link wrapped over a screen's rows from the answer, audit and log", async () => {
    const fake = FAKE_OFFERS[2];
    const { rows } = wrapWithShortLastPiece(fake, "done");
    const screen = { terminal: { status: "running", tail: rows, truncated: false } };
    const world = buildWorld(() => screen);

    const result = await callToolOnce(setupFor(world, "observe", "stdio"), "orca_run_read", {
      target: "paired",
      operation: "cli:terminal read",
      flags: { terminal: "term_fake", screen: true },
    });
    const records = world.events.map(buildAuditRecord);
    const logLines = records.map((record) => redactLogLine(JSON.stringify(record)));

    const tail = (result.structuredContent as { untrusted: typeof screen }).untrusted.terminal.tail;
    expect(tail.at(-1)).toBe(`${REDACTED} done`);
    const code = fakePairingCode(fake);
    expect(findKeptPiece([JSON.stringify(result), ...logLines], code)).toBeUndefined();
  });

  it("keeps a page token in the answer, so the client can send it back for the next page", async () => {
    const pageToken = "CiAKGjBpNDd2Nmp2Zml2cXRwYjBpOXA";
    const world = buildWorld(() => ({ files: [], nextPageToken: pageToken }));
    const setup = setupFor(world, "observe", "stdio");

    const first = await callToolOnce(setup, "orca_run_read", {
      target: "paired",
      operation: "rpc:google.drive.list",
      params: { folder: "root" },
    });
    const next = (first.structuredContent as { untrusted: { nextPageToken: string } }).untrusted;
    await callToolOnce(setup, "orca_run_read", {
      target: "paired",
      operation: "rpc:google.drive.list",
      params: { folder: "root", pageToken: next.nextPageToken },
    });

    expect(next.nextPageToken).toBe(pageToken);
    expect(world.backend.requests[1]?.args).toEqual({
      kind: "rpc",
      params: { folder: "root", pageToken },
    });
  });

  it("sends an answer larger than the output limit as the start of its JSON text, marked", async () => {
    const world = buildWorld(() => ({ text: "x".repeat(200_000) }));

    const result = await callToolOnce(
      { ...setupFor(world, "full", "stdio"), variables: { ORCA_MCP_OUTPUT_LIMIT_BYTES: "65536" } },
      "orca_run_read",
      { target: "local", operation: "cli:agent list" },
    );

    const { structuredContent, content } = result;
    expect(structuredContent).toMatchObject({ truncated: true });
    expect(String(structuredContent?.untrusted)).toMatch(/^\{"text":"x+…\[truncated\]$/);
    expect(JSON.stringify({ structuredContent, content }).length).toBeLessThanOrEqual(65_536);
  });

  it("reports a failure after the gate allowed the call with the class it applied", async () => {
    const world = buildWorld(() => {
      throw new Error("not a backend error");
    });

    const result = await callToolOnce(setupFor(world, "full", "stdio"), "orca_run_read", {
      target: "local",
      operation: "cli:agent list",
    });

    expect(result.isError).toBe(true);
  });
});

describe("the run tools' failures", () => {
  /** A world whose backend fails every call the way the target's Orca refuses one. */
  function refusingWorld(code: OrcaBackendErrorCode) {
    return buildWorld(() => {
      throw new OrcaBackendError({ code, orcaCode: "some_refusal", orcaMessage: "Refused." });
    });
  }

  it.each([
    "orca_error",
    "invalid_arguments",
    "not_supported",
    "target_unauthenticated",
    "incompatible_protocol",
  ] as const)("say a write's earlier steps may have completed after Orca's %s", async (code) => {
    const setup = setupFor(refusingWorld(code), "full", "stdio");

    const result = await callToolOnce(setup, "orca_run_write", {
      target: "local",
      ...CALL_FOR_COLUMN.write,
    });

    expect(errorOf(result)).toMatchObject({
      code,
      message: `${DEFAULT_ORCA_BACKEND_ERROR_MESSAGES[code]} ${EARLIER_STEPS_SENTENCE} ${UNTRUSTED_EXPLANATION_SENTENCE}`,
      untrusted: { message: "Refused." },
    });
  });

  it("never show the backend's own never-started flag", async () => {
    const world = buildWorld(() => {
      throw new OrcaBackendError({ code: "timeout", serverNeverStarted: true });
    });

    const result = await callToolOnce(setupFor(world, "full", "stdio"), "orca_run_read", {
      target: "local",
      operation: "cli:agent list",
    });

    expect(errorOf(result)).toMatchObject({ code: "timeout" });
    expect(JSON.stringify(result)).not.toMatch(/serverNeverStarted/);
  });

  it("add nothing to a read's failure", async () => {
    const setup = setupFor(refusingWorld("orca_error"), "full", "stdio");

    const result = await callToolOnce(setup, "orca_run_write", {
      target: "local",
      ...CALL_FOR_COLUMN.read,
    });

    expect(errorOf(result).message).toBe(
      `${DEFAULT_ORCA_BACKEND_ERROR_MESSAGES.orca_error} ${UNTRUSTED_EXPLANATION_SENTENCE}`,
    );
  });

  it("add nothing to a timeout, whose words already say it may have taken effect", async () => {
    const setup = setupFor(refusingWorld("timeout"), "full", "stdio");

    const result = await callToolOnce(setup, "orca_run_write", {
      target: "local",
      ...CALL_FOR_COLUMN.write,
    });

    expect(String(errorOf(result).message)).not.toContain(EARLIER_STEPS_SENTENCE);
  });

  it("add nothing when this server refused the arguments before the target answered", async () => {
    const world = buildWorld(() => {
      throw new OrcaBackendError({
        code: "invalid_arguments",
        message: "A lone link is not a command.",
      });
    });

    const result = await callToolOnce(setupFor(world, "full", "stdio"), "orca_run_write", {
      target: "local",
      ...CALL_FOR_COLUMN.write,
    });

    expect(errorOf(result).message).toBe("A lone link is not a command.");
  });
});

describe("the run tools and an answer withheld for its rows", () => {
  /** A world whose every answer has more rows than a budget of 3, so the backend withheld it. */
  function withheldWorld() {
    const small = { ...REDACTION_BUDGET, rows: 3 };
    return buildWorld(() => redactValue({ rows: ["a", "b", "c"] }, "content", small));
  }

  it("orca_run_read says the call ran and its answer was withheld, not that Orca sent it", async () => {
    const result = await callToolOnce(setupFor(withheldWorld(), "full", "stdio"), "orca_run_read", {
      target: "local",
      ...CALL_FOR_COLUMN.read,
    });

    expect(errorOf(result)).toMatchObject({ code: "unexpected_answer" });
    expect(errorOf(result).message).toMatch(
      /^Orca ran cli:agent list, but its answer has more rows than this server checks for secrets/,
    );
  });

  it("orca_run_write says too that the call has taken effect", async () => {
    const result = await callToolOnce(
      setupFor(withheldWorld(), "full", "stdio"),
      "orca_run_write",
      {
        target: "local",
        ...CALL_FOR_COLUMN.write,
      },
    );

    expect(errorOf(result)).toMatchObject({ code: "unexpected_answer" });
    expect(errorOf(result).message).toMatch(/^Orca ran cli:chat rename, but its answer/);
    expect(errorOf(result).message).toContain(
      "If the call changes something, it has taken effect: check before you retry it.",
    );
  });
});
