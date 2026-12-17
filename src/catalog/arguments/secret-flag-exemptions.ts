/**
 * Every runtime method with a parameter the reach table marks `secret` that no CLI flag carries,
 * with why, at the pinned commit (`orca-pin.json`): the other half of the sweep that
 * `secret-flags.ts` describes. A row names the commands whose handlers call the method, and
 * {@link REVIEWED_COMMAND_FLAGS} keeps each reviewed command's flags as the catalog had them, so a
 * flag added at a later pin fails the test beside `secret-flags.ts` until someone reads the row
 * again.
 *
 * Two facts of this server hold several rows: the backend starts Orca's CLI with stdin closed
 * (`src/backend/cli/process-runner.ts`), and with an environment it builds from configuration that
 * keeps no `ORCA_*` variable (`src/backend/cli/child-environment.ts`), so nothing a caller sends
 * reaches the CLI as stdin or as an environment variable.
 *
 * Every row's `source` is relative to the Orca repository.
 */

/** One method whose secret parameters no CLI flag carries. */
export interface SecretWithoutFlag {
  /** The method, such as `google.drive.list`. */
  readonly method: string;
  /** Every parameter of it the reach table marks `secret` that no flag carries. */
  readonly parameters: readonly string[];
  /** The canonical commands whose handlers call it at the pin; empty when none does. */
  readonly commands: readonly string[];
  /** Why no flag carries the value, in one line. */
  readonly reason: string;
  /** The Orca source the reason was checked against, at the pinned commit. */
  readonly source: string;
}

/** Why a group of rows has no flag, and where that was checked. */
interface Why {
  readonly reason: string;
  readonly source: string;
}

/** A row for one method. */
function row(
  method: string,
  parameters: readonly string[],
  callers: { readonly commands: readonly string[]; readonly why: Why },
): SecretWithoutFlag {
  return { method, parameters, commands: callers.commands, ...callers.why };
}

/** The rows of methods that share one parameter and one reason, from each method's callers. */
function rowsOf(
  parameter: string,
  callers: Readonly<Record<string, readonly string[]>>,
  why: Why,
): SecretWithoutFlag[] {
  return Object.entries(callers).map(([method, commands]) =>
    row(method, [parameter], { commands, why }),
  );
}

const BOT_TOKEN_FROM_VARIABLE: Why = {
  reason:
    "The CLI sends a bot's tool token only from ORCA_BOT_TOOLS_TOKEN, an environment variable the backend never passes to it; no flag fills it.",
  source:
    "src/shared/agent-session/lifecycle/launch/agent-session-caller-env.ts:55,87-92; src/cli/google/google-call.ts:15-19; src/cli/google/google.ts:54-57; src/cli/bots/bot-google-setup.ts:25-31; src/cli/mcp/mcp-connect.ts:46,54-59; src/cli/mcp/mcp-exec.ts:63-82",
};

/** The methods that take a bot's tool token, and the commands whose handlers call each. */
const BOT_TOKEN_CALLERS: Readonly<Record<string, readonly string[]>> = {
  "bots.googleSetup.read": ["bot google-setup show"],
  "bots.googleSetup.write": [
    "bot google-setup answer",
    "bot google-setup done",
    "bot google-setup fail",
    "bot google-setup need-user",
    "bot google-setup set",
    "bot google-setup start",
    "bot google-setup step",
  ],
  "google.bot.set": ["google bot"],
  "google.calendar.calendars": ["calendar list"],
  "google.calendar.create": ["calendar create"],
  "google.calendar.delete": ["calendar delete"],
  "google.calendar.get": ["calendar get"],
  "google.calendar.list": ["calendar list"],
  "google.calendar.respond": ["calendar respond"],
  "google.calendar.suggestTime": ["calendar suggest-time"],
  "google.calendar.update": ["calendar update"],
  "google.client.export": ["google client export"],
  "google.contacts.find": ["contacts find"],
  "google.default.set": ["google default"],
  "google.disconnect": ["google disconnect"],
  "google.docs.append": ["docs append"],
  "google.docs.comment": ["docs comment"],
  "google.docs.create": ["docs create"],
  "google.docs.read": ["docs read"],
  "google.docs.replace": ["docs replace"],
  "google.drive.download": ["drive read"],
  "google.drive.list": ["drive list"],
  "google.drive.mkdir": ["drive mkdir"],
  "google.drive.move": ["drive move"],
  "google.drive.read": ["drive read"],
  "google.drive.search": ["drive search"],
  "google.drive.share": ["drive share"],
  "google.drive.upload": ["drive upload"],
  "google.gmail.attachment": ["gmail read"],
  "google.gmail.draft": ["gmail draft"],
  "google.gmail.modify": ["gmail archive", "gmail label", "gmail mark-read"],
  "google.gmail.read": ["gmail read"],
  "google.gmail.search": ["gmail search"],
  "google.gmail.send": ["gmail send"],
  "google.sheets.append": ["sheets append"],
  "google.sheets.create": ["sheets create"],
  "google.sheets.read": ["sheets read"],
  "google.sheets.upsert": ["sheets upsert"],
  "google.sheets.write": ["sheets write"],
  "google.signIn.start": ["google connect"],
  "google.status": ["google default", "google status"],
  "mcpServers.connect": ["mcp connect", "mcp env", "mcp exec"],
};

