import { describe, expect, it } from "vitest";
import { getCliCatalog } from "../../catalog/cli-catalog.js";
import { type OperationClass, parseOperationAddress } from "../../catalog/operation.js";
import { parseTargetName } from "../../fleet/target.js";
import { TIERS, type Tier, type TransportMode } from "../tier.js";
import { decidePageRead, listDenyPaths, type PageReadRequest } from "./authorize.js";
import { createPolicyConfig } from "./policy-config.js";

/**
 * Whether a client may read the next page of a kept answer, decided again at the read: written
 * out by hand, as for a call, except that a destructive answer confirmed when it ran is read
 * without asking again.
 *
 *   A  allowed          T  refused: tier
 *   S  refused: self_over_http          U  refused: unclassified
 */
type Cell = "A" | "T" | "S" | "U";
type Column = OperationClass | "unclassified";
type Grid = Readonly<Record<Tier, Readonly<Record<Column, Cell>>>>;

// biome-ignore format: aligned so the expectations read as a table
const PAGE_READS: Readonly<Record<TransportMode, Grid>> = {
  stdio: {
    observe:        { read: "A", message: "T", write: "T", exec: "T", destructive: "T", admin: "T", self: "T", unclassified: "U" },
    message:        { read: "A", message: "A", write: "T", exec: "T", destructive: "T", admin: "T", self: "T", unclassified: "U" },
    "full-confirm": { read: "A", message: "A", write: "A", exec: "A", destructive: "A", admin: "A", self: "T", unclassified: "U" },
    full:           { read: "A", message: "A", write: "A", exec: "A", destructive: "A", admin: "A", self: "A", unclassified: "A" },
  },
  http: {
    observe:        { read: "A", message: "T", write: "T", exec: "T", destructive: "T", admin: "T", self: "S", unclassified: "U" },
    message:        { read: "A", message: "A", write: "T", exec: "T", destructive: "T", admin: "T", self: "S", unclassified: "U" },
    "full-confirm": { read: "A", message: "A", write: "A", exec: "A", destructive: "A", admin: "A", self: "S", unclassified: "U" },
    full:           { read: "A", message: "A", write: "A", exec: "A", destructive: "A", admin: "A", self: "S", unclassified: "A" },
  },
};

const REASONS = { T: "tier", S: "self_over_http", U: "unclassified" } as const;
const OPERATION = parseOperationAddress("cli:worktree rm");

/** Every policy setting unset, at a server tier. */
function config(overrides: { tier?: Tier; targets?: string[]; deny?: string[] } = {}) {
  return createPolicyConfig({
    ORCA_MCP_TIER: overrides.tier ?? "full",
    ORCA_MCP_TARGETS: overrides.targets,
    ORCA_MCP_DENY: overrides.deny,
  });
}

/** A read, by a client of a tier, of a call's answer of a class. */
function readOf(tier: Tier, mode: TransportMode, column: Column): PageReadRequest {
  return {
    auth: { scheme: "oauth", clientId: "client-1", grantId: "grant-1", tier },
    mode,
    target: parseTargetName("harness"),
    operationClass: column === "unclassified" ? undefined : column,
    commandPaths: listDenyPaths({ operation: OPERATION }, getCliCatalog()),
  };
}

const CELLS = (["stdio", "http"] as const).flatMap((mode) =>
  TIERS.flatMap((tier) =>
    Object.entries(PAGE_READS[mode][tier]).map(([column, cell]) => ({ mode, tier, column, cell })),
  ),
);

describe("decidePageRead", () => {
  it.each(CELLS)("$mode, $tier, $column: $cell", ({ mode, tier, column, cell }) => {
    const request = readOf(tier, mode, column as Column);

    const decision = decidePageRead(request, config());

    if (cell === "A") {
      expect(decision).toEqual({
        allowed: true,
        operationClass: request.operationClass,
        confirmedByHuman: false,
      });
      return;
    }
    expect(decision).toMatchObject({ allowed: false, reason: REASONS[cell] });
  });

  it("decides on the lower of the client's tier and the server's", () => {
    const request = readOf("full", "stdio", "write");

    expect(decidePageRead(request, config({ tier: "observe" }))).toMatchObject({
      allowed: false,
      reason: "tier",
    });
  });

  it("refuses a target the allow-list no longer holds, before the tier", () => {
    const request = readOf("observe", "stdio", "destructive");

    expect(decidePageRead(request, config({ targets: ["elsewhere"] }))).toMatchObject({
      allowed: false,
      reason: "target_not_allowed",
    });
  });

  it("refuses a call a deny pattern now names, in any spelling of its command", () => {
    const request = readOf("full", "stdio", "destructive");

    const decisions = ["cli:worktree rm", "cli:worktree remove"].map((pattern) =>
      decidePageRead(request, config({ deny: [pattern] })),
    );

    expect(decisions).toEqual([
      expect.objectContaining({ allowed: false, reason: "denied_by_pattern" }),
      expect.objectContaining({ allowed: false, reason: "denied_by_pattern" }),
    ]);
  });
});

describe("listDenyPaths", () => {
  it("lists every spelling of the command, the name as given and its canonical form", () => {
    const paths = listDenyPaths(
      { operation: parseOperationAddress("cli:worktree remove") },
      getCliCatalog(),
    ).map((path) => path.name);

    expect(paths).toEqual(expect.arrayContaining(["worktree rm", "worktree remove"]));
  });

  it("lists a method as itself", () => {
    const operation = parseOperationAddress("rpc:worktree.list");

    expect(listDenyPaths({ operation }, getCliCatalog())).toEqual([operation]);
  });
});
