import { type OperationAddress, parseOperationAddress } from "./operation.js";

/**
 * Every Orca operation the curated tools call, and no other. Each one must be classified in the
 * checked-in table; a test fails while any is not. Add an operation here before a tool calls it,
 * and remove it when no tool calls it any more.
 *
 * - `orca_targets`, `orca_fleet_status`: `status`, `agent list`, `worktree ps`.
 * - `orca_agent_list`: `agent list`, `worktree ps`.
 * - `orca_agent_read`: `agent read`, with `terminal read` for the screen; for a chat waiting for a
 *   person, `agentSession.history` and `agentSession.item` for its pending prompts.
 * - `orca_agent_send`: `agent send` for chats; `orchestration send` for terminal agents.
 * - `orca_agent_wait`: `agent wait` for chats; `agent list` for terminal agents.
 * - `orca_agent_respond`: `terminal send` for terminal agents; for chats, `agentSession.history`
 *   and `agentSession.item` to read the prompt again, then `agentSession.respondToApproval` or
 *   `agentSession.respondToQuestion`.
 * - `orca_worktree_list`: `worktree ps`.
 * - `orca_work_start`: `repo list`, `agent installed`, `agent models`, `worktree create`,
 *   `agent launch`, with `worktree ps` to check what exists.
 * - `orca_session_search`: `search`.
 *
 * Orca reference (pinned commit): each command's spec in `src/cli/specs/`; each runtime method's
 * definition under `src/main/runtime/rpc/methods/`.
 */
const CURATED_OPERATION_NAMES = [
  "cli:status",
  "cli:agent list",
  "cli:agent read",
  "cli:agent send",
  "cli:agent wait",
  "cli:agent installed",
  "cli:agent models",
  "cli:agent launch",
  "cli:orchestration send",
  "cli:terminal read",
  "cli:terminal send",
  "cli:worktree ps",
  "cli:worktree create",
  "cli:repo list",
  "cli:search",
  "rpc:agentSession.history",
  "rpc:agentSession.item",
  "rpc:agentSession.respondToApproval",
  "rpc:agentSession.respondToQuestion",
] as const;

/** The curated operations, parsed. */
export const CURATED_OPERATIONS: readonly OperationAddress[] =
  CURATED_OPERATION_NAMES.map(parseOperationAddress);