const CLOUD_TOKEN_FROM_VARIABLE: Why = {
  reason:
    "The CLI sends the Orca cloud token only from ORCA_CLOUD_AUTH_TOKEN, an environment variable the backend never passes to it; no flag fills it.",
  source: "src/cli/artifacts/artifacts.ts:43-46,162-210",
};

/** The artifact methods the CLI calls, and the commands whose handlers call each. */
const CLOUD_TOKEN_CALLERS: Readonly<Record<string, readonly string[]>> = {
  "artifacts.delete": ["artifacts delete"],
  "artifacts.list": ["artifacts list"],
  "artifacts.share": ["artifacts share"],
  "artifacts.unshare": ["artifacts unshare"],
  "artifacts.update": ["artifacts update"],
};

/** Read from stdin, which the backend closes. */
const STDIN_KEY: Why = {
  reason:
    "The CLI reads the key only from stdin, which the backend closes; no flag fills it, so through this server the command stops without one.",
  source:
    "src/cli/arguments/stdin-api-key.ts; src/cli/linear/linear-connect.ts:24-29; src/cli/speech/speech.ts:20-28,57-59",
};

/** Pasted on stdin while a sign-in waits. */
const STDIN_PASTE: Why = {
  reason:
    "The CLI reads the pasted address from stdin while the sign-in waits, which the backend closes; no flag fills it.",
  source: "src/cli/google/google.ts:96-140; src/cli/bots/bot-tools.ts:97-140",
};

const LAUNCH_NOT_SENT: Why = {
  reason:
    "The CLI sends the agent, prompt, session options, surface and target, and never an account environment, a startup environment, an agent environment or a dispatch token: none of those parameters is named under src/cli.",
  source:
    "src/cli/agents/agent-launch-request.ts:41-51,177-184; src/cli/agents/agent-launch.ts:46; src/cli/workspaces/worktree-create-agent-launch.ts:79,96",
};

const NOT_CALLED: Why = {
  reason: "No command of Orca's CLI calls it at the pin: it has no call site under src/cli.",
  source: "src/cli (no call site)",
};

