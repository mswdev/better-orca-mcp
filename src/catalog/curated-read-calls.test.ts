import { readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";
import { AnswerTurns } from "../backend/_shared/answer-turns.js";
import type { BackendRouter } from "../backend/backend.js";
import { createLocalTarget } from "../fleet/target.js";
import { buildCliArgs, type CuratedOperation } from "../policy/access/curated-operation.js";
import { AGENT_MODELS_OPERATION } from "../policy/access/operations/launch/launch-checks.js";
import { createPolicyConfig } from "../policy/engine/policy-config.js";
import { AuditedPolicyGate } from "../policy/engine/policy-gate.js";
import type { PolicyDecision } from "../policy/gate.js";
import { TIERS, type Tier, type TransportMode } from "../policy/tier.js";
import { getClassificationLookup } from "./classification-lookup.js";

/** Where every curated operation the tools call is defined. */
const OPERATIONS_FOLDER = fileURLToPath(new URL("../policy/access/operations/", import.meta.url));

/**
 * The curated operations that are reads today. A tool at `observe` calls each of them, so none
 * may leave this list without a tool losing a call it can make now.
 */
const EXPECTED_READ_OPERATIONS: readonly string[] = [
  "agent installed",
  "agent list",
  "agent read",
  "agent wait",
  "repo list",
  "search",
  "status",
  "terminal read",
  "worktree ps",
];

/** A value each valued flag of a curated read operation accepts, by flag name. */
const SAMPLE_VALUES: Readonly<Record<string, string>> = {
  agent: "claude",
  cursor: "ss1.c2Vzc2lvbg",
  id: "session-0001",
  limit: "10",
  query: "build failure",
  "request-id": "123e4567-e89b-12d3-a456-426614174000",
  terminal: "term_0001",
  timeout: "30",
  worktree: "id:repo-1::/path/to/data",
};

/**
 * Flags a tool passes on every call of an operation, with the value that keeps it a read: the
 * session search tool always passes its scope, `conversation` unless asked for `all`, which is a
 * write (tested beside the tool).
 */
const ALWAYS_PASSED: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  search: { scope: "conversation" },
};

/** Both ways a client reaches the server. */
const TRANSPORT_MODES: readonly TransportMode[] = ["stdio", "http"];

/** A router the gate never needs: `authorize` calls no backend. */
const UNUSED_ROUTER: BackendRouter = {
  route: async () => {
    throw new Error("authorize must not route a call");
  },
};

/**
 * The real gate over the checked-in table, configured at one tier, since the configured tier caps
 * every caller's. Audit records are dropped.
 */
function gateAt(tier: Tier): AuditedPolicyGate {
  return new AuditedPolicyGate({
    turns: new AnswerTurns(),
    lookup: getClassificationLookup(),
    config: createPolicyConfig({
      ORCA_MCP_TIER: tier,
      ORCA_MCP_TARGETS: undefined,
      ORCA_MCP_DENY: [],
    }),
    router: UNUSED_ROUTER,
    audit: { record: async () => undefined },
  });
}

/** Whether a module export is a curated operation. */
function isCuratedOperation(value: unknown): value is CuratedOperation<unknown> {
  return (
    typeof value === "object" &&
    value !== null &&
    "address" in value &&
    "positionals" in value &&
    "flags" in value &&
    "answer" in value
  );
}

/** Every curated operation exported from the operations folder and its subfolders. */
async function loadCuratedOperations(): Promise<CuratedOperation<unknown>[]> {
  const files = readdirSync(OPERATIONS_FOLDER, { recursive: true, encoding: "utf8" }).filter(
    (file) => file.endsWith(".ts") && !file.endsWith(".test.ts"),
  );
  const modules = await Promise.all(
    files.map(
      async (file): Promise<Record<string, unknown>> =>
        import(pathToFileURL(join(OPERATIONS_FOLDER, file)).href),
    ),
  );
  return modules.flatMap((exports) => Object.values(exports).filter(isCuratedOperation));
}

/** The value a test passes for one allowed flag: `true` for a switch, a sample otherwise. */
function sampleValueOf(operation: CuratedOperation<unknown>, flag: string): string | true {
  return operation.flags[flag]?.kind === "switch" ? true : (SAMPLE_VALUES[flag] ?? "");
}

/**
 * Every subset of an operation's allowed flags, each with a value its rule accepts, always with the
 * flags its tool passes on every call.
 */
function flagCombinationsOf(
  operation: CuratedOperation<unknown>,
): Readonly<Record<string, string | true>>[] {
  const always = ALWAYS_PASSED[operation.address.name] ?? {};
  const optional = Object.keys(operation.flags).filter((flag) => !Object.hasOwn(always, flag));
  return optional.reduce<Readonly<Record<string, string | true>>[]>(
    (combinations, flag) =>
      combinations.flatMap((flags) => [
        flags,
        { ...flags, [flag]: sampleValueOf(operation, flag) },
      ]),
    [always],
  );
}

