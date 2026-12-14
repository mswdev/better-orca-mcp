import { rpcSource } from "../../_shared/rpc-source.js";
import { type ClassificationEntry, entry } from "../../classification-row.js";

/** Classification of Orca's projects, project groups, folder workspaces and project host setups (`project`, `projectGroup`, `folderWorkspace`, `projectHostSetup`). */
export const RPC_PROJECT_ROWS: readonly ClassificationEntry[] = [
  entry("rpc:folderWorkspace.create", "exec", {
    reason:
      "Creates a folder workspace at a caller-named path and can run its setup, a startup command or an agent.",
    source: rpcSource("workspaces/folder-workspace.ts:33"),
  }),
  entry("rpc:folderWorkspace.delete", "destructive", {
    reason:
      "Deletes a folder workspace, running its archive hook and purging its sessions and unsaved editor text.",
    source: rpcSource("workspaces/folder-workspace.ts:61"),
  }),
  entry("rpc:folderWorkspace.getPathStatus", "write", {
    reason:
      "Reports whether a workspace's or a caller-named path exists, on the host or a saved SSH connection.",
    source: rpcSource("workspaces/folder-workspace.ts:75"),
  }),
  entry("rpc:folderWorkspace.list", "read", {
    reason: "Lists folder workspaces.",
    source: rpcSource("workspaces/folder-workspace.ts:15"),
  }),
  entry("rpc:folderWorkspace.show", "read", {
    reason: "Shows a folder workspace.",
    source: rpcSource("workspaces/folder-workspace.ts:24"),
  }),
  entry("rpc:folderWorkspace.update", "write", {
    reason: "Changes a folder workspace's Orca metadata.",
    source: rpcSource("workspaces/folder-workspace.ts:48"),
  }),
  entry("rpc:project.checkSecretsReadiness", "admin", {
    reason:
      "Runs the 1Password and AWS CLIs to resolve a project's secrets, which can raise a 1Password biometric prompt on the host; only readiness comes back. Host owner only.",
    source: rpcSource(
      "projects/project-runtime-rpc-methods.ts:152",
      "src/main/credentials/project-secrets/onepassword-secret-provider.ts:90",
    ),
  }),
  entry("rpc:project.deleteSecretBinding", "destructive", {
    reason:
      "Deletes a project's secret binding, including a secret stored in the host vault. Host owner only.",
    source: rpcSource("projects/project-runtime-rpc-methods.ts:137"),
  }),
  entry("rpc:project.list", "read", {
    reason: "Lists projects.",
    source: rpcSource("projects/project-runtime-rpc-methods.ts:20"),
  }),
  entry("rpc:project.listSecretBindings", "read", {
    reason: "Lists summaries of a project's secret bindings, without values. Host owner only.",
    source: rpcSource("projects/project-runtime-rpc-methods.ts:109"),
  }),
  entry("rpc:project.setSecretBinding", "admin", {
    reason:
      "Stores or replaces a project's secret binding: a literal secret, or an AWS or 1Password reference. Host owner only.",
    source: rpcSource("projects/project-runtime-rpc-methods.ts:121"),
  }),
  entry("rpc:project.update", "admin", {
    reason:
      "Changes a project's configuration: environment, secret connectors, agent defaults, MCP server commands and skills. Host owner only.",
    source: rpcSource("projects/project-runtime-rpc-methods.ts:30"),
  }),
  entry("rpc:projectGroup.checkHooks", "write", {
    reason: "Checks a project group's hooks; unless background, it can boot a stopped WSL distro.",
    source: rpcSource("projects/project-group-rpc-methods.ts:16"),
  }),
  entry("rpc:projectGroup.create", "write", {
    reason:
      "Creates a project group record, which can name a parent path or a saved SSH connection.",
    source: rpcSource("projects/project-group-rpc-methods.ts:31"),
  }),
  entry("rpc:projectGroup.delete", "destructive", {
    reason:
      "Deletes a project group and its subgroups, removing their folder workspaces; its repositories are ungrouped.",
    source: rpcSource("projects/project-group-rpc-methods.ts:49"),
  }),
  entry("rpc:projectGroup.importNested", "write", {
    reason: "Registers the repositories under a caller-named folder as projects or a group.",
    source: rpcSource("projects/project-group-rpc-methods.ts:89"),
  }),
  entry("rpc:projectGroup.list", "read", {
    reason: "Lists project groups.",
    source: rpcSource("projects/project-group-rpc-methods.ts:24"),
  }),
  entry("rpc:projectGroup.moveProject", "write", {
    reason: "Moves a project into or out of a group.",
    source: rpcSource("projects/project-group-rpc-methods.ts:65"),
  }),
  entry("rpc:projectGroup.scanNested", "write", {
    reason: "Scans a caller-named folder for nested repositories; registers nothing.",
    source: rpcSource("projects/project-group-rpc-methods.ts:82"),
  }),
  entry("rpc:projectGroup.update", "exec", {
    reason: "Changes a project group, including the setup script its folder workspaces later run.",
    source: rpcSource("projects/project-group-rpc-methods.ts:40"),
  }),
  entry("rpc:projectGroup.updateMany", "exec", {
    reason:
      "Changes several project groups, including the setup scripts their folder workspaces later run.",
    source: rpcSource("projects/project-group-rpc-methods.ts:56"),
  }),
  entry("rpc:projectHostSetup.clone", "exec", {
    reason: "Clones a caller-named repository onto a host for a project, writing files there.",
    source: rpcSource("projects/project-runtime-rpc-methods.ts:73"),
  }),
  entry("rpc:projectHostSetup.create", "write", {
    reason: "Records a project host setup; touches no files.",
    source: rpcSource("projects/project-runtime-rpc-methods.ts:52"),
  }),
  entry("rpc:projectHostSetup.delete", "destructive", {
    reason: "Deletes a project host setup.",
    source: rpcSource("projects/project-runtime-rpc-methods.ts:97"),
  }),
  entry("rpc:projectHostSetup.list", "read", {
    reason: "Lists project host setups.",
    source: rpcSource("projects/project-runtime-rpc-methods.ts:42"),
  }),
  entry("rpc:projectHostSetup.setupExistingFolder", "write", {
    reason: "Records an existing caller-named folder as a project's setup on a host.",
    source: rpcSource("projects/project-runtime-rpc-methods.ts:61"),
  }),
  entry("rpc:projectHostSetup.update", "write", {
    reason: "Changes a project host setup.",
    source: rpcSource("projects/project-runtime-rpc-methods.ts:85"),
  }),
];
