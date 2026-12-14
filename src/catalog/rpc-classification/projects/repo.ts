import { rpcSource } from "../../_shared/rpc-source.js";
import { type ClassificationEntry, entry } from "../../classification-row.js";

/** Classification of Orca's repositories: register, clone, create, configure and remove (`repo`). */
export const RPC_REPO_ROWS: readonly ClassificationEntry[] = [
  entry("rpc:repo.add", "write", {
    reason: "Registers an existing caller-named path as a repository in Orca; runs nothing.",
    source: rpcSource("projects/repo.ts:102"),
  }),
  entry("rpc:repo.addRemote", "write", {
    reason:
      "Registers a repository at a caller-named path on a saved SSH connection, reaching that host.",
    source: rpcSource("projects/repo.ts:114"),
  }),
  entry("rpc:repo.baseRefDefault", "read", {
    reason: "Reports a repository's default base ref.",
    source: rpcSource("projects/repo.ts:232"),
  }),
  entry("rpc:repo.checkCloneTarget", "write", {
    reason: "Checks whether a caller-named folder on the host exists and is empty; writes nothing.",
    source: rpcSource("projects/repo.ts:162"),
  }),
  entry("rpc:repo.clone", "exec", {
    reason:
      "Clones a caller-named URL into a caller-named folder with the runtime's Git credentials, writing files there.",
    source: rpcSource("projects/repo.ts:145"),
  }),
  entry("rpc:repo.cloneCancel", "write", {
    reason: "Cancels a clone the calling paired device started.",
    source: rpcSource("projects/repo-clone-cancel-methods.ts:36"),
  }),
  entry("rpc:repo.cloneCancellable", "exec", {
    reason:
      "Clones a caller-named URL into a caller-named folder for the calling paired device, writing files there.",
    source: rpcSource("projects/repo-clone-cancel-methods.ts:11"),
  }),
  entry("rpc:repo.create", "exec", {
    reason:
      "Creates a folder at a caller-named place, initialises Git in it and makes a first commit.",
    source: rpcSource("projects/repo.ts:122"),
  }),
  entry("rpc:repo.defaultCreateParent", "read", {
    reason: "Reports the folder new projects are created in.",
    source: rpcSource("projects/repo.ts:133"),
  }),
  entry("rpc:repo.gitAvailable", "read", {
    reason: "Reports whether Git is installed on the host.",
    source: rpcSource("projects/repo.ts:139"),
  }),
  entry("rpc:repo.hooks", "write", {
    reason:
      "Reads a repository's setup and archive hooks. With `createSource` it first refreshes the base as a create would: an ungated git fetch that force-moves the remote-tracking ref every other reader sees.",
    source: rpcSource(
      "projects/repo.ts:255",
      "src/main/workspace-hooks/create-source-setup-hooks.ts:39-129",
      "src/main/runtime/repositories/runtime-remote-tracking-base-fetch.ts:21-45",
    ),
  }),
  entry("rpc:repo.hooksCheck", "write", {
    reason: "Checks a repository's hooks; with wakeWslDistro it can boot a stopped WSL distro.",
    source: rpcSource("projects/repo.ts:262"),
  }),
  entry("rpc:repo.issueCommandRead", "write", {
    reason:
      "Reads a repository's issue command; with wakeWslDistro it can boot a stopped WSL distro.",
    source: rpcSource("projects/repo.ts:278"),
  }),
  entry("rpc:repo.issueCommandWrite", "exec", {
    reason:
      "Writes a private override of the repository's issue command, which Orca later launches.",
    source: rpcSource("projects/repo.ts:285"),
  }),
  entry("rpc:repo.list", "read", {
    reason: "Lists repositories.",
    source: rpcSource("projects/repo.ts:45"),
  }),
  entry("rpc:repo.removeSparsePreset", "write", {
    reason: "Removes a sparse-checkout preset.",
    source: rpcSource("projects/repo.ts:93"),
  }),
  entry("rpc:repo.reorder", "write", {
    reason: "Saves the order of repositories in the sidebar.",
    source: rpcSource("projects/repo.ts:215"),
  }),
  entry("rpc:repo.rm", "destructive", {
    reason:
      "Removes a repository from Orca, stopping its terminals and retiring its chats for good; its files stay.",
    source: rpcSource("projects/repo.ts:209"),
  }),
  entry("rpc:repo.saveSparsePreset", "write", {
    reason: "Saves a sparse-checkout preset.",
    source: rpcSource("projects/repo.ts:81"),
  }),
  entry("rpc:repo.searchRefs", "read", {
    reason: "Searches a repository's branches and tags.",
    source: rpcSource("projects/repo.ts:238"),
  }),
  entry("rpc:repo.setBaseRef", "write", {
    reason: "Sets a repository's base ref.",
    source: rpcSource("projects/repo.ts:221"),
  }),
  entry("rpc:repo.setHidden", "write", {
    reason: "Hides or shows a repository.",
    source: rpcSource("projects/repo.ts:193"),
  }),
  entry("rpc:repo.setupScriptImports", "read", {
    reason: "Inspects the files a repository's setup script imports.",
    source: rpcSource("projects/repo.ts:272"),
  }),
  entry("rpc:repo.show", "read", {
    reason: "Shows a repository.",
    source: rpcSource("projects/repo.ts:168"),
  }),
  entry("rpc:repo.sparsePresets", "read", {
    reason: "Lists a repository's sparse-checkout presets.",
    source: rpcSource("projects/repo.ts:73"),
  }),
  entry("rpc:repo.update", "exec", {
    reason:
      "Changes a repository's Orca settings, including its hook scripts, editor formatter command and agent workspace trust, which Orca later runs or applies.",
    source: rpcSource("projects/repo.ts:179"),
  }),
];