/** Who calls and how: the caller's tier and the transport it came in on. */
interface CallerContext {
  readonly tier: Tier;
  readonly mode: TransportMode;
}

/** The gate's decision on one call, with the arguments a tool would send. */
async function decideAt(
  operation: CuratedOperation<unknown>,
  flags: Readonly<Record<string, string | true>>,
  { tier, mode }: CallerContext,
): Promise<PolicyDecision> {
  return gateAt(tier).authorize({
    auth: { scheme: "stdio", clientId: "stdio", tier },
    mode,
    tool: "orca_test",
    origin: "tool",
    target: createLocalTarget(),
    operation: operation.address,
    args: buildCliArgs(operation, { flags }),
  });
}

/** Describes each call of one operation the gate does not allow as a read at `observe`. */
async function findRefusedCalls(operation: CuratedOperation<unknown>): Promise<string[]> {
  const calls = flagCombinationsOf(operation).flatMap((flags) =>
    TRANSPORT_MODES.map((mode) => ({ flags, mode })),
  );
  const decisions = await Promise.all(
    calls.map(({ flags, mode }) => decideAt(operation, flags, { tier: "observe", mode })),
  );
  return calls
    .filter((_, index) => !isAllowedRead(decisions[index]))
    .map(
      ({ flags, mode }) => `${operation.address.name} ${Object.keys(flags).join(",")} (${mode})`,
    );
}

/** Whether a decision allows the call and classes it as a read. */
function isAllowedRead(decision: PolicyDecision | undefined): boolean {
  return decision?.allowed === true && decision.operationClass === "read";
}

describe("curated read operations at observe", () => {
  let readOperations: CuratedOperation<unknown>[] = [];

  beforeAll(async () => {
    const lookup = getClassificationLookup();
    const operations = await loadCuratedOperations();
    readOperations = operations.filter((operation) => lookup.lookup(operation.address) === "read");
  });

  it("are the operations the tools read with today", () => {
    const names = new Set(readOperations.map((operation) => operation.address.name));

    expect([...names].sort()).toEqual(EXPECTED_READ_OPERATIONS);
  });

  it("stay reads, allowed at observe, with every combination of the flags a tool may pass", async () => {
    const refused = await Promise.all(readOperations.map(findRefusedCalls));

    expect(refused.flat()).toEqual([]);
  });

  it("are tried with a sample value each flag's rule accepts", () => {
    const rejected = readOperations.flatMap((operation) =>
      flagCombinationsOf(operation)
        .filter((flags) => !canBuildArgs(operation, flags))
        .map((flags) => `${operation.address.name} ${Object.keys(flags).join(",")}`),
    );

    expect(rejected).toEqual([]);
  });
});

/** Whether the operation's own rules accept these flags. */
function canBuildArgs(
  operation: CuratedOperation<unknown>,
  flags: Readonly<Record<string, string | true>>,
): boolean {
  try {
    buildCliArgs(operation, { flags });
    return true;
  } catch {
    return false;
  }
}

/** The tiers that may run commands on a target, so `exec` operations among them. */
const EXEC_TIERS: readonly Tier[] = ["full-confirm", "full"];

/** Describes one call and the gate's decision on it, for a readable failure. */
async function describeDecision(
  flags: Readonly<Record<string, string | true>>,
  caller: CallerContext,
): Promise<string> {
  const decision = await decideAt(AGENT_MODELS_OPERATION, flags, caller);
  const outcome = decision.allowed
    ? `allowed as ${decision.operationClass}`
    : `refused (${decision.reason})`;
  return `${caller.tier} ${caller.mode} ${Object.keys(flags).join(",")}: ${outcome}`;
}

/** The decision each tier should get: `exec` where commands may run, a tier refusal below. */
function expectedOutcome(tier: Tier): string {
  return EXEC_TIERS.includes(tier) ? "allowed as exec" : "refused (tier)";
}

describe("the launch check's agent models call", () => {
  it("needs exec: allowed at full-confirm and full, refused for its tier below, with every flag combination", async () => {
    const callers = TIERS.flatMap((tier) => TRANSPORT_MODES.map((mode) => ({ tier, mode })));
    const calls = callers.flatMap((caller) =>
      flagCombinationsOf(AGENT_MODELS_OPERATION).map((flags) => ({ flags, caller })),
    );

    const described = await Promise.all(
      calls.map(({ flags, caller }) => describeDecision(flags, caller)),
    );

    const expected = calls.map(
      ({ flags, caller }) =>
        `${caller.tier} ${caller.mode} ${Object.keys(flags).join(",")}: ${expectedOutcome(caller.tier)}`,
    );
    expect(described).toEqual(expected);
  });
});
