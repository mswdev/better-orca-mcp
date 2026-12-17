import { fanOutTargetsFor } from "../../config/cli-processes.js";
import {
  type AgentInventory,
  readAgentInventory,
} from "../../policy/access/agents/agent-inventory.js";
import type { GatedOutcome } from "../../policy/access/gated-call.js";
import { fanOutGatedTask } from "../../policy/access/gated-fan-out.js";
import { AGENT_LIST_OPERATION } from "../../policy/access/operations/agent-list.js";
import { resolveTargets } from "../../policy/access/target-resolution.js";
import type { ToolCall } from "../_shared/define-tool.js";
import { type AnswerShaper, shapingEachTarget } from "../_shared/target-shaping.js";

/** The CLI calls one target's inventory makes at once (`agent list` and `worktree ps`). */
const INVENTORY_CALLS_PER_TARGET = 2;

/**
 * Reads the agent inventory of one target, or of every target, for `orca_agent_list` and
 * `orca_fleet_status`: two gated calls per target (`agent list` and `worktree ps`), never one
 * per agent.
 *
 * Targets are read `ORCA_MCP_CLI_CONCURRENCY` at a time, and never more than the server's Orca
 * CLI processes can start for their two calls each (`fanOutTargetsFor`), so the read alone never
 * leaves a target unasked. Each target gets `ORCA_MCP_TARGET_TIMEOUT_MS` from when its own calls
 * start, so a slow or unreachable target never makes a healthy one time out, and the whole read
 * ends within `fanOutBoundMs` (ceil(targets / concurrency) × (target timeout + `FAN_OUT_STOP_MS`)).
 *
 * Each target's inventory is shaped into what the tool shows in that target's own task, as soon
 * as its two calls return (`shapingEachTarget`), not after the slowest target.
 *
 * @param call - The tool call; only its caller and dependencies are read.
 * @param target - One target name, or `undefined` for every target this client may use.
 * @param shape - What the tool shows of one target's inventory.
 * @returns One outcome per target, in the registry's order, each answer shaped; a refused or failed
 *   target is an outcome too, never an error.
 * @throws UnknownTargetError when the name is not a target this client may use.
 */
export async function readInventories<Shaped>(
  call: ToolCall<unknown>,
  target: string | undefined,
  shape: AnswerShaper<AgentInventory, Shaped>,
): Promise<GatedOutcome<Shaped>[]> {
  const { dependencies } = call;
  const targets = await resolveTargets(dependencies.targets, target);
  const { env } = dependencies;
  const timeoutMs = env.ORCA_MCP_TARGET_TIMEOUT_MS;
  const concurrency = Math.min(
    env.ORCA_MCP_CLI_CONCURRENCY,
    fanOutTargetsFor(env.ORCA_MCP_CLI_PROCESSES, INVENTORY_CALLS_PER_TARGET),
  );
  return fanOutGatedTask(
    call.caller,
    { targets, timeoutMs, concurrency },
    shapingEachTarget(
      (caller, each) => readAgentInventory(caller, { target: each, timeoutMs }),
      shape,
    ),
    AGENT_LIST_OPERATION.address,
  );
}
