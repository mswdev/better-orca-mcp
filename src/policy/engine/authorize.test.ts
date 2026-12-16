import { describe, expect, it } from "vitest";
import { AnswerTurns } from "../../backend/_shared/answer-turns.js";
import type { CliFlags } from "../../backend/request.js";
import type { ClassificationLookup } from "../../catalog/classification.js";
import { getClassificationLookup } from "../../catalog/classification-lookup.js";
import { CLASSIFICATION_TABLE } from "../../catalog/classification-table.js";
import { type OperationClass, parseOperationAddress } from "../../catalog/operation.js";
import { createLocalTarget, createPairedTarget } from "../../fleet/target.js";
import { FakeBackend } from "../../test-support/gate/gate-fakes.js";
import type { AuditEvent } from "../audit-event.js";
import type { AuthContext } from "../auth-context.js";
import type { ConfirmationOutcome, ConfirmationPrompt, ConfirmFn } from "../confirmation.js";
import type { PolicyCall, PolicyDecision, PolicyRequest, RequestOrigin } from "../gate.js";
import { TIERS, type Tier, type TransportMode } from "../tier.js";
import { authorize } from "./authorize.js";
import { createPolicyConfig, type PolicyConfig } from "./policy-config.js";
import { AuditedPolicyGate } from "./policy-gate.js";
import { TIER_MATRIX } from "./tier-matrix.js";

/**
 * Expected outcome of every tier against every class, per transport mode, written out by hand
 * from the tier definitions so a reader can check it at a glance. The confirm function
 * answers `confirmed` whenever it is asked.
 *
 *   A  allowed without asking          C  allowed after a human confirmed
 *   T  refused: tier                   S  refused: self_over_http
 *   U  refused: unclassified           X  refused: sandbox_destructive
 */
type Cell = "A" | "C" | "T" | "S" | "U" | "X";
type Column = OperationClass | "unclassified";
type Row = Readonly<Record<Column, Cell>>;
type Grid = Readonly<Record<Tier, Row>>;

// biome-ignore format: aligned so the expectations read as a table
const FOR_TOOLS_AND_RESOURCES: Readonly<Record<TransportMode, Grid>> = {
  stdio: {
    observe:        { read: "A", message: "T", write: "T", exec: "T", destructive: "T", admin: "T", self: "T", unclassified: "U" },
    message:        { read: "A", message: "A", write: "T", exec: "T", destructive: "T", admin: "T", self: "T", unclassified: "U" },
    "full-confirm": { read: "A", message: "A", write: "A", exec: "A", destructive: "C", admin: "A", self: "T", unclassified: "U" },
    full:           { read: "A", message: "A", write: "A", exec: "A", destructive: "A", admin: "A", self: "A", unclassified: "A" },
  },
  http: {
    observe:        { read: "A", message: "T", write: "T", exec: "T", destructive: "T", admin: "T", self: "S", unclassified: "U" },
    message:        { read: "A", message: "A", write: "T", exec: "T", destructive: "T", admin: "T", self: "S", unclassified: "U" },
    "full-confirm": { read: "A", message: "A", write: "A", exec: "A", destructive: "C", admin: "A", self: "S", unclassified: "U" },
    full:           { read: "A", message: "A", write: "A", exec: "A", destructive: "A", admin: "A", self: "S", unclassified: "A" },
  },
};

