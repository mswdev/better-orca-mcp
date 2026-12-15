import type { OperationClass } from "../../operation.js";

/**
 * What one parameter of a runtime method lets a caller reach.
 *
 * - `selector`: chooses a record, another machine or a third-party service the call acts on.
 * - `path`: names a file or folder the runtime opens, lists, writes or runs a process in.
 * - `secret`: carries a credential or a token the runtime checks, stores or hands on.
 * - `command`: names a command, its arguments or scripts the runtime runs, now or later.
 * - `switch`: a flag or choice that raises the method's class when set.
 * - `caller`: says who the caller is (an agent session, a bot's chat, a terminal), as Orca's own CLI
 *   learns from its environment. This server's callers can name any one, so a method that takes it
 *   is classed as if the caller claimed whichever identity reaches furthest.
 */
export type ParameterReachKind = "selector" | "path" | "secret" | "command" | "switch" | "caller";

/**
 * Where a selector points: one of the runtime's own records, another machine (a paired server, a
 * saved SSH host or execution host), or a third-party service such as a Git host.
 */
export type SelectorReach = "record" | "other-machine" | "third-party";

/**
 * What the runtime does with the path a parameter names: reads its content, lists names or
 * metadata, only resolves or checks it (`probe`), writes or deletes it, or starts a process in it
 * (`run-in`).
 */
export type PathAccess = "read" | "list" | "probe" | "write" | "run-in";

/**
 * How the runtime treats symbolic links in a path: never follows them, follows them only while the
 * real path stays inside Orca's allowed roots or inside the worktree, follows them anywhere, or the
 * question does not arise (an absolute host path the caller names directly, or a store only Orca
 * writes).
 */
export type LinkHandling =
  | "not-followed"
  | "inside-allowed-roots"
  | "inside-worktree"
  | "followed"
  | "not-applicable";

/** How the runtime limits the paths one kind of parameter can name. */
export interface PathScope {
  /** One line on what the path may name. */
  readonly description: string;
  /** Whether the runtime refuses an absolute path. */
  readonly absoluteRefused: boolean;
  /** Whether the runtime refuses a path that climbs out with `..`. */
  readonly parentRefused: boolean;
  /** How the runtime treats symbolic links in the path. */
  readonly links: LinkHandling;
  /** Where Orca enforces it, at the pinned commit. */
  readonly source: string;
}

/** The kinds of path scope at the pin. */
export type PathScopeName =
  | "worktree"
  | "worktree-strict"
  | "worktree-links-followed"
  | "git-pathspec"
  | "submodule"
  | "attachment-store"
  | "chat-visuals"
  | "chat-scratch"
  | "recorded"
  | "download-name"
  | "paste-name"
  | "host"
  | "ssh-host";

/** Orca's check that a worktree-relative path is neither absolute nor climbs out with `..`. */
const RELATIVE_PATH_CHECK = "src/main/runtime/files/paths/runtime-relative-paths.ts:23";
/** Orca's check that a Git path is worktree-relative. */
const GIT_RELATIVE_PATH_CHECK =
  "src/main/runtime/integrations/git/runtime-git-command-target.ts:104";

/** Every path scope, with how the runtime enforces it. */
export const PATH_SCOPES: Readonly<Record<PathScopeName, PathScope>> = {
  worktree: {
    description:
      "relative to the worktree; the runtime resolves links and refuses a real path outside Orca's allowed roots (its repositories, worktrees, project folders and workspace folder)",
    absoluteRefused: true,
    parentRefused: true,
    links: "inside-allowed-roots",
    source: `${RELATIVE_PATH_CHECK}; src/main/ipc/filesystem/access/filesystem-auth.ts:104`,
  },
  "worktree-strict": {
    description:
      "relative to the worktree; the real path must stay inside the worktree and the file is opened without following links",
    absoluteRefused: true,
    parentRefused: true,
    links: "inside-worktree",
    source: `${RELATIVE_PATH_CHECK}; src/shared/document-preview/doc-preview-file-access.ts:109`,
  },
  "worktree-links-followed": {
    description:
      "relative to the worktree, but read with stat and readFile, which follow links with no real-path check, so a link the worktree holds can lead to any host file",
    absoluteRefused: true,
    parentRefused: true,
    links: "followed",
    source: `${GIT_RELATIVE_PATH_CHECK}; src/main/git/source-control/diffs/git-blob-read.ts:263`,
  },
  "git-pathspec": {
    description:
      "relative to the worktree and handed to Git as a pathspec; Git treats a link as a link and does not read or write through it",
    absoluteRefused: true,
    parentRefused: true,
    links: "not-followed",
    source: `${GIT_RELATIVE_PATH_CHECK}; src/main/git/source-control/mutations/discard-changes.ts:80`,
  },
  submodule: {
    description:
      "relative to the worktree; absolute paths and lexical escapes are refused, but Git runs in the joined folder, so a link there is followed",
    absoluteRefused: true,
    parentRefused: true,
    links: "followed",
    source: "src/main/git/source-control/submodules/submodule-paths.ts:78",
  },
  "attachment-store": {
    description: "must lie inside Orca's chat attachment store, which only Orca writes",
    absoluteRefused: false,
    parentRefused: true,
    links: "not-applicable",
    source:
      "src/main/native-chat/agent-session-attachments/agent-session-attachment-preview-read.ts:27",
  },
  "chat-visuals": {
    description:
      "a visual file name directly inside the chat's real visuals folder, opened without following links",
    absoluteRefused: true,
    parentRefused: true,
    links: "not-followed",
    source: "src/main/native-chat/conversation-files/native-chat-visual-file-read.ts:157",
  },
  "chat-scratch": {
    description:
      "a `path:` selector that only this host's exact chat scratch folder answers; lookalike roots and links are refused",
    absoluteRefused: false,
    parentRefused: true,
    links: "not-followed",
    source: "src/main/runtime/files/chat-scratch-file-root.ts:37",
  },
  recorded: {
    description: "must equal a path Orca already records",
    absoluteRefused: false,
    parentRefused: true,
    links: "not-applicable",
    source: "src/main/runtime/workspaces/task-folder/project-worktree-companion-actions.ts:272",
  },
  "download-name": {
    description:
      "a file name only: the runtime keeps its last segment, replaces unsafe characters and saves under a new name when one is taken, in the workspace's downloads",
    absoluteRefused: true,
    parentRefused: true,
    links: "not-applicable",
    source:
      "src/shared/browser/downloads/browser-download-filename.ts:44; src/main/runtime/browser/downloads/workspace-download-filename.ts:21",
  },
  "paste-name": {
    description:
      "a file name only: the runtime keeps its last segment, replaces unsafe characters and saves it in a new folder of its own in the host's temporary folder",
    absoluteRefused: true,
    parentRefused: true,
    links: "not-applicable",
    source:
      "src/main/window/clipboard/clipboard-image-temp-file.ts:34-63; src/shared/agent-session/agent-session-attachments.ts:103-110",
  },
  host: {
    description: "any path on the runtime's machine",
    absoluteRefused: false,
    parentRefused: false,
    links: "not-applicable",
    source: "the method's handler",
  },
  "ssh-host": {
    description: "any path on the chosen saved SSH host",
    absoluteRefused: false,
    parentRefused: false,
    links: "not-applicable",
    source: "the method's handler",
  },
};

