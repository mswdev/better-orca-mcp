import {
  callerReach,
  pathReach,
  type RpcParameterReach,
  selectorReach,
  valueReach,
} from "../reach-row.js";

/** The method every row here belongs to. */
const APPLY = "layout.apply";

/** Where an editor tab's file record is declared: its path, environment and SSH target. */
const EDITOR_FILE_RECORD =
  "src/shared/rpc-contract/workspace-layout/workspace-layout-editor-file-params.ts:6-16";

/** Where a sleep command's records are declared, with how each pane's agent resumes. */
const SLEEP_RECORD =
  "src/shared/workspace-session/workspace-session-sleeping-agents.ts:64-124; src/shared/rpc-contract/workspace-layout/workspace-layout-sleep-wake-params.ts:14-31";

/** Where a woken pane builds its agent's resume from the record. */
const RESUME = "src/main/runtime/terminal/launch/mobile-terminal-startup.ts:66-95";

/** Where a new terminal tab's creation options are declared. */
const TERMINAL_CREATION =
  "src/shared/rpc-contract/workspace-layout/workspace-layout-terminal-tab-params.ts:21-67";

/** The objects that carry an editor file record, by path inside the command. */
const LAYOUT_EDITOR_FILE_PATHS = [
  "command.file",
  "command.view.file",
  "command.tabs[].view.file",
  "command.renames[].record.file",
  "command.renames[].view.file",
  "command.alsoIn[].renames[].record.file",
  "command.alsoIn[].renames[].view.file",
] as const;

/** The places a new terminal's options appear: one tab, or each of a workspace's default tabs. */
const CREATION_PATHS = ["command.creation", "command.tabs[].creation"] as const;

/** The rows for one editor file record: its paths, the environment and the SSH target it names. */
function editorFileRows(prefix: string): RpcParameterReach[] {
  return [
    pathReach(APPLY, `${prefix}.filePath`, {
      access: "read",
      scope: "host",
      detail:
        "a file an editor tab shows; Orca records it in the layout, and each client that shows the tab reads it",
      source: EDITOR_FILE_RECORD,
    }),
    pathReach(APPLY, `${prefix}.relativePath`, {
      access: "read",
      scope: "host",
      detail: "the file's path inside its workspace, recorded with `filePath`",
      source: EDITOR_FILE_RECORD,
    }),
    selectorReach(APPLY, `${prefix}.runtimeEnvironmentId`, {
      selector: "other-machine",
      detail: "a paired runtime environment the file lives on, which clients read it from",
      source: EDITOR_FILE_RECORD,
    }),
    selectorReach(APPLY, `${prefix}.externalSshTargetId`, {
      selector: "other-machine",
      detail: "a saved SSH target the file lives on, which clients read it from",
      source: EDITOR_FILE_RECORD,
    }),
  ];
}

/** The rows for one new terminal's options: the folder it starts in and the shell it runs. */
function creationRows(prefix: string): RpcParameterReach[] {
  return [
    pathReach(APPLY, `${prefix}.startupCwd`, {
      access: "run-in",
      scope: "host",
      detail: "the folder a new terminal's shell starts in",
      source: TERMINAL_CREATION,
    }),
    valueReach(APPLY, `${prefix}.shellOverride`, {
      kind: "command",
      detail: "the shell program a new terminal runs in place of the default",
      source: TERMINAL_CREATION,
    }),
  ];
}

