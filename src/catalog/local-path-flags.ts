/**
 * Flags whose value the Orca CLI process itself opens as a path on its own machine, to read the
 * file or to write it, whatever target the call names. On a paired target such a flag reaches the
 * disk of the machine running this server, not the target's.
 *
 * Found by a sweep of every command's handler at the pinned commit (`orca-pin.json`): every call,
 * reachable from the handler, to Node's file system modules and to Orca's caller-path helpers
 * (`readTextOrFileFlag`, `resolveCallerFilePath`, `localFile`, `attachedFile`, `saveDownload` and
 * their wrappers in `src/cli/**`), traced back to the flag that names the path. Paths the CLI only
 * resolves and hands to the target's runtime (`resolveRepoPathArgument`, `resolveHostPluginPath`),
 * paths it only checks for existence when the target is this machine, and fixed temporary files
 * are not listed. A command reaches a flag as a positional too: Orca maps positionals to flags.
 *
 * The policy gate refuses every row over HTTP and on a paired target, and raises a call that uses
 * one to at least `exec` over stdio on the `local` target. The backend refuses every row on a paired
 * target as well (`command-pinning.ts`).
 *
 * Every row's `source` is relative to the Orca repository.
 */

/** Whether the CLI reads the file a flag names or writes it. */
export type LocalPathDirection = "read" | "write";

/** One flag the CLI opens as a path on its own machine. */
export interface LocalPathFlag {
  /** The canonical command path, such as `gmail read`. */
  readonly command: string;
  /** The flag, without `--`. */
  readonly flag: string;
  /** Whether the CLI reads or writes the file. */
  readonly direction: LocalPathDirection;
  /** Where the handler uses it, at the pinned commit. */
  readonly source: string;
}

/** The flag name the backend's paired-target file pin refuses. */
const PINNED_FILE_FLAG = "file";
/** The flag name suffix the backend's paired-target file pin refuses. */
const PINNED_FILE_FLAG_SUFFIX = "-file";

/** A row for a flag the CLI reads. */
function read(command: string, flag: string, source: string): LocalPathFlag {
  return { command, flag, direction: "read", source };
}

/** A row for a flag the CLI writes. */
function write(command: string, flag: string, source: string): LocalPathFlag {
  return { command, flag, direction: "write", source };
}

