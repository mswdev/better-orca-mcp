import {
  type AgentInventory,
  readAgentInventory,
} from "../../policy/access/agents/agent-inventory.js";
import type { GatedOutcome } from "../../policy/access/gated-call.js";
import { fanOutGatedTask } from "../../policy/access/gated-fan-out.js";
import { AGENT_LIST_OPERATION } from "../../policy/access/operations/agent-list.js";
import { resolveTargets } from "../../policy/access/target-resolution.js";
import type { ToolCall } from "../_shared/define-tool.js";

/**
 * Reads the agent inventory of one target, or of every target, for `orca_agent_list` and
 * `orca_fleet_status`: two gated calls per target (`agent list` and `worktree ps`), never one
 * per agent.
 *
 * Targets are read `ORCA_MCP_CLI_CONCURRENCY` at a time. Each target gets
 * `ORCA_MCP_TARGET_TIMEOUT_MS` from when its own calls start, so a slow or unreachable target
 * never makes a healthy one time out, and the whole read ends within `fanOutBoundMs` (ceil(targets / concurrency) × target timeout).
 *
 * @param call - The tool call; only its caller and dependencies are read.
 * @param target - One target name, or `undefined` for every target this client may use.
 * @returns One outcome per target, in the registry's order; a refused or failed target is an
 *   outcome too, never an error.
 * @throws UnknownTargetError when the name is not a target this client may use.
 */
export async function readInventories(
  call: ToolCall<unknown>,
  target: string | undefined,
): Promise<GatedOutcome<AgentInventory>[]> {
  const { dependencies } = call;
  const targets = await resolveTargets(dependencies.targets, target);
  const timeoutMs = dependencies.env.ORCA_MCP_TARGET_TIMEOUT_MS;
  return fanOutGatedTask(
    call.caller,
    { targets, timeoutMs, concurrency: dependencies.env.ORCA_MCP_CLI_CONCURRENCY },
    (caller, each) => readAgentInventory(caller, { target: each, timeoutMs }),
    AGENT_LIST_OPERATION.address,
  );
}