// biome-ignore format: aligned so the expectations read as a table
const FOR_SANDBOX_SCRIPTS: Readonly<Record<TransportMode, Grid>> = {
  stdio: {
    observe:        { read: "A", message: "T", write: "T", exec: "T", destructive: "T", admin: "T", self: "T", unclassified: "U" },
    message:        { read: "A", message: "A", write: "T", exec: "T", destructive: "T", admin: "T", self: "T", unclassified: "U" },
    "full-confirm": { read: "A", message: "A", write: "A", exec: "A", destructive: "X", admin: "A", self: "T", unclassified: "U" },
    full:           { read: "A", message: "A", write: "A", exec: "A", destructive: "A", admin: "A", self: "A", unclassified: "A" },
  },
  http: {
    observe:        { read: "A", message: "T", write: "T", exec: "T", destructive: "T", admin: "T", self: "S", unclassified: "U" },
    message:        { read: "A", message: "A", write: "T", exec: "T", destructive: "T", admin: "T", self: "S", unclassified: "U" },
    "full-confirm": { read: "A", message: "A", write: "A", exec: "A", destructive: "X", admin: "A", self: "S", unclassified: "U" },
    full:           { read: "A", message: "A", write: "A", exec: "A", destructive: "A", admin: "A", self: "S", unclassified: "A" },
  },
};

const EXPECTED_BY_ORIGIN: Readonly<Record<RequestOrigin, Readonly<Record<TransportMode, Grid>>>> = {
  tool: FOR_TOOLS_AND_RESOURCES,
  resource: FOR_TOOLS_AND_RESOURCES,
  sandbox: FOR_SANDBOX_SCRIPTS,
  // The server's own subscriptions always ask at `observe`; the matrix is the tools' one.
  server: FOR_TOOLS_AND_RESOURCES,
};

const DENIAL_REASON_BY_CELL = {
  T: "tier",
  S: "self_over_http",
  U: "unclassified",
  X: "sandbox_destructive",
} as const;

const OPERATION = parseOperationAddress("cli:worktree rm");
const LOCAL = createLocalTarget();

/** A lookup that gives every operation the same class. */
function lookupAnswering(operationClass: OperationClass | undefined): ClassificationLookup {
  return { lookup: () => operationClass, argumentRule: () => undefined };
}

/** A confirm function that records its prompts and gives one answer. */
function confirmAnswering(
  outcome: ConfirmationOutcome,
): ConfirmFn & { prompts: ConfirmationPrompt[] } {
  const prompts: ConfirmationPrompt[] = [];
  const confirm = async (prompt: ConfirmationPrompt) => {
    prompts.push(prompt);
    return outcome;
  };
  return Object.assign(confirm, { prompts });
}

function authContext(tier: Tier): AuthContext {
  return { scheme: "bearer", clientId: "bearer", tier };
}

function buildRequest(overrides: Partial<PolicyRequest> = {}): PolicyRequest {
  return {
    auth: authContext("full"),
    mode: "stdio",
    tool: "orca_test",
    origin: "tool",
    target: LOCAL,
    operation: OPERATION,
    ...overrides,
  };
}

function buildConfig(
  overrides: Partial<Parameters<typeof createPolicyConfig>[0]> = {},
): PolicyConfig {
  return createPolicyConfig({
    ORCA_MCP_TIER: "full",
    ORCA_MCP_TARGETS: undefined,
    ORCA_MCP_DENY: undefined,
    ...overrides,
  });
}

/** Reduces a decision to its cell letter. */
function cellOf(decision: PolicyDecision): Cell {
  if (decision.allowed) {
    return decision.confirmedByHuman ? "C" : "A";
  }
  const entry = Object.entries(DENIAL_REASON_BY_CELL).find(
    ([, reason]) => reason === decision.reason,
  );
  return (entry?.[0] ?? "?") as Cell;
}

const MATRIX_CASES = (["tool", "resource", "sandbox"] as const).flatMap((origin) =>
  (["stdio", "http"] as const).flatMap((mode) =>
    TIERS.flatMap((tier) =>
      Object.entries(EXPECTED_BY_ORIGIN[origin][mode][tier]).map(([column, expected]) => ({
        origin,
        mode,
        tier,
        column: column as Column,
        expected,
      })),
    ),
  ),
);

