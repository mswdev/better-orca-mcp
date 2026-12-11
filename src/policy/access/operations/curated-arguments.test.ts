import { describe, expect, it } from "vitest";
import type { CliArgs, CliFlags } from "../../../backend/request.js";
import { getClassificationLookup } from "../../../catalog/classification-lookup.js";
import { CURATED_OPERATIONS } from "../../../catalog/curated-operations.js";
import { formatOperationAddress } from "../../../catalog/operation.js";
import { createLocalTarget, type Target } from "../../../fleet/target.js";
import { pairedTarget } from "../../../test-support/gate/gate-fakes.js";
import { authorize } from "../../engine/authorize.js";
import { createPolicyConfig } from "../../engine/policy-config.js";
import type { TransportMode } from "../../tier.js";
import type { CuratedOperation } from "../curated-operation.js";
import { AGENT_LIST_OPERATION } from "./agent-list.js";
import { AGENT_READ_OPERATION } from "./agent-read.js";
import { AGENT_LAUNCH_OPERATION, WORKTREE_CREATE_OPERATION } from "./launch/agent-launch.js";
import {
  AGENT_INSTALLED_OPERATION,
  AGENT_MODELS_OPERATION,
  REPO_LIST_OPERATION,
} from "./launch/launch-checks.js";
import { AGENT_SEND_OPERATION } from "./messaging/agent-send.js";
import { AGENT_WAIT_OPERATION } from "./messaging/agent-wait.js";
import { ORCHESTRATION_SEND_OPERATION } from "./messaging/orchestration-send.js";
import { TERMINAL_SEND_OPERATION } from "./messaging/terminal-send.js";
import { SESSION_SEARCH_OPERATION } from "./session-search.js";
import { STATUS_OPERATION } from "./target-health.js";
import { TERMINAL_SCREEN_OPERATION } from "./terminal-screen.js";
import { WORKTREE_AGENTS_OPERATION, WORKTREE_PS_OPERATION } from "./worktree-ps.js";

/**
 * Every curated operation's calls pass the gate's argument check: each flag a tool may send is a
 * flag of the command at the pinned catalog, of the kind the catalog says, and none opens a path
 * on this server's machine. A tool that builds a call the catalog refuses would be refused by the
 * gate, so this test fails first.
 */

const OPERATIONS: readonly CuratedOperation<unknown>[] = [
  STATUS_OPERATION,
  AGENT_LIST_OPERATION,
  AGENT_READ_OPERATION,
  TERMINAL_SCREEN_OPERATION,
  WORKTREE_CREATE_OPERATION,
  AGENT_LAUNCH_OPERATION,
  SESSION_SEARCH_OPERATION,
  AGENT_WAIT_OPERATION,
  TERMINAL_SEND_OPERATION,
  WORKTREE_PS_OPERATION,
  WORKTREE_AGENTS_OPERATION,
  AGENT_SEND_OPERATION,
  REPO_LIST_OPERATION,
  AGENT_INSTALLED_OPERATION,
  AGENT_MODELS_OPERATION,
  ORCHESTRATION_SEND_OPERATION,
];

const DEPENDENCIES = {
  lookup: getClassificationLookup(),
  config: createPolicyConfig({
    ORCA_MCP_TIER: "full",
    ORCA_MCP_TARGETS: undefined,
    ORCA_MCP_DENY: undefined,
  }),
};

/** A value for every valued flag: the gate checks flag names and kinds, not the curated patterns. */
const SAMPLE_VALUE = "x";

/** The arguments with every flag the operation allows, and every positional it takes. */
function everyFlagArgs(operation: CuratedOperation<unknown>): CliArgs {
  const flags = Object.fromEntries(
    Object.entries(operation.flags).map(([name, rule]): [string, true | string] => [
      name,
      rule.kind === "switch" ? true : SAMPLE_VALUE,
    ]),
  ) as CliFlags;
  const positionals = operation.positionals.map(() => SAMPLE_VALUE);
  return { kind: "cli", positionals, flags };
}

describe("curated operations at the gate", () => {
  it("checks only operations the curated tools call", () => {
    const curated = CURATED_OPERATIONS.map(formatOperationAddress);

    const unknown = OPERATIONS.map((operation) => formatOperationAddress(operation.address)).filter(
      (name) => !curated.includes(name),
    );

    expect(unknown).toEqual([]);
  });

  it.each(
    OPERATIONS.flatMap((operation) =>
      (
        [
          ["stdio", createLocalTarget()],
          ["stdio", pairedTarget("paired")],
          ["http", pairedTarget("paired")],
        ] as const
      ).map(
        ([mode, target]) =>
          [formatOperationAddress(operation.address), mode, target, operation] as const,
      ),
    ),
  )(
    "passes %s with every flag it allows, over %s to %o",
    async (_name, mode, target, operation) => {
      const args = everyFlagArgs(operation);
      const request = {
        auth: { scheme: "stdio", clientId: "stdio", tier: "full" },
        mode: mode as TransportMode,
        tool: "orca_test",
        origin: "tool",
        target: target as Target,
        operation: operation.address,
        args,
      } as const;

      const decision = await authorize(request, DEPENDENCIES);

      expect(decision).toMatchObject({ allowed: true });
    },
  );
});