/** Every local-path flag at the pin, by command, then by flag. */
export const LOCAL_PATH_FLAGS: readonly LocalPathFlag[] = [
  read(
    "artifacts share",
    "file",
    "src/cli/artifacts/artifacts.ts:106; src/shared/artifacts/artifact-file-read.ts",
  ),
  read(
    "artifacts update",
    "file",
    "src/cli/artifacts/artifacts.ts:106; src/shared/artifacts/artifact-file-read.ts",
  ),
  read("bot import done", "file", "src/cli/bots/bot-import.ts:32"),
  read("bot import plan", "file", "src/cli/bots/bot-import.ts:32"),
  read("bot import read", "path", "src/cli/bots/bot-import.ts:131"),
  read(
    "bot item add",
    "description-file",
    "src/cli/bots/bot-items.ts; src/cli/arguments/command-body-input.ts:42",
  ),
  read(
    "bot item add",
    "done-means-file",
    "src/cli/bots/bot-items.ts; src/cli/arguments/command-body-input.ts:42",
  ),
  read(
    "bot item cancel",
    "reason-file",
    "src/cli/bots/bot-items.ts; src/cli/arguments/command-body-input.ts:42",
  ),
  read(
    "bot item comment",
    "text-file",
    "src/cli/bots/bot-items.ts; src/cli/arguments/command-body-input.ts:42",
  ),
  read(
    "bot item done",
    "note-file",
    "src/cli/bots/bot-items.ts; src/cli/arguments/command-body-input.ts:42",
  ),
  read(
    "bot item done",
    "reason-file",
    "src/cli/bots/bot-items.ts; src/cli/arguments/command-body-input.ts:42",
  ),
  read(
    "bot item reassign",
    "note-file",
    "src/cli/bots/bot-items.ts; src/cli/arguments/command-body-input.ts:42",
  ),
  read(
    "bot item set",
    "comment-file",
    "src/cli/bots/bot-items.ts; src/cli/arguments/command-body-input.ts:42",
  ),
  read(
    "bot item set",
    "description-file",
    "src/cli/bots/bot-items.ts; src/cli/arguments/command-body-input.ts:42",
  ),
  read(
    "bot item set",
    "done-means-file",
    "src/cli/bots/bot-items.ts; src/cli/arguments/command-body-input.ts:42",
  ),
  read(
    "bot item set",
    "note-file",
    "src/cli/bots/bot-items.ts; src/cli/arguments/command-body-input.ts:42",
  ),
  read(
    "bot item set",
    "reason-file",
    "src/cli/bots/bot-items.ts; src/cli/arguments/command-body-input.ts:42",
  ),
  read(
    "bot reply",
    "card-file",
    "src/cli/bots/bot-reply-card.ts:27; src/cli/slack/slack-card-file.ts:162",
  ),
  read(
    "bot reply",
    "file",
    "src/cli/bots/bot-reply.ts:215; src/cli/slack/slack-action-files.ts:41",
  ),
  read("bot reply", "text-file", "src/cli/slack/slack-action-args.ts:37"),
  read(
    "calendar create",
    "body-file",
    "src/cli/google/google-write.ts; src/cli/arguments/command-body-input.ts:42",
  ),
  read(
    "calendar update",
    "body-file",
    "src/cli/google/google-write.ts; src/cli/arguments/command-body-input.ts:42",
  ),
  read(
    "docs append",
    "body-file",
    "src/cli/google/google-files.ts; src/cli/arguments/command-body-input.ts:42",
  ),
  read(
    "docs comment",
    "body-file",
    "src/cli/google/google-files.ts; src/cli/arguments/command-body-input.ts:42",
  ),
  read(
    "docs create",
    "body-file",
    "src/cli/google/google-files.ts; src/cli/arguments/command-body-input.ts:42",
  ),
  read(
    "docs replace",
    "pairs-file",
    "src/cli/google/google-files.ts; src/cli/arguments/command-body-input.ts:42",
  ),
  write(
    "drive read",
    "download",
    "src/cli/google/google-files.ts:139; src/cli/slack/slack-action-files.ts:163 (into the working folder when --out is absent)",
  ),
  write(
    "drive read",
    "out",
    "src/cli/google/google-files.ts:147; src/cli/slack/slack-action-files.ts:163",
  ),
  read(
    "drive upload",
    "path",
    "src/cli/google/google-files.ts:169; src/cli/slack/slack-action-files.ts:268",
  ),
  read(
    "gmail draft",
    "attach",
    "src/cli/google/google-write.ts:113; src/cli/slack/slack-action-files.ts:268",
  ),
  read(
    "gmail draft",
    "body-file",
    "src/cli/google/google-write.ts:105; src/cli/arguments/command-body-input.ts:42",
  ),
  write(
    "gmail read",
    "download",
    "src/cli/google/google-read.ts:45; src/cli/slack/slack-action-files.ts:163 (into the working folder when --out is absent)",
  ),
  write(
    "gmail read",
    "out",
    "src/cli/google/google-read.ts:54; src/cli/slack/slack-action-files.ts:163",
  ),
  write("google client export", "out", "src/cli/google/google.ts:214"),
  read("google client import", "file", "src/cli/google/google.ts:197"),
  read("jira comment add", "body-file", "src/cli/arguments/command-body-input.ts:42"),
  read("jira create", "body-file", "src/cli/arguments/command-body-input.ts:42"),
  read("linear comment add", "body-file", "src/cli/arguments/command-body-input.ts:42"),
  read("linear comment edit", "body-file", "src/cli/arguments/command-body-input.ts:42"),
  read("linear create", "body-file", "src/cli/arguments/command-body-input.ts:42"),
  read("linear save-issue", "body-file", "src/cli/arguments/command-body-input.ts:42"),
  read(
    "orchestration reply",
    "body-file",
    "src/cli/orchestration/messages/message-inbox-handlers.ts; src/cli/arguments/command-body-input.ts:42",
  ),
  read(
    "orchestration send",
    "body-file",
    "src/cli/orchestration/messages/message-send-handler.ts; src/cli/arguments/command-body-input.ts:42",
  ),
  read(
    "orchestration task-create",
    "spec-file",
    "src/cli/orchestration/tasks/task-handlers.ts; src/cli/arguments/command-body-input.ts:42",
  ),
  read(
    "orchestration task-update",
    "note-file",
    "src/cli/orchestration/tasks/task-handlers.ts; src/cli/arguments/command-body-input.ts:42",
  ),
  read(
    "orchestration worker-start",
    "spec-file",
    "src/cli/orchestration/workers/worker-launch-handler.ts; src/cli/arguments/command-body-input.ts:42",
  ),
  read("plugin check", "dir", "src/cli/plugins/authoring/plugin-authoring.ts:176"),
  write("plugin create", "dir", "src/cli/plugins/authoring/plugin-authoring.ts:83"),
  write(
    "plugin dev watch",
    "shot",
    "src/cli/plugins/dev-watch/plugin-dev-watch.ts:128; src/cli/plugins/view/plugin-view.ts:83",
  ),
  read("plugin inspect", "path", "src/cli/plugins/authoring/plugin-authoring.ts:222"),
  read("plugin release-entry", "path", "src/cli/plugins/authoring/plugin-authoring.ts:230"),
  write("plugin shot", "out", "src/cli/plugins/view/plugin-view.ts:241"),
  read("plugin test", "dir", "src/cli/plugins/authoring/plugin-authoring.ts:144"),
  write("plugin types", "dir", "src/cli/plugins/authoring/plugin-authoring.ts:123"),
  read("plugin validate", "path", "src/cli/plugins/authoring/plugin-authoring.ts:206"),
  write(
    "serve",
    "data-root",
    "src/cli/runtime/commands/cli-lifecycle-handlers.ts:92 (--reclaim-stale-lock removes a lock there)",
  ),
  read("serve", "project-root", "src/cli/runtime/commands/cli-lifecycle-handlers.ts:110"),
  read(
    "sheets append",
    "values-file",
    "src/cli/google/google-files.ts; src/cli/arguments/command-body-input.ts:42",
  ),
  read(
    "sheets upsert",
    "values-file",
    "src/cli/google/google-files.ts; src/cli/arguments/command-body-input.ts:42",
  ),
  read(
    "sheets write",
    "values-file",
    "src/cli/google/google-files.ts; src/cli/arguments/command-body-input.ts:42",
  ),
  read(
    "slack attach",
    "file",
    "src/cli/slack/slack.ts:107; src/cli/slack/slack-action-files.ts:41",
  ),
  read("slack attach", "text-file", "src/cli/slack/slack-action-args.ts:37"),
  read("slack canvas", "text-file", "src/cli/slack/slack-action-args.ts:37"),
  read("slack edit", "text-file", "src/cli/slack/slack-action-args.ts:37"),
  read(
    "slack post",
    "card-file",
    "src/cli/slack/slack-action-args.ts:168; src/cli/slack/slack-card-file.ts:162",
  ),
  read("slack post", "text-file", "src/cli/slack/slack-action-args.ts:37"),
  write(
    "slack read",
    "download",
    "src/cli/slack/slack.ts:149; src/cli/slack/slack-action-files.ts:163 (into the working folder when --out is absent)",
  ),
  write("slack read", "out", "src/cli/slack/slack.ts:149; src/cli/slack/slack-action-files.ts:163"),
  read("vm env doctor", "path", "src/cli/hosts/vm-env.ts:12"),
  read("vm recipe doctor", "repo-path", "src/cli/hosts/vm.ts:31"),
];

/**
 * True when the backend's name rule refuses the flag on a paired target: `--file` and every
 * `--<name>-file`, on every command, so that a file flag Orca adds after the pin is refused before
 * it is reviewed. Beside that rule, the backend refuses every row of {@link LOCAL_PATH_FLAGS} on a
 * paired target, by flag and by the positional that fills it. A copy of `isFileFlag` in
 * `src/backend/cli/routed/command-pinning.ts`, which the catalog cannot import (it sits below the
 * backend); `local-path-flags.test.ts` keeps the two in step.
 *
 * @param flag - A flag name without `--`.
 * @returns Whether the backend refuses it on a paired target.
 */
export function isBackendPinnedFileFlag(flag: string): boolean {
  return flag === PINNED_FILE_FLAG || flag.endsWith(PINNED_FILE_FLAG_SUFFIX);
}

/**
 * The local-path flags of one command.
 *
 * @param command - A canonical command path.
 * @returns Its rows, possibly none.
 */
export function findLocalPathFlags(command: string): readonly LocalPathFlag[] {
  return LOCAL_PATH_FLAGS.filter((row) => row.command === command);
}