describe("authorize: the policy matrix", () => {
  it("covers every origin, mode, tier and column", () => {
    expect(MATRIX_CASES).toHaveLength(3 * 2 * 4 * 8);
  });

  it.each(MATRIX_CASES)(
    "$origin over $mode, tier $tier, $column → $expected",
    async ({ origin, mode, tier, column, expected }) => {
      const operationClass = column === "unclassified" ? undefined : column;
      const request = buildRequest({
        origin,
        mode,
        auth: authContext(tier),
        confirm: confirmAnswering("confirmed"),
      });
      const dependencies = { lookup: lookupAnswering(operationClass), config: buildConfig() };

      const decision = await authorize(request, dependencies);

      expect(cellOf(decision)).toBe(expected);
    },
  );
});

describe("authorize: default deny and self", () => {
  it.each(TIERS.filter((tier) => tier !== "full"))(
    "refuses an unclassified operation in the %s tier",
    async (tier) => {
      const request = buildRequest({ auth: authContext(tier) });

      const decision = await authorize(request, {
        lookup: lookupAnswering(undefined),
        config: buildConfig(),
      });

      expect(decision).toEqual({
        allowed: false,
        reason: "unclassified",
        message: `This operation has no class yet, so only the "full" tier may run it; this client has the "${tier}" tier.`,
      });
    },
  );

  it("allows an unclassified operation in the full tier, with no class", async () => {
    const decision = await authorize(buildRequest(), {
      lookup: lookupAnswering(undefined),
      config: buildConfig(),
    });

    expect(decision).toEqual({ allowed: true, operationClass: undefined, confirmedByHuman: false });
  });

  it.each(TIERS)(
    "refuses self over HTTP in the %s tier without suggesting a tier",
    async (tier) => {
      const request = buildRequest({ mode: "http", auth: authContext(tier) });

      const decision = await authorize(request, {
        lookup: lookupAnswering("self"),
        config: buildConfig(),
      });

      expect(decision).toMatchObject({
        allowed: false,
        reason: "self_over_http",
        operationClass: "self",
      });
      expect(decision.allowed ? "" : decision.message).toMatch(/never allowed over HTTP/);
    },
  );
});

describe("authorize: effective tier", () => {
  it("never gives a caller more than the server's tier", async () => {
    const request = buildRequest({ auth: authContext("full") });
    const config = buildConfig({ ORCA_MCP_TIER: "observe" });

    const decision = await authorize(request, { lookup: lookupAnswering("exec"), config });

    expect(decision).toEqual({
      allowed: false,
      reason: "tier",
      operationClass: "exec",
      message:
        'This operation is classed "exec" and needs the "full-confirm" tier or higher; this client has the "observe" tier.',
    });
  });

  it("keeps a caller's own lower tier under a higher server tier", async () => {
    const request = buildRequest({ auth: authContext("message") });

    const decision = await authorize(request, {
      lookup: lookupAnswering("write"),
      config: buildConfig(),
    });

    expect(decision).toMatchObject({ allowed: false, reason: "tier" });
  });
});