/** Methods no command of the CLI calls, with their secret parameters. */
const UNCALLED_PARAMETERS: Readonly<Record<string, readonly string[]>> = {
  "accounts.antigravityChatApiKeySave": ["apiKey"],
  "accounts.antigravityChatSignInComplete": ["callbackUrl"],
  "accounts.deepseekSaveApiKey": ["apiKey"],
  "accounts.hostSignInSubmitCode": ["code"],
  "accounts.minimaxSaveApiKey": ["apiKey"],
  "accounts.minimaxSaveSessionCookie": ["cookie"],
  "accounts.zcodePlanSaveApiKey": ["apiKey"],
  "agentSession.mcp": ["operation.callbackUrl"],
  "artifacts.getPublishedLink": ["authToken"],
  "artifacts.publish": ["authToken"],
  "bitbucket.connect": ["accessToken", "apiToken"],
  "bots.access.redeem": ["token"],
  "bots.composio.setKey": ["key"],
  "bots.connect.redeem": ["result"],
  "bots.slack.saveGrant": ["refreshToken"],
  "bots.tools.update": ["config.env", "config.headers"],
  "folderWorkspace.create": ["startupEnv", "startupLaunchConfig.agentEnv"],
  "google.bot.connected": ["botToken"],
  "jira.connect": ["apiToken"],
  "layout.apply": ["command.records[].launchConfig.agentEnv"],
  "mcpServers.add": ["config.env", "config.headers"],
  "mcpServers.update": ["config.env", "config.headers"],
  "notifications.registerPush": ["token"],
  "orcaAccount.signIn.complete": ["code"],
  "pairing.exchangeTicket": ["deviceToken"],
  "project.setSecretBinding": ["literalValue"],
  "project.update": ["updates.config.secretConnectors.onepassword"],
  "session.tabs.createTerminal": ["env", "launchConfig.agentEnv", "launchToken"],
  "terminal.createAgentSession": ["accountEnv"],
  "terminal.ensureAgentSession": ["accountEnv"],
  "ui.set": ["browserKagiSessionLink"],
  "webhooks.secret": ["secret"],
};

/** The launch parameters `agent.launch` and its replay mark `secret`. */
const LAUNCH_PARAMETERS = [
  "accountEnv",
  "target.create.automationProvenanceRequest.dispatchToken",
  "target.create.startupEnv",
  "target.create.startupLaunchConfig.agentEnv",
];

/** Rows that each have a reason of their own. */
const SINGLE_ROWS: readonly SecretWithoutFlag[] = [
  row("agent.launch", LAUNCH_PARAMETERS, {
    commands: ["agent launch", "worktree create"],
    why: LAUNCH_NOT_SENT,
  }),
  row("agent.launchReplay", LAUNCH_PARAMETERS, {
    commands: ["agent launch", "worktree create"],
    why: LAUNCH_NOT_SENT,
  }),
  row("agentSession.toolCaller", ["token"], {
    commands: [],
    why: {
      reason:
        "Before dispatching any command the CLI trades a session tool token it reads from ORCA_AGENT_SESSION_TOOL_TOKEN or a shared tool process's published session, never from a flag; the backend passes neither variable.",
      source: "src/cli/cli-main.ts:121-128; src/cli/runtime/session-tool-caller.ts:206-230",
    },
  }),
  row("agentTeams.prepareLaunch", ["env", "prepareAuth"], {
    commands: ["claude-teams"],
    why: {
      reason:
        "The CLI sends its own process environment and a fixed true; the backend builds that environment from configuration, and refuses claude-teams, a pre-parser entry point.",
      source: "src/cli/cli-main.ts:71-77; src/cli/runtime/commands/cli-lifecycle-handlers.ts:53-74",
    },
  }),
  row("agentTeams.tmuxCompat", ["token"], {
    commands: [],
    why: {
      reason:
        "Called only by the agent-teams-tmux entry point, which the backend refuses, with the token from ORCA_AGENT_TEAMS_TOKEN, which it never passes.",
      source: "src/cli/cli-main.ts:66-69,278-290",
    },
  }),
  row("bots.tools.add", ["config.env", "config.headers"], {
    commands: ["bot tools add"],
    why: {
      reason: "The CLI sends only the tool's source and name; no flag fills its configuration.",
      source: "src/cli/bots/bot-tools.ts:206-212",
    },
  }),
  row("bots.tools.signIn.finish", ["query"], { commands: ["bot tools connect"], why: STDIN_PASTE }),
  row("google.client.import", ["botToken", "file"], {
    commands: ["google client import"],
    why: {
      reason:
        "The token comes only from ORCA_BOT_TOOLS_TOKEN, which the backend never passes; --file names a path the CLI reads and sends the text of, so the flag holds a path, not the secret.",
      source:
        "src/cli/google/google.ts:54-57,195-207; src/shared/agent-session/lifecycle/launch/agent-session-caller-env.ts:87-92",
    },
  }),
  row("google.finishSignIn", ["address"], { commands: ["google connect"], why: STDIN_PASTE }),
  row("linear.connect", ["apiKey"], { commands: ["linear connect"], why: STDIN_KEY }),
  row("settings.update", ["agentDefaultEnv"], {
    commands: ["agent hooks off", "agent hooks on", "host name"],
    why: {
      reason:
        "The CLI sends only agentStatusHooksEnabled or machineName; no flag fills the agents' default environment.",
      source: "src/cli/agents/agent-hooks.ts:120-133; src/cli/hosts/environment.ts:33-48",
    },
  }),
  row("speech.openAiKey.set", ["apiKey"], {
    commands: ["speech openai-key set"],
    why: STDIN_KEY,
  }),
  row("terminal.create", ["env", "launchConfig.agentEnv", "launchToken"], {
    commands: ["terminal create"],
    why: {
      reason:
        "The CLI sends the worktree, command, shell, title and focus; never an environment, a launch configuration or a launch token.",
      source: "src/cli/terminals/terminal.ts:171-226",
    },
  }),
  row("terminal.split", ["env"], {
    commands: ["terminal split"],
    why: {
      reason:
        "The CLI sends the terminal, direction, command, retry id and keep-open; never an environment.",
      source: "src/cli/terminals/terminal.ts:231-276",
    },
  }),
  row(
    "worktree.create",
    ["automationProvenanceRequest.dispatchToken", "startupEnv", "startupLaunchConfig.agentEnv"],
    {
      commands: ["worktree create"],
      why: {
        reason:
          "The CLI never sends a dispatch token, a startup environment or an agent environment: none of those parameters is named under src/cli.",
        source:
          "src/cli/workspaces/worktree.ts:109; src/cli/workspaces/worktree-create-idempotency.ts:109; src/cli/workspaces/worktree-create-agent-launch.ts:79",
      },
    },
  ),
];

