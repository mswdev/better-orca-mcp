import { type ClassificationEntry, entry } from "../../classification-row.js";

/** Classification of `orca repo` and `orca project`, one row per command path and alias. */
export const REPO_ROWS: readonly ClassificationEntry[] = [
  entry("cli:project list", "read", {
    reason: "Lists Orca's durable projects.",
    source: "src/cli/specs/project.ts:6; src/cli/projects/project.ts",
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
    reason: "Lists project host setups.",
    source: "src/cli/specs/project.ts:13; src/cli/projects/project.ts",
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
    reason: "Lists the repositories registered in Orca.",
    source: "src/cli/specs/repo.ts:6",
  }),
  entry("cli:repo search-refs", "read", {
    reason: "Searches a repo's branch and tag refs (repo.searchRefs).",
    source: "src/cli/specs/repo.ts:70; src/cli/projects/repo.ts",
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
  }),
  entry("cli:repo unhide", "write", {
    reason: "Shows a hidden project again (repo.setHidden).",
    source: "src/cli/specs/repo.ts:57; src/cli/projects/repo.ts",
  }),
];
