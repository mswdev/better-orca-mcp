import { rpcSource } from "../../_shared/rpc-source.js";
import { type ClassificationEntry, entry } from "../../classification-row.js";

/** Classification of agent skills (`skills`): the skill folders that agents on the host, in a WSL distro or in a workspace load. Methods that change them need Orca's `skills-admin` permission and are `admin`, or `destructive` where they delete a skill, replace one without keeping a copy, or publish one. */
export const RPC_SKILL_ROWS: readonly ClassificationEntry[] = [
  entry("rpc:skills.autoUpdateBundledOrca", "admin", {
    reason:
      "Updates Orca's own bundled skills in the host's global agent skill folders, replacing only copies whose hashes show they are Orca's unchanged copies; `names` picks which, and `recordOnly` only records them. The content ships with Orca.",
    source: rpcSource(
      "skills/skills.ts:141",
      "src/main/runtime/integrations/skill/runtime-bundled-skill-install.ts:69-80",
      "src/main/skills/bundled-skill-install/bundled-skill-installation.ts:39-40",
    ),
  }),
  entry("rpc:skills.beginUpload", "admin", {
    reason:
      "Starts staging a skill package's bytes, sent by the caller, in Orca's own upload folder for a later install; it changes no skill folder.",
    source: rpcSource("skills/skills.ts:218"),
  }),
  entry("rpc:skills.cancelInstall", "admin", {
    reason: "Cancels the skill install named by `operationId`, which can be any client's.",
    source: rpcSource("skills/skills.ts:178"),
  }),
  entry("rpc:skills.cancelUpload", "admin", {
    reason:
      "Cancels the staged upload named by its id, which can be any client's, and deletes its staged bytes; no skill folder changes.",
    source: rpcSource("skills/skills.ts:239"),
  }),
  entry("rpc:skills.commitUpload", "admin", {
    reason:
      "Finishes a staged upload and checks it against the package's declared digest; no skill folder changes until an install uses it.",
    source: rpcSource("skills/skills.ts:232"),
  }),
  entry("rpc:skills.delete", "destructive", {
    reason:
      "Deletes the named skill folders. Each `skills[]` path must sit inside one of the target's skill roots, which include the agents' skill folders under `target.cwd`, a folder the caller can name anywhere on the host. Resolving a WSL target asks the distro for its home, which starts it if stopped.",
    source: rpcSource(
      "skills/skills.ts:114",
      "src/main/skills/skill-delete/skill-delete-plan.ts:82-110",
      "src/main/skills/discovery/skill-discovery-sources.ts:264-290",
    ),
  }),
  entry("rpc:skills.discover", "write", {
    reason:
      "Lists the skills in the agents' skill folders on the host or in a WSL distro, and in the `.agents` and agents' `skills` folders under `cwd`, which the caller can name anywhere on the host. It returns each skill's paths and only the name and description from its SKILL.md, and uses Claude's plugin settings for `cwd` only to find plugin skill folders. A stopped WSL distro is refused rather than started.",
    source: rpcSource(
      "skills/skills.ts:82",
      "src/main/runtime/rpc/methods/skills/skills.ts:84-100",
      "src/main/skills/discovery/skill-discovery-sources.ts:264-290",
      "src/main/skills/discovery/skill-discovery-target.ts:92-96",
    ),
  }),
  entry("rpc:skills.executeBundledOrca", "admin", {
    reason:
      "Installs or updates Orca's own bundled skills in the host's global agent skill folders, by the digest of a plan Orca recomputes from `request`; the content ships with Orca. With `request.force` it replaces an edited copy or another build's, but first moves the old copy to a new timestamped folder under ~/.agents/.orca-skill-backups and keeps it.",
    source: rpcSource(
      "skills/skills.ts:134",
      "src/main/runtime/integrations/skill/runtime-bundled-skill-install.ts:59-67",
      "src/main/skills/bundled-skill-install/bundled-skill-folder-swap.ts:105-113,192-231",
    ),
  }),
  entry("rpc:skills.getInstallProgress", "read", {
    reason:
      "Returns the in-memory progress of the skill install named by `operationId`, which can be any client's; it starts, wakes or changes nothing.",
    source: rpcSource(
      "skills/skills.ts:187",
      "src/main/runtime/integrations/skill/runtime-skill-install-commands.ts:197-199",
    ),
  }),
  entry("rpc:skills.install", "destructive", {
    reason:
      "Installs a skill package into the agents' skill folders. With `conflictResolution` `replace-and-discard-local` it replaces a skill there that was edited locally or not installed by Orca: Orca moves the old folder aside and deletes it once the install commits, so no copy is kept. Orca chooses the folders (each agent's skill folder in the runtime's home, a WSL distro's home or a workspace it knows by id; SSH destinations and local-file packages are refused), and writes only regular-file entries whose relative paths have no `..`. The caller chooses the bytes: a staged upload's come from the caller, and a download may be any object on Orca's one allowed storage origin, a public object store, checked only against a digest the caller also supplies.",
    source: rpcSource(
      "skills/skills.ts:149",
      "src/main/skills/install/skill-install-transaction-result.ts:58-68",
      "src/main/skills/install/skill-install-transaction.ts:200-271",
      "src/main/skills/install/skill-install-recovery.ts:119-153",
      "src/main/runtime/integrations/skill/runtime-skill-install-commands.ts:83-104",
      "src/main/skills/install/skill-install-request.ts:46-72",
      "src/main/skills/package-archive/skill-package-tar.ts:178-187",
      "src/shared/skills/packages/skill-package-manifest.ts:57-80,117-126",
      "src/main/skills/package-download/skill-package-download.ts:55-66",
    ),
  }),
  entry("rpc:skills.installBundle", "destructive", {
    reason:
      "Installs the chosen skills from a bundle into the agents' skill folders. A `conflictDecisions` entry of `replace-and-discard-local` replaces a skill edited locally or not installed by Orca, and as in skills.install no copy is kept. As there, Orca chooses the folders and entries cannot leave them, but the caller chooses the bytes: a staged upload, or any object on Orca's one allowed storage origin checked against a digest the caller supplies.",
    source: rpcSource(
      "skills/skills.ts:170",
      "src/main/skills/install/skill-bundle-installation.ts:212-237",
      "src/main/runtime/integrations/skill/runtime-skill-install-commands.ts:150-172",
      "src/main/skills/install/skill-bundle-install-request.ts:43-69",
      "src/shared/skills/packages/skill-bundle-manifest.ts:37,86",
    ),
  }),
  entry("rpc:skills.listManagedInstalls", "read", {
    reason:
      "Lists the skill installs Orca manages, from its own install receipts, and checks each install's files to report whether it was changed; it waits for Orca's startup recovery of interrupted installs and writes nothing. For an install inside a WSL distro the check runs in that distro, which starts it if it is stopped; it starts no distro but those holding the installs it reads. It stays `read`: starting a distro is part of reading an install inside it.",
    source: rpcSource(
      "skills/skills.ts:211",
      "src/main/runtime/integrations/skill/runtime-skill-install-queries.ts:63-80",
      "src/main/skills/transaction-state/skill-install-provenance.ts:90-115",
      "src/main/skills/filesystem/skill-wsl-install-filesystem.ts:123-138,266-280",
    ),
  }),
  entry("rpc:skills.planBundledOrca", "read", {
    reason:
      "Plans which of Orca's own bundled skills an install or update would add or replace in the host's global agent skill folders, which Orca chooses; it writes nothing and runs nothing in WSL. It finds the installed agents with Orca's PATH probe, which reads the login shell's PATH as preflight.installedAgents does. `names` picks among the skills Orca ships, and `force` only marks which of Orca's planned paths may be replaced.",
    source: rpcSource(
      "skills/skills.ts:127",
      "src/main/runtime/integrations/skill/runtime-bundled-skill-install.ts:24-57",
      "src/main/skills/bundled-skill-install/bundled-skill-local-host.ts:25-62",
      "src/main/skills/bundled-skill-install/bundled-skill-installation.ts:17-29",
      "src/main/skills/bundled-skill-install/bundled-skill-plan.ts:241-250,309-332",
    ),
  }),
  entry("rpc:skills.previewDelete", "write", {
    reason:
      "Lists what a delete of the named skill folders would remove, inside the target's skill roots, which include the agents' skill folders under `target.cwd`, a folder the caller can name anywhere on the host; it deletes nothing. Resolving a WSL target asks the distro for its home, which starts it if stopped.",
    source: rpcSource(
      "skills/skills.ts:102",
      "src/main/skills/skill-delete/skill-delete-plan.ts:82-110",
      "src/main/skills/discovery/skill-discovery-target.ts:97-101",
    ),
  }),
  entry("rpc:skills.previewInstall", "write", {
    reason:
      "Shows what installing a package would change at a destination in the runtime's home, a WSL distro or a workspace Orca knows by id; it installs nothing. A WSL destination is asked for its home, which starts a stopped distro.",
    source: rpcSource(
      "skills/skills.ts:197",
      "src/main/runtime/integrations/skill/runtime-skill-install-queries.ts:33-40",
      "src/main/runtime/integrations/skill/runtime-skill-install-authority.ts:159-161",
    ),
  }),
  entry("rpc:skills.removeInstall", "destructive", {
    reason:
      "Removes a skill install Orca manages and deletes its files; with `conflictResolution` `replace-and-discard-local` it deletes local edits too.",
    source: rpcSource(
      "skills/skills.ts:204",
      "src/main/runtime/integrations/skill/runtime-skill-install-queries.ts:53-60",
    ),
  }),
  entry("rpc:skills.share", "destructive", {
    reason:
      "Publishes the named skills' files to the Orca cloud as a shared bundle; what was sent cannot be recalled. The skills come from the agents' skill folders, including those under `target.cwd`, a folder the caller can name anywhere on the host. Refused from a paired client and for a WSL target.",
    source: rpcSource(
      "skills/skills-share-method.ts:12",
      "src/main/runtime/rpc/methods/skills/skills-share-method.ts:11-38",
    ),
  }),
  entry("rpc:skills.uploadChunk", "admin", {
    reason:
      "Appends caller bytes to a staged skill upload in Orca's own upload folder; no skill folder changes.",
    source: rpcSource("skills/skills.ts:225"),
  }),
];