/** One parameter of one runtime method and what it reaches. */
export interface RpcParameterReach {
  /** The runtime method name, such as `git.diff`. */
  readonly method: string;
  /** The parameter's property path: `.` between names, `[]` after an array, `{}` after a map. */
  readonly parameter: string;
  /** What kind of reach it is. */
  readonly kind: ParameterReachKind;
  /** One line on what it reaches. */
  readonly detail: string;
  /** Where Orca uses it, at the pinned commit, relative to the Orca repository. */
  readonly source: string;
  /** For a selector: where it points. */
  readonly selector?: SelectorReach;
  /** For a path: what the runtime does with it. */
  readonly access?: PathAccess;
  /** For a path: how the runtime limits it. */
  readonly scope?: PathScopeName;
  /** For a switch: the class the method has when it is set. */
  readonly raisesTo?: OperationClass;
  /**
   * For a secret: it only says who the caller is, such as a bot's tool token. The runtime checks it
   * to narrow what the call may do, and never stores, forwards or returns it, so it does not keep
   * a read method from being read.
   */
  readonly callerOnly?: true;
}

/** How a path row reads: the access, the scope, and when they differ from the scope's, a detail and a source. */
export interface PathReachSpec {
  readonly access: PathAccess;
  readonly scope: PathScopeName;
  readonly detail?: string;
  readonly source?: string;
}

/** A row's detail and source. */
export interface ReachNote {
  readonly detail: string;
  readonly source: string;
}

/**
 * A path parameter.
 *
 * @param method - The runtime method name.
 * @param parameter - The parameter's property path.
 * @param spec - What the runtime does with it and how it limits it; the detail and source default
 * to the scope's.
 * @returns The row.
 */
export function pathReach(
  method: string,
  parameter: string,
  spec: PathReachSpec,
): RpcParameterReach {
  const scope = PATH_SCOPES[spec.scope];
  return {
    method,
    parameter,
    kind: "path",
    detail: spec.detail ?? scope.description,
    source: spec.source ?? scope.source,
    access: spec.access,
    scope: spec.scope,
  };
}

/**
 * A selector parameter.
 *
 * @param method - The runtime method name.
 * @param parameter - The parameter's property path.
 * @param spec - Where it points, with its detail and source.
 * @returns The row.
 */
export function selectorReach(
  method: string,
  parameter: string,
  spec: ReachNote & { readonly selector: SelectorReach },
): RpcParameterReach {
  return { method, parameter, kind: "selector", ...spec };
}

/**
 * A secret, command or switch parameter.
 *
 * @param method - The runtime method name.
 * @param parameter - The parameter's property path.
 * @param spec - Its kind, detail and source; for a switch the class it raises the method to, and for
 *   a secret that only says who the caller is, `callerOnly`.
 * @returns The row.
 */
export function valueReach(
  method: string,
  parameter: string,
  spec: ReachNote & {
    readonly kind: "secret" | "command" | "switch";
    readonly raisesTo?: OperationClass;
    readonly callerOnly?: true;
  },
): RpcParameterReach {
  return { method, parameter, ...spec };
}

/**
 * A parameter that says who the caller is.
 *
 * @param method - The runtime method name.
 * @param parameter - The parameter's property path.
 * @param note - What naming another identity lets the call do, and where Orca reads it.
 * @returns The row.
 */
export function callerReach(method: string, parameter: string, note: ReachNote): RpcParameterReach {
  return { method, parameter, kind: "caller", ...note };
}
