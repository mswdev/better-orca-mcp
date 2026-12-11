import { type OperationAddress, parseOperationAddress } from "./operation.js";

/**
 * Every Orca operation the first-pass curated tools call. Each one must be classified in the
 * checked-in table; a test fails while any is not. Add an operation here before a tool calls it.
 *
 * - `orca_targets`, `orca_fleet_status`: `status`, `agent list`, `worktree ps`.
 * - `orca_agent_list`: `agent list`, `agent show`, `terminal list`.
 * - `orca_agent_read`: `agent read`, with `terminal read` and `terminal show` for the screen.
 * - `orca_agent_send`: `agent send` for chats; `orchestration send` for terminal agents, with
 *   `orchestration inbox` to check delivery.
 * - `orca_agent_wait`: `agent wait` for chats; `agent list`, `terminal wait` for terminal agents.
 * - `orca_agent_respond` (terminal agents): `terminal send`.
 * - `orca_worktree_list`: `worktree list`, `worktree show`, `worktree ps`.
 * - `orca_work_start`: `repo list`, `agent installed`, `agent models`, `worktree create`,
 *   `agent launch`.
 * - `orca_session_search`: `search`.
 *
 * Orca reference (pinned commit): each command's spec in `src/cli/specs/`.
 */
const CURATED_OPERATION_NAMES = [
  "cli:status",
  "cli:agent list",
  "cli:agent show",
  "cli:agent read",
  "cli:agent send",
  "cli:agent wait",
  "cli:agent installed",
  "cli:agent models",
  "cli:agent launch",
  "cli:orchestration send",
  "cli:orchestration inbox",
  "cli:terminal list",
  "cli:terminal show",
  "cli:terminal read",
  "cli:terminal send",
  "cli:terminal wait",
  "cli:worktree list",
  "cli:worktree ps",
  "cli:worktree show",
  "cli:worktree create",
  "cli:repo list",
  "cli:search",
] as const;

/** The curated operations, parsed. */
export const CURATED_OPERATIONS: readonly OperationAddress[] =
  CURATED_OPERATION_NAMES.map(parseOperationAddress);
