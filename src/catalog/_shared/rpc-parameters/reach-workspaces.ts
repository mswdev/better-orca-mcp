import { pathReach, type RpcParameterReach, selectorReach, valueReach } from "./reach-row.js";

/** What the parameters of the runtime's methods for worktrees, folder workspaces, repositories and projects reach, by method, then by parameter. */
export const RPC_WORKSPACE_PARAMETER_REACH: readonly RpcParameterReach[] = [
  pathReach("environment.doctor", "path", {
    access: "read",
    scope: "host",
    detail: "a folder whose environment recipe is checked",
    source: "src/main/runtime/rpc/methods/host-management/environment-doctor.ts:10",
  }),
  selectorReach("folderWorkspace.create", "connectionId", {
    selector: "other-machine",
    detail: "a saved SSH connection or execution host the call acts on",
    source: "src/main/runtime/rpc/methods/workspaces/folder-workspace.ts:33",
  }),
  pathReach("folderWorkspace.create", "folderPath", {
    access: "write",
    scope: "host",
    source: "src/main/runtime/rpc/methods/workspaces/folder-workspace.ts:33",
  }),
  valueReach("folderWorkspace.create", "runHooks", {
    kind: "command",
    detail: "runs the repository's setup or archive hook scripts",
    source: "src/main/runtime/rpc/methods/workspaces/folder-workspace.ts:33",
  }),
  valueReach("folderWorkspace.create", "startupAgentArgs", {
    kind: "command",
    detail: "arguments for the command the runtime starts",
    source: "src/main/runtime/rpc/methods/workspaces/folder-workspace.ts:33",
  }),
  valueReach("folderWorkspace.create", "startupCommand", {
    kind: "command",
    detail: "a command the runtime runs, now or when it starts the terminal or server",
    source: "src/main/runtime/rpc/methods/workspaces/folder-workspace.ts:33",
  }),
  valueReach("folderWorkspace.create", "startupEnv", {
    kind: "secret",
    detail: "environment variables for the started process; they can carry credentials",
    source: "src/main/runtime/rpc/methods/workspaces/folder-workspace.ts:33",
  }),
  valueReach("folderWorkspace.create", "startupLaunchConfig.agentArgs", {
    kind: "command",
    detail: "arguments for the command the runtime starts",
    source: "src/main/runtime/rpc/methods/workspaces/folder-workspace.ts:33",
  }),
  valueReach("folderWorkspace.create", "startupLaunchConfig.agentCommand", {
    kind: "command",
    detail: "names the agent command the runtime runs",
    source: "src/main/runtime/rpc/methods/workspaces/folder-workspace.ts:33",
  }),
  valueReach("folderWorkspace.create", "startupLaunchConfig.agentEnv", {
    kind: "secret",
    detail: "environment variables for the started process; they can carry credentials",
    source: "src/main/runtime/rpc/methods/workspaces/folder-workspace.ts:33",
  }),
  pathReach("folderWorkspace.create", "startupLaunchConfig.ompResumeFilePath", {
    access: "read",
    scope: "host",
    detail: "a file the started agent resumes from",
    source: "src/main/runtime/rpc/methods/workspaces/folder-workspace.ts:33",
  }),
  valueReach("folderWorkspace.delete", "runHooks", {
    kind: "command",
    detail: "runs the repository's setup or archive hook scripts",
    source: "src/main/runtime/rpc/methods/workspaces/folder-workspace.ts:61",
  }),
  selectorReach("folderWorkspace.getPathStatus", "connectionId", {
    selector: "other-machine",
    detail: "a saved SSH connection or execution host the call acts on",
    source: "src/main/runtime/rpc/methods/workspaces/folder-workspace.ts:75",
  }),
  pathReach("folderWorkspace.getPathStatus", "path", {
    access: "probe",
    scope: "host",
    source: "src/main/runtime/rpc/methods/workspaces/folder-workspace.ts:75",
  }),
  pathReach("folderWorkspace.update", "updates.folderPath", {
    access: "write",
    scope: "host",
    source: "src/main/runtime/rpc/methods/workspaces/folder-workspace.ts:48",
  }),
  valueReach("project.setSecretBinding", "literalValue", {
    kind: "secret",
    detail: "a secret value the runtime stores, sealed, on the host",
    source: "src/main/runtime/rpc/methods/projects/project-runtime-rpc-methods.ts:121",
  }),
  pathReach("project.update", "updates.config.instructionsPath", {
    access: "write",
    scope: "host",
    detail: "stored; an instructions file agents are pointed at",
    source: "src/main/runtime/rpc/methods/projects/project-runtime-rpc-methods.ts:30",
  }),
  valueReach("project.update", "updates.config.mcpServers{}.args", {
    kind: "command",
    detail: "arguments for the command the runtime starts",
    source: "src/main/runtime/rpc/methods/projects/project-runtime-rpc-methods.ts:30",
  }),
  valueReach("project.update", "updates.config.mcpServers{}.command", {
    kind: "command",
    detail: "a command the runtime runs, now or when it starts the terminal or server",
    source: "src/main/runtime/rpc/methods/projects/project-runtime-rpc-methods.ts:30",
  }),
  selectorReach("project.update", "updates.config.mcpServers{}.url", {
    selector: "third-party",
    detail: "stored; an MCP server the project's agents connect to",
    source: "src/main/runtime/rpc/methods/projects/project-runtime-rpc-methods.ts:30",
  }),
  valueReach("project.update", "updates.config.secretConnectors.onepassword", {
    kind: "secret",
    detail: "1Password connector settings the runtime later uses to resolve secrets",
    source: "src/main/runtime/rpc/methods/projects/project-runtime-rpc-methods.ts:30",
  }),
  selectorReach("project.update", "updates.localWindowsRuntimePreference.distro", {
    selector: "record",
    detail: "stored; the WSL distro the project prefers",
    source: "src/main/runtime/rpc/methods/projects/project-runtime-rpc-methods.ts:30",
  }),
  selectorReach("project.update", "updates.members[].gitRemoteIdentity.remoteName", {
    selector: "record",
    detail: "stored in the project's or the host's settings",
    source: "src/main/runtime/rpc/methods/projects/project-runtime-rpc-methods.ts:30",
  }),
  selectorReach("project.update", "updates.members[].gitRemoteIdentity.remoteUrl", {
    selector: "record",
    detail: "stored in the project's or the host's settings",
    source: "src/main/runtime/rpc/methods/projects/project-runtime-rpc-methods.ts:30",
  }),
  pathReach("project.update", "updates.members[].relativePath", {
    access: "write",
    scope: "host",
    detail: "stored; where the member sits in the project",
    source: "src/main/runtime/rpc/methods/projects/project-runtime-rpc-methods.ts:30",
  }),
  selectorReach("project.update", "updates.members[].sourceHostId", {
    selector: "record",
    detail: "stored in the project's or the host's settings",
    source: "src/main/runtime/rpc/methods/projects/project-runtime-rpc-methods.ts:30",
  }),
  pathReach("project.update", "updates.members[].sourcePath", {
    access: "write",
    scope: "host",
    source: "src/main/runtime/rpc/methods/projects/project-runtime-rpc-methods.ts:30",
  }),
  valueReach("projectGroup.checkHooks", "background", {
    kind: "switch",
    raisesTo: "write",
    detail: "false resolves now, which can boot a stopped WSL distro",
    source: "src/main/runtime/rpc/methods/projects/project-group-rpc-methods.ts:16",
  }),
  selectorReach("projectGroup.create", "connectionId", {
    selector: "other-machine",
    detail: "a saved SSH connection or execution host the call acts on",
    source: "src/main/runtime/rpc/methods/projects/project-group-rpc-methods.ts:31",
  }),
  pathReach("projectGroup.create", "parentPath", {
    access: "write",
    scope: "host",
    source: "src/main/runtime/rpc/methods/projects/project-group-rpc-methods.ts:31",
  }),
  pathReach("projectGroup.importNested", "parentPath", {
    access: "write",
    scope: "host",
    source: "src/main/runtime/rpc/methods/projects/project-group-rpc-methods.ts:89",
  }),
  pathReach("projectGroup.importNested", "projectPaths", {
    access: "write",
    scope: "host",
    source: "src/main/runtime/rpc/methods/projects/project-group-rpc-methods.ts:89",
  }),
  selectorReach("projectGroup.moveProject", "connectionId", {
    selector: "other-machine",
    detail: "a saved SSH connection or execution host the call acts on",
    source: "src/main/runtime/rpc/methods/projects/project-group-rpc-methods.ts:65",
  }),
  pathReach("projectGroup.scanNested", "path", {
    access: "list",
    scope: "host",
    source: "src/main/runtime/rpc/methods/projects/project-group-rpc-methods.ts:82",
  }),
  valueReach("projectGroup.update", "updates.hookSettings.scripts", {
    kind: "command",
    detail: "hook scripts the runtime stores and runs later",
    source: "src/main/runtime/rpc/methods/projects/project-group-rpc-methods.ts:40",
  }),
  valueReach("projectGroup.updateMany", "mutations[].updates.hookSettings.scripts", {
    kind: "command",
    detail: "hook scripts the runtime stores and runs later",
    source: "src/main/runtime/rpc/methods/projects/project-group-rpc-methods.ts:56",
  }),
  pathReach("projectHostSetup.clone", "destination", {
    access: "write",
    scope: "host",
    source: "src/main/runtime/rpc/methods/projects/project-runtime-rpc-methods.ts:73",
  }),
  selectorReach("projectHostSetup.clone", "hostId", {
    selector: "other-machine",
    detail: "a saved SSH connection or execution host the call acts on",
    source: "src/main/runtime/rpc/methods/projects/project-runtime-rpc-methods.ts:73",
  }),
  selectorReach("projectHostSetup.clone", "projectProviderIdentity.host", {
    selector: "third-party",
    detail: "the Git host the project's provider identity names",
    source: "src/main/runtime/rpc/methods/projects/project-runtime-rpc-methods.ts:73",
  }),
  selectorReach("projectHostSetup.clone", "url", {
    selector: "third-party",
    detail: "any Git URL the runtime clones from; the caller chooses the endpoint",
    source: "src/main/runtime/rpc/methods/projects/project-runtime-rpc-methods.ts:73",
  }),
  selectorReach("projectHostSetup.create", "hostId", {
    selector: "other-machine",
    detail: "a saved SSH connection or execution host the call acts on",
    source: "src/main/runtime/rpc/methods/projects/project-runtime-rpc-methods.ts:52",
  }),
  pathReach("projectHostSetup.create", "path", {
    access: "write",
    scope: "host",
    source: "src/main/runtime/rpc/methods/projects/project-runtime-rpc-methods.ts:52",
  }),
  pathReach("projectHostSetup.create", "worktreeBasePath", {
    access: "write",
    scope: "host",
    source: "src/main/runtime/rpc/methods/projects/project-runtime-rpc-methods.ts:52",
  }),
  selectorReach("projectHostSetup.delete", "hostId", {
    selector: "other-machine",
    detail: "a saved SSH connection or execution host the call acts on",
    source: "src/main/runtime/rpc/methods/projects/project-runtime-rpc-methods.ts:97",
  }),
  selectorReach("projectHostSetup.setupExistingFolder", "hostId", {
    selector: "other-machine",
    detail: "a saved SSH connection or execution host the call acts on",
    source: "src/main/runtime/rpc/methods/projects/project-runtime-rpc-methods.ts:61",
  }),
  pathReach("projectHostSetup.setupExistingFolder", "path", {
    access: "write",
    scope: "host",
    source: "src/main/runtime/rpc/methods/projects/project-runtime-rpc-methods.ts:61",
  }),
  selectorReach("projectHostSetup.setupExistingFolder", "projectProviderIdentity.host", {
    selector: "third-party",
    detail: "the Git host the project's provider identity names",
    source: "src/main/runtime/rpc/methods/projects/project-runtime-rpc-methods.ts:61",
  }),
  selectorReach("projectHostSetup.update", "hostId", {
    selector: "other-machine",
    detail: "a saved SSH connection or execution host the call acts on",
    source: "src/main/runtime/rpc/methods/projects/project-runtime-rpc-methods.ts:85",
  }),
  pathReach("projectHostSetup.update", "updates.path", {
    access: "write",
    scope: "host",
    source: "src/main/runtime/rpc/methods/projects/project-runtime-rpc-methods.ts:85",
  }),
  pathReach("projectHostSetup.update", "updates.worktreeBasePath", {
    access: "write",
    scope: "host",
    source: "src/main/runtime/rpc/methods/projects/project-runtime-rpc-methods.ts:85",
  }),
  pathReach("repo.add", "path", {
    access: "probe",
    scope: "host",
    source: "src/main/runtime/rpc/methods/projects/repo.ts:102",
  }),
  selectorReach("repo.addRemote", "connectionId", {
    selector: "other-machine",
    detail: "a saved SSH connection or execution host the call acts on",
    source: "src/main/runtime/rpc/methods/projects/repo.ts:114",
  }),
  selectorReach("repo.addRemote", "remotePath", {
    selector: "other-machine",
    detail: "a folder on the chosen SSH host",
    source: "src/main/runtime/rpc/methods/projects/repo.ts:114",
  }),
  pathReach("repo.checkCloneTarget", "destination", {
    access: "probe",
    scope: "host",
    source: "src/main/runtime/rpc/methods/projects/repo.ts:162",
  }),
  selectorReach("repo.checkCloneTarget", "url", {
    selector: "third-party",
    detail: "a Git URL whose clone target is checked",
    source: "src/main/runtime/rpc/methods/projects/repo.ts:162",
  }),
  pathReach("repo.clone", "destination", {
    access: "write",
    scope: "host",
    source: "src/main/runtime/rpc/methods/projects/repo.ts:145",
  }),
  selectorReach("repo.clone", "url", {
    selector: "third-party",
    detail: "any Git URL the runtime clones from; the caller chooses the endpoint",
    source: "src/main/runtime/rpc/methods/projects/repo.ts:145",
  }),
  pathReach("repo.cloneCancellable", "destination", {
    access: "write",
    scope: "host",
    source: "src/main/runtime/rpc/methods/projects/repo-clone-cancel-methods.ts:11",
  }),
  selectorReach("repo.cloneCancellable", "url", {
    selector: "third-party",
    detail: "any Git URL the runtime clones from; the caller chooses the endpoint",
    source: "src/main/runtime/rpc/methods/projects/repo-clone-cancel-methods.ts:11",
  }),
  pathReach("repo.create", "parentPath", {
    access: "write",
    scope: "host",
    source: "src/main/runtime/rpc/methods/projects/repo.ts:122",
  }),
  valueReach("repo.hooks", "createSource", {
    kind: "switch",
    raisesTo: "write",
    detail:
      "refreshes the base as a create would: an ungated git fetch that force-moves the remote-tracking ref",
    source: "src/main/workspace-hooks/create-source-setup-hooks.ts:39-129",
  }),
  valueReach("repo.hooksCheck", "background", {
    kind: "switch",
    raisesTo: "write",
    detail: "false resolves now, which can boot a stopped WSL distro",
    source: "src/main/runtime/rpc/methods/projects/repo.ts:262",
  }),
  valueReach("repo.hooksCheck", "wakeWslDistro", {
    kind: "switch",
    raisesTo: "write",
    detail: "can boot a stopped WSL distro",
    source: "src/main/runtime/rpc/methods/projects/repo.ts:262",
  }),
  valueReach("repo.issueCommandRead", "wakeWslDistro", {
    kind: "switch",
    raisesTo: "write",
    detail: "can boot a stopped WSL distro",
    source: "src/main/runtime/rpc/methods/projects/repo.ts:278",
  }),
  selectorReach("repo.setHidden", "repoHostId", {
    selector: "record",
    detail: "picks which host's record of a repository to use",
    source: "src/main/runtime/rpc/methods/projects/repo.ts:193",
  }),
  selectorReach("repo.show", "repoHostId", {
    selector: "record",
    detail: "picks which host's record of a repository to use",
    source: "src/main/runtime/rpc/methods/projects/repo.ts:168",
  }),
  valueReach("repo.update", "updates.editorFormatter.command", {
    kind: "command",
    detail: "a command the runtime runs, now or when it starts the terminal or server",
    source: "src/main/runtime/rpc/methods/projects/repo.ts:179",
  }),
  pathReach("repo.update", "updates.externalWorktreeInboxBaselinePaths", {
    access: "write",
    scope: "host",
    source: "src/main/runtime/rpc/methods/projects/repo.ts:179",
  }),
  pathReach("repo.update", "updates.importedExternalWorktreePaths", {
    access: "write",
    scope: "host",
    source: "src/main/runtime/rpc/methods/projects/repo.ts:179",
  }),
  pathReach("repo.update", "updates.symlinkPaths", {
    access: "write",
    scope: "host",
    detail: "stored; folders linked into each new worktree",
    source: "src/main/runtime/rpc/methods/projects/repo.ts:179",
  }),
  pathReach("repo.update", "updates.worktreeBasePath", {
    access: "write",
    scope: "host",
    source: "src/main/runtime/rpc/methods/projects/repo.ts:179",
  }),
  pathReach("worktree.adoptProvisionedRoot", "expectedPath", {
    access: "probe",
    scope: "host",
    source: "src/main/runtime/rpc/methods/workspaces/worktree-provisioned-root-method.ts:6",
  }),
  selectorReach("worktree.adoptProvisionedRoot", "pushTarget.remoteName", {
    selector: "record",
    detail: "stores the worktree's push target",
    source: "src/main/runtime/rpc/methods/workspaces/worktree-provisioned-root-method.ts:6",
  }),
  selectorReach("worktree.adoptProvisionedRoot", "pushTarget.remoteUrl", {
    selector: "record",
    detail: "stores the worktree's push target",
    source: "src/main/runtime/rpc/methods/workspaces/worktree-provisioned-root-method.ts:6",
  }),
  selectorReach("worktree.archive", "hostId", {
    selector: "other-machine",
    detail: "a saved SSH connection or execution host the call acts on",
    source: "src/main/runtime/rpc/methods/workspaces/worktree-archive-methods.ts:15",
  }),
  valueReach("worktree.create", "automationProvenanceRequest.dispatchToken", {
    kind: "secret",
    detail: "an automation dispatch token that proves the launch's provenance",
    source: "src/main/runtime/rpc/methods/workspaces/worktree.ts:112",
  }),
  selectorReach("worktree.create", "pushTarget.remoteName", {
    selector: "third-party",
    detail: "a fork remote on github.com or a host the repository already uses",
    source: "src/main/git/remotes/worktree-push-target-setup.ts:24",
  }),
  selectorReach("worktree.create", "pushTarget.remoteUrl", {
    selector: "third-party",
    detail: "a fork remote on github.com or a host the repository already uses",
    source: "src/main/git/remotes/worktree-push-target-setup.ts:24",
  }),
  selectorReach("worktree.create", "repoHostId", {
    selector: "record",
    detail: "picks which host's record of a repository to use",
    source: "src/main/runtime/rpc/methods/workspaces/worktree.ts:112",
  }),
  valueReach("worktree.create", "runHooks", {
    kind: "command",
    detail: "runs the repository's setup or archive hook scripts",
    source: "src/main/runtime/rpc/methods/workspaces/worktree.ts:112",
  }),
  valueReach("worktree.create", "startupAgentArgs", {
    kind: "command",
    detail: "arguments for the command the runtime starts",
    source: "src/main/runtime/rpc/methods/workspaces/worktree.ts:112",
  }),
  valueReach("worktree.create", "startupCommand", {
    kind: "command",
    detail: "a command the runtime runs, now or when it starts the terminal or server",
    source: "src/main/runtime/rpc/methods/workspaces/worktree.ts:112",
  }),
  valueReach("worktree.create", "startupEnv", {
    kind: "secret",
    detail: "environment variables for the started process; they can carry credentials",
    source: "src/main/runtime/rpc/methods/workspaces/worktree.ts:112",
  }),
  valueReach("worktree.create", "startupLaunchConfig.agentArgs", {
    kind: "command",
    detail: "arguments for the command the runtime starts",
    source: "src/main/runtime/rpc/methods/workspaces/worktree.ts:112",
  }),
  valueReach("worktree.create", "startupLaunchConfig.agentCommand", {
    kind: "command",
    detail: "names the agent command the runtime runs",
    source: "src/main/runtime/rpc/methods/workspaces/worktree.ts:112",
  }),
  valueReach("worktree.create", "startupLaunchConfig.agentEnv", {
    kind: "secret",
    detail: "environment variables for the started process; they can carry credentials",
    source: "src/main/runtime/rpc/methods/workspaces/worktree.ts:112",
  }),
  pathReach("worktree.create", "startupLaunchConfig.ompResumeFilePath", {
    access: "read",
    scope: "host",
    detail: "a file the started agent resumes from",
    source: "src/main/runtime/rpc/methods/workspaces/worktree.ts:112",
  }),
  selectorReach("worktree.forceDeleteBranch", "hostId", {
    selector: "other-machine",
    detail: "a saved SSH connection or execution host the call acts on",
    source: "src/main/runtime/rpc/methods/workspaces/worktree.ts:271",
  }),
  selectorReach("worktree.previewNestedRemoval", "hostId", {
    selector: "record",
    detail: "picks which host's worktree records the preview reads",
    source: "src/main/runtime/workspaces/removal/runtime-nested-worktree-removal.ts:201",
  }),
  valueReach("worktree.resolveMrBase", "wakeWslDistro", {
    kind: "switch",
    raisesTo: "write",
    detail: "can boot a stopped WSL distro",
    source: "src/main/runtime/rpc/methods/workspaces/worktree.ts:201",
  }),
  valueReach("worktree.resolvePrBase", "wakeWslDistro", {
    kind: "switch",
    raisesTo: "write",
    detail: "can boot a stopped WSL distro",
    source: "src/main/runtime/rpc/methods/workspaces/worktree.ts:187",
  }),
  selectorReach("worktree.restore", "hostId", {
    selector: "other-machine",
    detail: "a saved SSH connection or execution host the call acts on",
    source: "src/main/runtime/rpc/methods/workspaces/worktree-archive-methods.ts:39",
  }),
  pathReach("worktree.rm", "approvedNestedWorktrees[].path", {
    access: "write",
    scope: "recorded",
    detail: "must equal a nested worktree the removal preview listed",
  }),
  selectorReach("worktree.rm", "hostId", {
    selector: "other-machine",
    detail: "a saved SSH connection or execution host the call acts on",
    source: "src/main/runtime/rpc/methods/workspaces/worktree.ts:215",
  }),
  valueReach("worktree.rm", "runHooks", {
    kind: "command",
    detail: "runs the repository's setup or archive hook scripts",
    source: "src/main/runtime/rpc/methods/workspaces/worktree.ts:215",
  }),
  selectorReach("worktree.set", "pushTarget.remoteName", {
    selector: "record",
    detail: "stores the worktree's push target",
    source: "src/main/runtime/rpc/methods/workspaces/worktree-set-method.ts:7",
  }),
  selectorReach("worktree.set", "pushTarget.remoteUrl", {
    selector: "record",
    detail: "stores the worktree's push target",
    source: "src/main/runtime/rpc/methods/workspaces/worktree-set-method.ts:7",
  }),
  selectorReach("worktree.teardownMissingTerminals", "connectionId", {
    selector: "other-machine",
    detail: "a saved SSH connection or execution host the call acts on",
    source: "src/main/runtime/rpc/methods/workspaces/worktree.ts:49",
  }),
];