describe("authorize: confirmation in full-confirm", () => {
  const destructive = { lookup: lookupAnswering("destructive"), config: buildConfig() };
  const confirmTier = authContext("full-confirm");

  it("allows a destructive operation the human confirmed, and says so", async () => {
    const confirm = confirmAnswering("confirmed");

    const decision = await authorize(buildRequest({ auth: confirmTier, confirm }), destructive);

    expect(decision).toEqual({
      allowed: true,
      operationClass: "destructive",
      confirmedByHuman: true,
    });
  });

  it("shows the human only the operation and the target", async () => {
    const confirm = confirmAnswering("confirmed");
    const target = createPairedTarget({ name: "build-server", environmentName: "build" });

    await authorize(buildRequest({ auth: confirmTier, confirm, target }), destructive);

    expect(confirm.prompts).toEqual([
      {
        target: "build-server",
        operation: OPERATION,
        operationClass: "destructive",
        summary: "Run the destructive operation cli:worktree rm on target build-server",
      },
    ]);
  });

  it.each([
    ["declined", "confirmation_declined"],
    ["unavailable", "confirmation_unavailable"],
    ["pending", "confirmation_pending"],
  ] as const)("refuses when the answer is %s", async (outcome, reason) => {
    const decision = await authorize(
      buildRequest({ auth: confirmTier, confirm: confirmAnswering(outcome) }),
      destructive,
    );

    expect(decision).toMatchObject({ allowed: false, reason, operationClass: "destructive" });
  });

  it("refuses as unavailable when there is no confirm function", async () => {
    const decision = await authorize(buildRequest({ auth: confirmTier }), destructive);

    expect(decision).toMatchObject({ allowed: false, reason: "confirmation_unavailable" });
  });

  it("refuses as unavailable when the confirm function throws", async () => {
    const confirm: ConfirmFn = async () => {
      throw new Error("elicitation failed");
    };

    const decision = await authorize(buildRequest({ auth: confirmTier, confirm }), destructive);

    expect(decision).toMatchObject({ allowed: false, reason: "confirmation_unavailable" });
  });

  it("refuses as unavailable when the confirm function gives an unknown answer", async () => {
    const confirm = (async () => "yes") as unknown as ConfirmFn;

    const decision = await authorize(buildRequest({ auth: confirmTier, confirm }), destructive);

    expect(decision).toMatchObject({ allowed: false, reason: "confirmation_unavailable" });
  });

  it("never counts a forged confirm argument as a confirmation", async () => {
    const flags = { confirm: "true", yes: true } as const;
    const uncatalogued: PolicyCall = {
      ...buildRequest({ auth: confirmTier, operation: parseOperationAddress("cli:prune-all") }),
      args: { kind: "cli", positionals: [], flags },
      options: { answerRun: new AnswerTurns().open() },
    };
    const catalogued: PolicyCall = { ...uncatalogued, operation: OPERATION };

    const unconfirmed = await authorize(uncatalogued, destructive);
    const refused = await authorize(catalogued, destructive);

    expect(unconfirmed).toMatchObject({ allowed: false, reason: "confirmation_unavailable" });
    expect(refused).toMatchObject({ allowed: false, reason: "arguments_refused" });
  });

  it("still asks the human when the arguments claim confirmation", async () => {
    const confirm = confirmAnswering("declined");
    const forged: PolicyCall = {
      ...buildRequest({ auth: confirmTier, confirm }),
      args: { kind: "rpc", params: { confirm: true, confirmed: true } },
      options: { answerRun: new AnswerTurns().open() },
    };

    const decision = await authorize(forged, destructive);

    expect(confirm.prompts).toHaveLength(1);
    expect(decision).toMatchObject({ allowed: false, reason: "confirmation_declined" });
  });

  it("refuses a sandbox script without asking", async () => {
    const confirm = confirmAnswering("confirmed");

    const decision = await authorize(
      buildRequest({ auth: confirmTier, confirm, origin: "sandbox" }),
      destructive,
    );

    expect(confirm.prompts).toEqual([]);
    expect(decision).toMatchObject({ allowed: false, reason: "sandbox_destructive" });
  });

  it("never asks in the full tier", async () => {
    const confirm = confirmAnswering("declined");

    const decision = await authorize(buildRequest({ confirm }), destructive);

    expect(confirm.prompts).toEqual([]);
    expect(decision).toEqual({
      allowed: true,
      operationClass: "destructive",
      confirmedByHuman: false,
    });
  });
});