/** The rows for a sleep command's records: what a woken pane runs, where, and which terminal it was. */
const SLEEP_RECORD_ROWS: readonly RpcParameterReach[] = [
  valueReach(APPLY, "command.records[].launchConfig.agentCommand", {
    kind: "command",
    detail: "the agent command a woken pane runs to resume its agent",
    source: `${SLEEP_RECORD}; ${RESUME}`,
  }),
  valueReach(APPLY, "command.records[].launchConfig.agentArgs", {
    kind: "command",
    detail: "arguments for the command a woken pane runs",
    source: `${SLEEP_RECORD}; ${RESUME}`,
  }),
  valueReach(APPLY, "command.records[].launchConfig.agentEnv", {
    kind: "secret",
    detail: "environment variables for the resumed agent; they can carry credentials",
    source: `${SLEEP_RECORD}; ${RESUME}`,
  }),
  pathReach(APPLY, "command.records[].launchConfig.ompResumeFilePath", {
    access: "read",
    scope: "host",
    detail: "a file the resumed agent resumes from",
    source: `${SLEEP_RECORD}; ${RESUME}`,
  }),
  pathReach(APPLY, "command.records[].providerSession.cwd", {
    access: "run-in",
    scope: "host",
    detail: "the folder the agent's recorded session belongs to, which its resume uses",
    source: `${SLEEP_RECORD}; ${RESUME}`,
  }),
  pathReach(APPLY, "command.records[].providerSession.transcriptPath", {
    access: "read",
    scope: "host",
    detail: "the transcript an agent resumes from",
    source: `${SLEEP_RECORD}; ${RESUME}`,
  }),
  callerReach(APPLY, "command.records[].terminalHandle", {
    detail:
      "the terminal a sleeping record stands for: messages to that handle are routed to the record's pane and wake it",
    source: `${SLEEP_RECORD}; src/main/runtime/orchestration/mailbox/routing/sleeping-mail-record-index.ts:205-226`,
  }),
  selectorReach(APPLY, "command.records[].paneKey", {
    selector: "record",
    detail: "a pane of the command's own tab that the record belongs to",
    source: SLEEP_RECORD,
  }),
];

/** Where `layout.reopenHeldPanes` finds each held pane it starts. */
const REOPEN_HELD =
  "src/main/runtime/rpc/methods/workspace-layout/workspace-layout.ts:151-158; src/main/runtime/session-lifecycle/projection/restored-pane-materialize.ts:193-203";

/** What the parameters of the runtime's workspace layout methods reach. */
export const RPC_LAYOUT_PARAMETER_REACH: readonly RpcParameterReach[] = [
  ...LAYOUT_EDITOR_FILE_PATHS.flatMap(editorFileRows),
  ...CREATION_PATHS.flatMap(creationRows),
  ...SLEEP_RECORD_ROWS,
  pathReach(APPLY, "command.windowDetach.startupCwd", {
    access: "run-in",
    scope: "host",
    detail: "the folder a pane moved to a new tab starts its new shell in",
    source:
      "src/shared/rpc-contract/workspace-layout/workspace-layout-pane-commands.ts:128-140; src/main/runtime/terminal/layout/runtime-layout-apply.ts:105-118",
  }),
  selectorReach(APPLY, "command.paneKey", {
    selector: "record",
    detail: "a pane of the command's own tab to start or restart",
    source: "src/shared/rpc-contract/workspace-layout/workspace-layout-sleep-wake-params.ts:47-58",
  }),
  selectorReach(APPLY, "command.paneKeys", {
    selector: "record",
    detail: "panes of the command's own tab to put to sleep or wake",
    source: "src/shared/rpc-contract/workspace-layout/workspace-layout-sleep-wake-params.ts:9-44",
  }),
  selectorReach("layout.reopenHeldPanes", "panes[].tabId", {
    selector: "record",
    detail: "a tab of the workspace `panes[].worktreeId` names, whose held pane to start",
    source: REOPEN_HELD,
  }),
  selectorReach("layout.reopenHeldPanes", "panes[].leafId", {
    selector: "record",
    detail: "the held pane, in that tab, to start",
    source: REOPEN_HELD,
  }),
  selectorReach(APPLY, "command.sessionId", {
    selector: "record",
    detail: "the chat an agent chat tab shows",
    source: "src/shared/rpc-contract/workspace-layout/workspace-layout-params.ts:96-108",
  }),
];
