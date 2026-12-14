import { type ArgumentRule, type ClassificationEntry, entry } from "../../classification-row.js";

/** `project list` takes no flags of its own; any flag a later Orca adds is not trusted. */
const PROJECT_LIST_RULE: ArgumentRule = { plainFlags: [], otherFlags: [], otherwise: "write" };

/** Which `project setups` calls only read: a project filter on this target's setups. */
const PROJECT_SETUPS_RULE: ArgumentRule = {
  plainFlags: [
    {
      name: "project",
      reason:
        "Keeps one project's setups, resolved by reading the project list (src/cli/projects/project.ts:112,121).",
    },
  ],
  otherFlags: [
    {
      name: "host",
      reason:
        "Filters by execution host or routes the read to a paired server (src/cli/projects/project.ts:113); the backend sets it itself.",
    },
  ],
  otherwise: "write",
};

/** `repo list` takes no flags of its own; any flag a later Orca adds is not trusted. */
const REPO_LIST_RULE: ArgumentRule = { plainFlags: [], otherFlags: [], otherwise: "write" };

/** Which `repo search-refs` calls only read the repo's local refs. */
const REPO_SEARCH_REFS_RULE: ArgumentRule = {
  plainFlags: [
    {
      name: "limit",
      reason:
        "How many refs to return, capped by the runtime (src/main/runtime/repositories/runtime-repository-ref-queries.ts:32-35).",
    },
    {
      name: "query",
      reason:
        "The text to match against local refs; nothing is fetched (src/main/runtime/repositories/runtime-repository-ref-queries.ts:60-64).",
    },
    {
      name: "repo",
      reason:
        "The repo whose refs are searched (src/cli/projects/repo.ts:146; runtime-repository-ref-queries.ts:37).",
    },
  ],
  otherFlags: [],
  otherwise: "write",
};

/** Which `repo show` calls only read: which repo. */
const REPO_SHOW_RULE: ArgumentRule = {
  plainFlags: [{ name: "repo", reason: "The repo to show (src/cli/projects/repo.ts:82-84)." }],
  otherFlags: [],
  otherwise: "write",
};

/**
 * What `project list`, `project setups` and `repo list` refresh on the way: Orca derives each
 * repository's remote identity and icon from the repository itself, as its own listing does. No
 * caller value chooses what is read or stored, so the rows stay read.
 */
const REMOTE_IDENTITY_REFRESH =
  "Before answering, Orca starts its background refresh of each repository's remote identity and GitHub icon, read from the repository's own git remote and saved on the repository's row, as the desktop's own repository listing does; a stopped WSL distro is skipped, not started. No caller value chooses what is read or stored, so the row stays read.";
/** Where Orca does that refresh, at the pinned commit. */
const REMOTE_IDENTITY_SOURCE =
  "src/main/workspaces/catalog/repo-git-remote-identity-enrichment.ts:119-143,145-197,274-300; src/main/ipc/repos/repo-catalog-handlers.ts:47";

/** Classification of `orca repo` and `orca project`, one row per command path and alias. */
export const REPO_ROWS: readonly ClassificationEntry[] = [
  entry("cli:project list", "read", {
    reason: `Lists Orca's durable projects (project.list). ${REMOTE_IDENTITY_REFRESH}`,
    source: `src/cli/specs/project.ts:6; src/cli/projects/project.ts:107-108; src/main/runtime/rpc/methods/projects/project-runtime-rpc-methods.ts:20-25; ${REMOTE_IDENTITY_SOURCE}`,
    argumentRule: PROJECT_LIST_RULE,
  }),
  entry("cli:project setup-clone", "exec", {
    reason:
      "Clones a caller-named repository onto a host, writing files there (projectHostSetup.clone).",
    source: "src/cli/specs/project.ts:49; src/cli/projects/project.ts",
  }),
  entry("cli:project setup-create", "write", {
    reason: "Records project host setup metadata; touches no files (projectHostSetup.create).",
    source: "src/cli/specs/project.ts:74; src/cli/projects/project.ts",
  }),
  entry("cli:project setup-delete", "destructive", {
    reason: "Removes a project host setup; Orca marks it destructive (projectHostSetup.delete).",
    source: "src/cli/specs/project.ts:128; src/cli/projects/project.ts",
  }),
  entry("cli:project setup-existing-folder", "write", {
    reason:
      "Registers an existing folder on a host as a project's setup (projectHostSetup.setupExistingFolder).",
    source: "src/cli/specs/project.ts:32; src/cli/projects/project.ts",
  }),
  entry("cli:project setup-update", "write", {
    reason: "Changes project host setup metadata (projectHostSetup.update).",
    source: "src/cli/specs/project.ts:101; src/cli/projects/project.ts",
  }),
  entry("cli:project setups", "read", {
    reason: `Lists project host setups (projectHostSetup.list). ${REMOTE_IDENTITY_REFRESH}`,
    source: `src/cli/specs/project.ts:13; src/cli/projects/project.ts:111-116; src/main/runtime/rpc/methods/projects/project-runtime-rpc-methods.ts:42-47; ${REMOTE_IDENTITY_SOURCE}`,
    argumentRule: PROJECT_SETUPS_RULE,
  }),
  entry("cli:repo add", "write", {
    reason: "Registers an existing path as a project in Orca (repo.add); runs nothing.",
    source: "src/cli/specs/repo.ts:12; src/cli/projects/repo.ts",
  }),
  entry("cli:repo hide", "write", {
    reason: "Hides a project from Orca's sidebar (repo.setHidden).",
    source: "src/cli/specs/repo.ts:45; src/cli/projects/repo.ts",
  }),
  entry("cli:repo list", "read", {
    reason: `Lists the repositories registered in Orca (repo.list). ${REMOTE_IDENTITY_REFRESH}`,
    source: `src/cli/specs/repo.ts:6; src/cli/projects/repo.ts:52-53; src/main/runtime/rpc/methods/projects/repo.ts:45-49; ${REMOTE_IDENTITY_SOURCE}`,
    argumentRule: REPO_LIST_RULE,
  }),
  entry("cli:repo search-refs", "read", {
    reason: "Searches a repo's branch and tag refs (repo.searchRefs).",
    source: "src/cli/specs/repo.ts:70; src/cli/projects/repo.ts",
    argumentRule: REPO_SEARCH_REFS_RULE,
  }),
  entry("cli:repo set", "write", {
    reason: "Changes a repo's worktree visibility or browser profile (repo.update).",
    source: "src/cli/specs/repo.ts:29; src/cli/projects/repo.ts",
  }),
  entry("cli:repo set-base-ref", "write", {
    reason: "Sets the default base ref for future worktrees (repo.setBaseRef).",
    source: "src/cli/specs/repo.ts:64; src/cli/projects/repo.ts",
  }),
  entry("cli:repo show", "read", {
    reason: "Shows one registered repo (repo.show).",
    source: "src/cli/specs/repo.ts:23; src/cli/projects/repo.ts",
    argumentRule: REPO_SHOW_RULE,
  }),
  entry("cli:repo unhide", "write", {
    reason: "Shows a hidden project again (repo.setHidden).",
    source: "src/cli/specs/repo.ts:57; src/cli/projects/repo.ts",
  }),
];