describe("authorize: operator rules", () => {
  const paired = createPairedTarget({ name: "build-server", environmentName: "build" });

  it("refuses a target missing from the allow-list without naming the allowed ones", async () => {
    const config = buildConfig({ ORCA_MCP_TARGETS: ["local", "secret-lab"] });

    const decision = await authorize(buildRequest({ target: paired }), {
      lookup: lookupAnswering("read"),
      config,
    });

    expect(decision).toMatchObject({
      allowed: false,
      reason: "target_not_allowed",
      operationClass: "read",
    });
    expect(JSON.stringify(decision)).not.toMatch(/secret-lab|build-server/);
  });

  it("allows a target on the allow-list", async () => {
    const config = buildConfig({ ORCA_MCP_TARGETS: ["build-server"] });

    const decision = await authorize(buildRequest({ target: paired }), {
      lookup: lookupAnswering("read"),
      config,
    });

    expect(decision.allowed).toBe(true);
  });

  it("allows every target when there is no allow-list", async () => {
    const decision = await authorize(buildRequest({ target: paired }), {
      lookup: lookupAnswering("read"),
      config: buildConfig(),
    });

    expect(decision.allowed).toBe(true);
  });

  it("refuses an operation matching a deny pattern without revealing the pattern", async () => {
    const config = buildConfig({ ORCA_MCP_DENY: ["cli:worktree *"] });

    const decision = await authorize(buildRequest(), { lookup: lookupAnswering("read"), config });

    expect(decision).toMatchObject({ allowed: false, reason: "denied_by_pattern" });
    expect(JSON.stringify(decision)).not.toMatch(/worktree \*/);
  });

  it("refuses when the positional arguments turn the operation into a denied one", async () => {
    const config = buildConfig({ ORCA_MCP_DENY: ["cli:computer *"] });
    const call = {
      ...buildRequest({ operation: parseOperationAddress("cli:computer") }),
      args: { kind: "cli", positionals: ["click", "Submit button"], flags: {} },
    } as const;

    const decision = await authorize(call, { lookup: lookupAnswering(undefined), config });

    expect(decision).toMatchObject({ allowed: false, reason: "denied_by_pattern" });
  });

  it.each([
    ["cli:worktree rm", "cli:worktree remove"],
    ["cli:worktree remove", "cli:worktree rm"],
    ["cli:worktree delete", "cli:worktree remove"],
  ])("lets a deny pattern on %s stop the same command spelled %s", async (pattern, spelling) => {
    const config = buildConfig({ ORCA_MCP_DENY: [pattern] });
    const request = buildRequest({ operation: parseOperationAddress(spelling) });

    const decision = await authorize(request, { lookup: lookupAnswering("destructive"), config });

    expect(decision).toMatchObject({ allowed: false, reason: "denied_by_pattern" });
  });

  it("lets a deny pattern on a command stop an alias reached through positionals", async () => {
    const config = buildConfig({ ORCA_MCP_DENY: ["cli:worktree rm"] });
    const call = {
      ...buildRequest({ operation: parseOperationAddress("cli:worktree") }),
      args: { kind: "cli", positionals: ["delete"], flags: {} },
    } as const;

    const decision = await authorize(call, { lookup: lookupAnswering(undefined), config });

    expect(decision).toMatchObject({ allowed: false, reason: "denied_by_pattern" });
  });

  it("matches deny patterns on the name alone when the arguments are unknown", async () => {
    const config = buildConfig({ ORCA_MCP_DENY: ["cli:computer *"] });
    const request = buildRequest({ operation: parseOperationAddress("cli:computer") });

    const decision = await authorize(request, { lookup: lookupAnswering(undefined), config });

    expect(decision.allowed).toBe(true);
  });

  it("checks the allow-list before the deny patterns", async () => {
    const config = buildConfig({ ORCA_MCP_TARGETS: ["local"], ORCA_MCP_DENY: ["cli:*"] });

    const decision = await authorize(buildRequest({ target: paired }), {
      lookup: lookupAnswering("read"),
      config,
    });

    expect(decision).toMatchObject({ reason: "target_not_allowed" });
  });

  it("checks the deny patterns before the tier", async () => {
    const config = buildConfig({ ORCA_MCP_DENY: ["cli:*"] });
    const request = buildRequest({ auth: authContext("observe") });

    const decision = await authorize(request, { lookup: lookupAnswering("exec"), config });

    expect(decision).toMatchObject({ reason: "denied_by_pattern" });
  });

  it("checks the deny patterns before asking for confirmation", async () => {
    const config = buildConfig({ ORCA_MCP_DENY: ["cli:worktree rm"] });
    const confirm = confirmAnswering("confirmed");
    const request = buildRequest({ auth: authContext("full-confirm"), confirm });

    const decision = await authorize(request, { lookup: lookupAnswering("destructive"), config });

    expect(confirm.prompts).toEqual([]);
    expect(decision).toMatchObject({ reason: "denied_by_pattern" });
  });

  it("refuses an unclassified operation on a target not on the list as target_not_allowed", async () => {
    const config = buildConfig({ ORCA_MCP_TARGETS: ["local"] });

    const decision = await authorize(buildRequest({ target: paired }), {
      lookup: lookupAnswering(undefined),
      config,
    });

    expect(decision).toEqual({
      allowed: false,
      reason: "target_not_allowed",
      message:
        "The operator has not allowed this target on this server. Use one of the targets this server lists.",
    });
  });
});