/** Every method whose secret parameters no CLI flag carries, by method. */
export const SECRETS_WITHOUT_FLAGS: readonly SecretWithoutFlag[] = [
  ...rowsOf("botToken", BOT_TOKEN_CALLERS, BOT_TOKEN_FROM_VARIABLE),
  ...rowsOf("authToken", CLOUD_TOKEN_CALLERS, CLOUD_TOKEN_FROM_VARIABLE),
  ...Object.entries(UNCALLED_PARAMETERS).map(([method, parameters]) =>
    row(method, parameters, { commands: [], why: NOT_CALLED }),
  ),
  ...SINGLE_ROWS,
].sort((left, right) => left.method.localeCompare(right.method));

/**
 * The flags of every command a row here or in `SECRET_FLAGS` names, as the pinned catalog lists
 * them, by canonical command. A command whose flags change at a later pin fails the test until
 * someone reads its rows again and records the new list.
 */
export const REVIEWED_COMMAND_FLAGS: Readonly<Record<string, readonly string[]>> = {
  "account add": ["agent", "answer", "integration", "label", "method"],
  "agent hooks off": [],
  "agent hooks on": [],
  "agent launch": [
    "agent",
    "effort",
    "focus",
    "model",
    "prompt",
    "retry-launch",
    "surface",
    "worktree",
  ],
  "artifacts delete": ["api-url", "id"],
  "artifacts list": ["api-url", "cursor"],
  "artifacts share": ["api-url", "file"],
  "artifacts unshare": ["api-url", "file"],
  "artifacts update": ["api-url", "file"],
  "bot google-setup answer": ["card", "values"],
  "bot google-setup done": [],
  "bot google-setup fail": ["error"],
  "bot google-setup need-user": ["note", "step"],
  "bot google-setup set": ["account", "accounts", "kind", "page", "project", "services"],
  "bot google-setup show": [],
  "bot google-setup start": ["mode", "new-app", "page"],
  "bot google-setup step": ["note", "status", "step"],
  "bot tools add": ["bot", "name", "source"],
  "bot tools connect": ["bot", "finish", "name"],
  "calendar create": [
    "account",
    "all-day",
    "body",
    "body-file",
    "calendar",
    "duration",
    "end",
    "meet",
    "no-notify",
    "repeat",
    "start",
    "title",
    "tz",
    "where",
    "with",
  ],
  "calendar delete": ["account", "calendar", "no-notify", "ref", "series"],
  "calendar get": ["account", "calendar", "ref"],
  "calendar list": ["account", "calendar", "calendars", "from", "page", "to"],
  "calendar respond": ["account", "answer", "calendar", "ref", "series"],
  "calendar suggest-time": ["account", "duration", "from", "hours", "to", "with"],
  "calendar update": [
    "account",
    "body",
    "body-file",
    "calendar",
    "duration",
    "end",
    "meet",
    "no-notify",
    "ref",
    "series",
    "start",
    "title",
    "tz",
    "where",
    "with",
    "without",
  ],
  "claude-teams": [],
  "contacts find": ["account", "query"],
  "cookie set": [
    "domain",
    "expires",
    "httpOnly",
    "name",
    "page",
    "path",
    "sameSite",
    "secure",
    "value",
    "worktree",
  ],
  "docs append": ["account", "body", "body-file", "ref"],
  "docs comment": ["account", "body", "body-file", "on", "ref"],
  "docs create": ["account", "body", "body-file", "folder", "title"],
  "docs read": ["account", "offset", "ref"],
  "docs replace": ["account", "all", "match-case", "new", "old", "pairs-file", "ref", "suggest"],
  "drive list": ["account", "folder", "limit", "page"],
  "drive mkdir": ["account", "in", "name"],
  "drive move": ["account", "folder", "ref"],
  "drive read": ["account", "download", "offset", "out", "ref"],
  "drive search": ["account", "in", "limit", "page", "query"],
  "drive share": ["account", "no-notify", "ref", "role", "with"],
  "drive upload": ["account", "convert", "folder", "path"],
  "gmail archive": ["account", "ref"],
  "gmail draft": [
    "account",
    "attach",
    "bcc",
    "body",
    "body-file",
    "cc",
    "draft",
    "forward",
    "reply-all",
    "reply-to",
    "subject",
    "to",
  ],
  "gmail label": ["account", "add", "ref", "remove"],
  "gmail mark-read": ["account", "ref"],
  "gmail read": ["account", "download", "offset", "out", "ref"],
  "gmail search": ["account", "limit", "page", "query"],
  "gmail send": ["account", "ref"],
  "google bot": ["accounts", "bot", "off", "on"],
  "google client export": ["out"],
  "google client import": ["file"],
  "google connect": ["account", "services"],
  "google default": ["account"],
  "google disconnect": ["account", "revoke"],
  "google status": ["check"],
  "host name": ["name"],
  "linear connect": [],
  "mcp connect": ["agent", "id", "outside-workspace", "workspace"],
  "mcp env": ["agent", "id", "outside-workspace", "workspace"],
  "mcp exec": ["agent", "id", "outside-workspace", "workspace"],
  "set credentials": ["page", "pass", "user", "worktree"],
  "set headers": ["headers", "page", "worktree"],
  "sheets append": ["account", "formulas", "ref", "tab", "values", "values-file"],
  "sheets create": ["account", "title"],
  "sheets read": ["account", "range", "ref", "tab"],
  "sheets upsert": ["account", "formulas", "key", "ref", "tab", "values", "values-file"],
  "sheets write": ["account", "formulas", "range", "ref", "tab", "values", "values-file"],
  "speech openai-key set": [],
  "storage local set": ["expect-url", "key", "page", "value", "worktree"],
  "storage session set": ["expect-url", "key", "page", "value", "worktree"],
  "terminal create": ["command", "focus", "keep-open", "shell", "title", "worktree"],
  "terminal split": ["command", "direction", "keep-open", "retry-split", "terminal"],
  "worktree create": [
    "activate",
    "agent",
    "base-branch",
    "branch",
    "comment",
    "effort",
    "gitlab-issue",
    "gitlab-mr",
    "host",
    "issue",
    "linear-issue",
    "model",
    "name",
    "no-parent",
    "parent-environment",
    "parent-worktree",
    "pr",
    "project",
    "project-host-setup",
    "prompt",
    "reference",
    "reference-site",
    "repo",
    "retry-launch",
    "retry-request",
    "run-hooks",
    "setup",
    "surface",
  ],
};
