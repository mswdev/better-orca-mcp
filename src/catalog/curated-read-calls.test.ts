import { readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";
import type { BackendRouter } from "../backend/backend.js";
import { createLocalTarget } from "../fleet/target.js";
import { buildCliArgs, type CuratedOperation } from "../policy/access/curated-operation.js";
import { createPolicyConfig } from "../policy/engine/policy-config.js";
import { AuditedPolicyGate } from "../policy/engine/policy-gate.js";
import type { PolicyDecision } from "../policy/gate.js";
import type { TransportMode } from "../policy/tier.js";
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
  "agent models",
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

/** Both ways a client reaches the server. */
const TRANSPORT_MODES: readonly TransportMode[] = ["stdio", "http"];

/** A router the gate never needs: `authorize` calls no backend. */
const UNUSED_ROUTER: BackendRouter = {
  route: async () => {
    throw new Error("authorize must not route a call");
  },
};

/** The real gate over the checked-in table, at the lowest tier. Audit records are dropped. */
const gate = new AuditedPolicyGate({
  lookup: getClassificationLookup(),
  config: createPolicyConfig({
    ORCA_MCP_TIER: "observe",
    ORCA_MCP_TARGETS: undefined,
    ORCA_MCP_DENY: [],
  }),
  router: UNUSED_ROUTER,
  audit: { record: async () => undefined },
});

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

/** Every subset of an operation's allowed flags, each with a value its rule accepts. */
function flagCombinationsOf(
  operation: CuratedOperation<unknown>,
): Readonly<Record<string, string | true>>[] {
  return Object.keys(operation.flags).reduce<Readonly<Record<string, string | true>>[]>(
    (combinations, flag) =>
      combinations.flatMap((flags) => [
        flags,
        { ...flags, [flag]: sampleValueOf(operation, flag) },
      ]),
    [{}],
  );
}

/** The gate's decision on one call at `observe`, with the arguments a tool would send. */
async function decideAtObserve(
  operation: CuratedOperation<unknown>,
  flags: Readonly<Record<string, string | true>>,
  mode: TransportMode,
): Promise<PolicyDecision> {
  return gate.authorize({
    auth: { scheme: "stdio", clientId: "stdio", tier: "observe" },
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
    calls.map(({ flags, mode }) => decideAtObserve(operation, flags, mode)),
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
