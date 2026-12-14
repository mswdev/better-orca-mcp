import { pathReach, type RpcParameterReach, selectorReach } from "../reach-row.js";

/** Where Orca turns a discovery target into the distro and folders it scans. */
const DISCOVERY_TARGET =
  "src/main/runtime/rpc/methods/skills/skills-discovery-target.ts:7-18; src/main/skills/discovery/skill-discovery-target.ts:59-118";
/** Where Orca adds a project folder's agent skill folders to the roots it scans. */
const PROJECT_ROOTS = "src/main/skills/discovery/skill-discovery-sources.ts:264-290";
/** Where Orca turns an install destination into its own folders. */
const DESTINATION = "src/main/skills/install/skill-install-destinations.ts:46-100";
/** Where Orca asks a WSL distro for its home, which starts a stopped distro. */
const WSL_HOME = "src/main/runtime/integrations/skill/runtime-skill-install-authority.ts:159-161";
/** Where a delete's paths must sit inside the target's skill roots. */
const DELETE_ROOTS =
  "src/main/skills/skill-delete/skill-delete-plan.ts:82-110; src/main/skills/skill-delete/skill-delete-placement-guards.ts:43-45";

/** The two discovery-target parameters that choose a WSL distro, under `prefix`. */
function distroRows(method: string, prefix: string, detail: string): RpcParameterReach[] {
  return ["wslDistro", "projectRuntime.runtime.distro"].map((parameter) =>
    selectorReach(method, `${prefix}${parameter}`, {
      selector: "other-machine",
      detail,
      source: DISCOVERY_TARGET,
    }),
  );
}

const DISCOVERY_ROWS: readonly RpcParameterReach[] = [
  pathReach("skills.discover", "cwd", {
    access: "list",
    scope: "host",
    detail:
      "a folder anywhere on the host; Orca lists the skills in its `.agents` and agents' `skills` folders and returns only each SKILL.md's name and description, using Claude's plugin settings for it only to find plugin skill folders",
    source: `${PROJECT_ROOTS}; src/main/skills/discovery/skill-native-discovery.ts:241-264`,
  }),
  ...distroRows(
    "skills.discover",
    "",
    "a WSL distro on the host whose agents' skill folders Orca scans; a stopped distro is refused, not started",
  ),
  pathReach("skills.previewDelete", "target.cwd", {
    access: "list",
    scope: "host",
    detail:
      "a folder anywhere on the host; its `.agents` and agents' `skills` folders join the roots a delete may reach",
    source: PROJECT_ROOTS,
  }),
  ...distroRows(
    "skills.previewDelete",
    "target.",
    "a WSL distro on the host whose skill roots Orca lists; asking it for its home starts it if stopped",
  ),
  pathReach("skills.delete", "target.cwd", {
    access: "write",
    scope: "host",
    detail:
      "a folder anywhere on the host; its `.agents` and agents' `skills` folders join the roots a delete may remove skills from",
    source: PROJECT_ROOTS,
  }),
  ...distroRows(
    "skills.delete",
    "target.",
    "a WSL distro on the host whose skills Orca deletes; asking it for its home starts it if stopped",
  ),
  pathReach("skills.share", "target.cwd", {
    access: "read",
    scope: "host",
    detail:
      "a folder anywhere on the host; Orca reads the named skills' files from its `.agents` and agents' `skills` folders and publishes them",
    source: `${PROJECT_ROOTS}; src/main/runtime/rpc/methods/skills/skills-share-method.ts:19-38`,
  }),
  ...distroRows(
    "skills.share",
    "target.",
    "a WSL distro on the host; Orca asks it for its home, which starts it if stopped, and then refuses to share from it",
  ),
];

const DELETE_PATH_ROWS: readonly RpcParameterReach[] = [
  { method: "skills.previewDelete", access: "list" as const },
  { method: "skills.delete", access: "write" as const },
].flatMap(({ method, access }) => [
  pathReach(method, "skills[].directoryPath", {
    access,
    scope: "host",
    detail:
      "a skill folder; it must sit inside one of the target's skill roots, which include those under `target.cwd`",
    source: DELETE_ROOTS,
  }),
  pathReach(method, "skills[].skillFilePath", {
    access: "probe",
    scope: "host",
    detail:
      "the skill's SKILL.md; its folder must sit inside one of the target's skill roots, and Orca checks its modification time against `updatedAt`",
    source: DELETE_ROOTS,
  }),
]);

const DESTINATION_ROWS: readonly RpcParameterReach[] = [
  "skills.install",
  "skills.installBundle",
  "skills.previewInstall",
  "skills.removeInstall",
].flatMap((method) => [
  selectorReach(method, "destination", {
    selector: "record",
    detail:
      "Orca turns it into its own folders: each agent's skill folder in the runtime's home or a WSL distro's home, or in a worktree or folder workspace it knows by id; an SSH destination is refused",
    source: DESTINATION,
  }),
  selectorReach(method, "destination.environmentId", {
    selector: "record",
    detail: "must equal this runtime's own id, or the call is refused",
    source: "src/main/skills/install/skill-install-destinations.ts:55-57",
  }),
  selectorReach(method, "destination.executionTarget.distro", {
    selector: "other-machine",
    detail:
      "a WSL distro on the host; Orca asks it for its home, which starts it if stopped, and works in its agents' skill folders",
    source: `${WSL_HOME}; src/main/skills/install/skill-install-destinations.ts:58-70`,
  }),
]);

const INGRESS_ROWS: readonly RpcParameterReach[] = ["skills.install", "skills.installBundle"].map(
  (method) =>
    selectorReach(method, "ingress.url", {
      selector: "third-party",
      detail:
        "a package download address; a packaged Orca accepts only https on its one hard-coded storage origin, refuses a redirect off that origin, and checks the archive against the package's declared digest",
      source:
        "src/main/runtime/integrations/skill/runtime-skill-install-commands.ts:89-96,157-168; src/main/skills/package-download/skill-package-download.ts:55-66,114-121",
    }),
);

/** What the parameters of Orca's `skills` methods reach. */
export const RPC_SKILL_PARAMETER_REACH: readonly RpcParameterReach[] = [
  ...DISCOVERY_ROWS,
  ...DELETE_PATH_ROWS,
  ...DESTINATION_ROWS,
  ...INGRESS_ROWS,
];