const SEND = parseOperationAddress("cli:orchestration send");
const AGENT_SEND = parseOperationAddress("cli:agent send");
const HANDLE = "term_00000000-0000-4000-8000-000000000001";
const SESSION = "orca_session_id:00000000-0000-4000-8000-000000000002";
const PLAIN_MAIL: CliFlags = { to: HANDLE, subject: "Status", body: "hello" };
const INTERRUPTING_MAIL: CliFlags = { to: HANDLE, subject: "Status", body: "hi", interrupt: true };
/** The server's lookup over the checked-in table, with its argument rules. */
const CHECKED_IN = { lookup: getClassificationLookup(), config: buildConfig() };

/** A tool's request at a tier, with CLI arguments for an operation. */
function callAt(
  tier: Tier,
  operation = SEND,
  args: { flags?: CliFlags; positionals?: readonly string[] } = {},
): PolicyCall {
  const cliArgs = {
    kind: "cli" as const,
    positionals: args.positionals ?? [],
    flags: args.flags ?? {},
  };
  const options = { answerRun: new AnswerTurns().open() };
  return { ...buildRequest({ auth: authContext(tier), operation }), args: cliArgs, options };
}

const NOT_PLAIN: ReadonlyArray<readonly [string, CliFlags]> = [
  ["--interrupt", { interrupt: true }],
  ["--type worker_done", { type: "worker_done", outcome: "succeeded" }],
  ["--file", { item: "1", file: ["notes.md"] }],
  ["--payload", { payload: "{}" }],
];

