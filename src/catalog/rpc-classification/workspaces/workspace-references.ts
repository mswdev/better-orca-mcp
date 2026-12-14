import { rpcSource } from "../../_shared/rpc-source.js";
import { type ClassificationEntry, entry } from "../../classification-row.js";

/** Where the runtime chooses which workspaces a query reads. */
const REFERENCE_QUERIES = "src/main/runtime/runtime-workspace-reference-queries.ts:16-58";

/** Classification of workspace references (`reference`): the pull requests, issues and links recorded on Orca's workspaces. */
export const RPC_WORKSPACE_REFERENCE_ROWS: readonly ClassificationEntry[] = [
  entry("rpc:reference.find", "read", {
    reason:
      "Finds the workspaces whose recorded references match `query`, a reference link or issue key, among all workspaces or those of `worktree` or `repo`, with the agents in each; it reads Orca's own records and fetches nothing.",
    source: rpcSource(
      "reference/reference.ts:15-21",
      REFERENCE_QUERIES,
      "src/main/runtime/workspaces/references/runtime-reference-find.ts",
    ),
  }),
  entry("rpc:reference.list", "read", {
    reason:
      "Lists the references recorded on the workspace `worktree` names; `cwd` only helps choose the `current` workspace. It reads Orca's own records and fetches nothing.",
    source: rpcSource(
      "reference/reference.ts:8-14",
      REFERENCE_QUERIES,
      "src/main/runtime/workspaces/references/runtime-reference-catalog.ts:154-213",
    ),
  }),
];