describe("authorize: the class of a call comes from its operation and its arguments", () => {
  it("allows a plain send in the message tier, as a message", async () => {
    const decision = await authorize(callAt("message", SEND, { flags: PLAIN_MAIL }), CHECKED_IN);

    expect(decision).toEqual({ allowed: true, operationClass: "message", confirmedByHuman: false });
  });

  it.each(NOT_PLAIN)("refuses a send with %s in the message tier, as write", async (_l, extra) => {
    const flags = { ...PLAIN_MAIL, ...extra };

    const decision = await authorize(callAt("message", SEND, { flags }), CHECKED_IN);

    expect(decision).toMatchObject({ allowed: false, reason: "tier", operationClass: "write" });
  });

  it.each(NOT_PLAIN)("allows a send with %s in a tier that allows write", async (_l, extra) => {
    const flags = { ...PLAIN_MAIL, ...extra };

    const decision = await authorize(callAt("full-confirm", SEND, { flags }), CHECKED_IN);

    expect(decision).toEqual({ allowed: true, operationClass: "write", confirmedByHuman: false });
  });

  it.each([["dispatch:ctx_1"], ["bot:helper"], ["run:run_1"], ["@all"], [`${HANDLE}\n`]])(
    "refuses a send to %j in the message tier and allows it where write is",
    async (to) => {
      const flags: CliFlags = { subject: "Status", body: "hello", to };

      const message = await authorize(callAt("message", SEND, { flags }), CHECKED_IN);
      const full = await authorize(callAt("full-confirm", SEND, { flags }), CHECKED_IN);

      expect(message).toMatchObject({ allowed: false, reason: "tier", operationClass: "write" });
      expect(full).toMatchObject({ allowed: true, operationClass: "write" });
    },
  );

  it("draws the line at the recipient: a Dispatch is write, a terminal handle a message", async () => {
    const toDispatch: CliFlags = { subject: "Status", body: "hello", to: "dispatch:ctx_1" };

    const refused = await authorize(callAt("message", SEND, { flags: toDispatch }), CHECKED_IN);
    const allowed = await authorize(callAt("message", SEND, { flags: PLAIN_MAIL }), CHECKED_IN);

    expect(refused).toMatchObject({ allowed: false, reason: "tier", operationClass: "write" });
    expect(allowed).toMatchObject({ allowed: true, operationClass: "message" });
  });

  it("decides a request without arguments by the stricter class", async () => {
    const request = buildRequest({ auth: authContext("message"), operation: SEND });

    const decision = await authorize(request, CHECKED_IN);

    expect(decision).toMatchObject({ allowed: false, reason: "tier", operationClass: "write" });
  });

  it("reads the flags agent send's positionals fill", async () => {
    const plain = callAt("message", AGENT_SEND, { positionals: [SESSION, "Run the tests"] });
    const now = callAt("message", AGENT_SEND, {
      positionals: [SESSION, "Now"],
      flags: { now: true },
    });
    const unmapped = callAt("message", AGENT_SEND, { positionals: [SESSION, "a", "b"] });

    expect(await authorize(plain, CHECKED_IN)).toMatchObject({ allowed: true });
    expect(await authorize(now, CHECKED_IN)).toMatchObject({ reason: "tier" });
    expect(await authorize(unmapped, CHECKED_IN)).toMatchObject({ reason: "arguments_refused" });
  });

  it("decides RPC arguments by the stricter class", async () => {
    const request = { ...callAt("message"), args: { kind: "rpc", params: {} } } as const;

    expect(await authorize(request, CHECKED_IN)).toMatchObject({ operationClass: "write" });
  });

  it("names, for every rule, a class no tier allows where it refuses the row's class", () => {
    const ruled = CLASSIFICATION_TABLE.filter((row) => row.argumentRule !== undefined);

    const lenient = ruled.filter((row) =>
      (["stdio", "http"] as const).some((mode) =>
        TIERS.some((tier) => {
          const columns = TIER_MATRIX[mode][tier];
          const otherwise = row.argumentRule?.otherwise ?? row.operationClass;
          return columns[otherwise] === "allow" && columns[row.operationClass] !== "allow";
        }),
      ),
    );

    expect(ruled.length).toBeGreaterThan(0);
    expect(lenient.map((row) => row.operation)).toEqual([]);
  });

  it("records the class it applied in the audit log", async () => {
    const events: AuditEvent[] = [];
    const gate = new AuditedPolicyGate({
      turns: new AnswerTurns(),
      ...CHECKED_IN,
      router: new FakeBackend(() => ({ ok: true })),
      audit: { record: async (event) => void events.push(event) },
    });

    await gate.execute(callAt("full-confirm", SEND, { flags: INTERRUPTING_MAIL }));

    const decision = events.find((event) => event.kind === "decision");
    const outcome = events.find((event) => event.kind === "outcome");
    expect(decision).toMatchObject({ decision: { allowed: true, operationClass: "write" } });
    expect(outcome).toMatchObject({ operationClass: "write", outcome: "succeeded" });
  });
});
