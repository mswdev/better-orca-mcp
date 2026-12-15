/**
 * Stub terminal agent for the integration harness. Orca starts it as `claude` in a terminal of the
 * harness's server container, and nowhere else: it posts to that container's own hook endpoint.
 * It is no model and no account. It plays just enough of Claude Code for Orca to treat it as a
 * live terminal agent:
 *
 * - it reports status through Orca's agent hook endpoint, which feeds `agent list`, `worktree ps`
 *   and the `orcaSessionId`;
 * - it reports status in its own terminal (an idle or working title, and OSC 7501), which is the
 *   separate record Orca's mail delivery reads;
 * - it writes a Claude-style transcript, which `agent read` and session search read;
 * - it prints every byte typed into it as one line of base64 in short groups, so a test reads the
 *   exact input through `terminal read`, and no screen heuristic of Orca's ever sees that text.
 *
 * One directive prints text on the screen as it is: the redaction tests use it to put a fake
 * pairing link on a real Orca screen.
 *
 * Behaviour switches are words inside a prompt; see `DIRECTIVES` below. Run by Node with type
 * stripping, so this file uses only erasable TypeScript and imports only `node:` modules.
 */
import { randomUUID } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { join } from "node:path";

/**
 * The harness server image's sentinel (`integration/Dockerfile`, server stage): a variable and a
 * file, both required. Checked first, before any hook variable is read and before any network
 * call or file write, because outside that container the hook variables can name a real Orca.
 */
const SERVER_SENTINEL_ENV = "BETTER_ORCA_MCP_HARNESS_SERVER";
const SERVER_SENTINEL_FILE = "/etc/better-orca-mcp-harness-server";
/** Exit status when the stub refuses to run. */
const REFUSED_EXIT_CODE = 3;

/** Exits at once, with one plain line, unless this is the harness server container. */
function refuseOutsideHarnessServer(): void {
  if (process.env[SERVER_SENTINEL_ENV] === "1" && existsSync(SERVER_SENTINEL_FILE)) {
    return;
  }
  process.stderr.write(
    "stub agent: refusing to run outside the integration harness server container\n",
  );
  process.exit(REFUSED_EXIT_CODE);
}

refuseOutsideHarnessServer();

/** Prompt words that change the next turn. Anything else gets an immediate reply. */
const DIRECTIVES = {
  /** Ask for a tool permission and wait; the next input of any kind answers it. */
  permission: "stub:permission",
  /** Ask the person a question and wait; the next input of any kind answers it. */
  question: "stub:question",
  /** Stay working; the next input of any kind ends the turn. */
  busy: "stub:busy",
  /** End the turn as a failure. */
  fail: "stub:fail",
  /** End the session and exit with status 0. */
  exit: "stub:exit",
  /** Print the rest of the prompt on the screen as it is, then end the turn. */
  show: "stub:show",
} as const;

/** Lines this stub prints start with this, so tests can tell them from anything else. */
const OUTPUT_PREFIX = "[stub-agent]";
/**
 * Goes in front of every record's text before it is encoded, so a record that starts with `~`
 * reads back whole. Kept equal to `STUB_RECORD_GUARD` in `src/test-support/agents/stub-records.ts`.
 */
const RECORD_GUARD = "~";
/**
 * A record's base64 is printed in groups of this many characters, joined by
 * {@link RECORD_GROUP_SEPARATOR}. The shared redactor, which a test's own CLI reads run through,
 * never judges a run of base64 shorter than 12 characters (`src/redaction/encoded-pieces.ts`), so
 * a record can never read as a piece of a pairing code, whatever text it holds. Kept equal to the
 * constants of the same names in `src/test-support/agents/stub-records.ts`.
 */
const RECORD_GROUP_LENGTH = 8;
/** Joins a record's groups: a character no base64 run holds, which no redaction rule joins across. */
const RECORD_GROUP_SEPARATOR = ".";
/** One group of a record's base64. */
const RECORD_GROUP = new RegExp(`.{1,${RECORD_GROUP_LENGTH}}`, "g");
/** Orca's hook endpoint for Claude (`src/shared/agent-hook-listener/source-routing.ts`). */
const HOOK_PATH = "/hook/claude";
const HOOK_HOST = "127.0.0.1";
/** Orca refuses a hook that takes longer; Claude's own hook script uses 1.5 seconds. */
const HOOK_TIMEOUT_MS = 1_500;
/** Packs the six hook metadata fields (`src/shared/agent-hook-listener/hook-envelope.ts`). */
const HOOK_METADATA_SEPARATOR = "\x1f";
const ESCAPE = "\x1b";
const BELL = "\x07";
const STRING_TERMINATOR = `${ESCAPE}\\`;
/** Bracketed-paste markers Orca may wrap typed text in. */
const PASTE_MARKERS = [`${ESCAPE}[200~`, `${ESCAPE}[201~`];
const ENTER = "\r";
/**
 * Shows the cursor. Claude shows it once its composer has redrawn typed input, and Orca waits for
 * it (then a quiet spell) before pressing Enter on a pasted prompt, up to an 8 s cap
 * (`CLAUDE_AGENT_PROMPT_RENDER_MARKER` in `src/main/runtime/terminal/input/terminal-agent-prompt-render.ts`).
 */
const SHOW_CURSOR = `${ESCAPE}[?25h`;

/** Removes bracketed-paste markers, which are framing, not prompt text. */
function withoutPasteMarkers(text: string): string {
  return PASTE_MARKERS.reduce((current, marker) => current.split(marker).join(""), text);
}
/** Separates Orca's launch flags from the prompt (`argvPromptSeparator` in Orca's agent catalog). */
const PROMPT_SEPARATOR = "--";

/** One of the states this stub can report. */
type StubState = "idle" | "working" | "permission" | "question";

/**
 * Each state's terminal title and OSC 7501 body. Orca reads `✳ ` as idle and a braille spinner
 * glyph as working (`src/shared/agent-status/title/agent-title-status.ts`), and OSC 7501
 * `blocked` as a permission prompt (`src/shared/program-status/activity.ts`).
 */
const TERMINAL_STATUS: Record<StubState, { title: string; programStatus: string }> = {
  idle: { title: "✳ Claude Code", programStatus: "state=idle:app=claude-code" },
  working: { title: "⠋ Claude Code", programStatus: "state=working:app=claude-code" },
  permission: {
    title: "✳ Claude Code",
    programStatus: "state=blocked:app=claude-code:kind=permission",
  },
  question: {
    title: "✳ Claude Code",
    programStatus: "state=blocked:app=claude-code:kind=question",
  },
};

/** What the stub is waiting for before it takes the next prompt. */
type Pending = "none" | "answer" | "end-of-busy-turn";

const session = {
  id: randomUUID(),
  cwd: process.cwd(),
  transcriptPath: "",
  pending: "none" as Pending,
  typed: "",
  exiting: false,
};

/** Turns run one at a time, in arrival order, even while a hook post is in flight. */
let work: Promise<void> = Promise.resolve();

/** Queues one piece of work behind everything already queued. */
function enqueue(task: () => Promise<void>): void {
  work = work.then(task);
}

/** Writes the transcript file before any hook names it, as Claude does. */
function createTranscript(): void {
  // Claude names a project's folder after its path with every other character replaced by `-`.
  const bucket = session.cwd.replace(/[^A-Za-z0-9]/g, "-");
  const directory = join(process.env.HOME ?? "/tmp", ".claude", "projects", bucket);
  mkdirSync(directory, { recursive: true });
  session.transcriptPath = join(directory, `${session.id}.jsonl`);
  writeFileSync(session.transcriptPath, "");
}

/** Appends one user or assistant message in Claude's transcript format. */
function appendTranscript(role: "user" | "assistant", text: string): void {
  const base = {
    type: role,
    uuid: randomUUID(),
    sessionId: session.id,
    cwd: session.cwd,
    timestamp: new Date().toISOString(),
  };
  const message =
    role === "user"
      ? { role, content: text }
      : { role, stop_reason: "end_turn", content: [{ type: "text", text }] };
  appendFileSync(session.transcriptPath, `${JSON.stringify({ ...base, message })}\n`);
}

/** The pane identity Orca put in this terminal's environment, packed the way its hook scripts do. */
function packedHookMetadata(): string {
  const environment = process.env;
  const fields = [
    environment.ORCA_PANE_KEY,
    environment.ORCA_TAB_ID,
    environment.ORCA_AGENT_LAUNCH_TOKEN,
    environment.ORCA_WORKTREE_ID,
    environment.ORCA_AGENT_HOOK_ENV,
    environment.ORCA_AGENT_HOOK_VERSION,
  ];
  return Buffer.from(fields.map((field) => field ?? "").join(HOOK_METADATA_SEPARATOR)).toString(
    "base64",
  );
}

/**
 * Posts one Claude hook event to Orca. The token only ever travels in this request's header; it
 * is never printed. Failures are ignored, as Claude ignores a failing hook.
 */
function postHook(event: string, fields: Record<string, unknown> = {}): Promise<void> {
  const body = JSON.stringify({
    hook_event_name: event,
    session_id: session.id,
    transcript_path: session.transcriptPath,
    cwd: session.cwd,
    ...fields,
  });
  return new Promise((resolve) => {
    const hookRequest = request({
      host: HOOK_HOST,
      port: Number(process.env.ORCA_AGENT_HOOK_PORT),
      path: HOOK_PATH,
      method: "POST",
      timeout: HOOK_TIMEOUT_MS,
      headers: hookHeaders(),
    });
    hookRequest.on("response", (response) => response.resume().on("end", resolve));
    hookRequest.on("error", () => resolve());
    hookRequest.on("timeout", () => hookRequest.destroy());
    hookRequest.end(body);
  });
}

/** Headers of a raw-JSON hook post (`src/main/agent-hooks/installation/scripts/hook-post-command.ts`). */
function hookHeaders(): Record<string, string> {
  return {
    "Content-Type": "application/json",
    "X-Orca-Agent-Hook-Token": process.env.ORCA_AGENT_HOOK_TOKEN ?? "",
    "X-Orca-Agent-Hook-Meta": packedHookMetadata(),
    "X-Orca-Agent-Hook-Meta-Encoding": "base64",
  };
}

/** Shows a state in the terminal itself: the title and an OSC 7501 report. */
function showState(state: StubState): void {
  const status = TERMINAL_STATUS[state];
  const title = `${ESCAPE}]0;${status.title}${BELL}`;
  const programStatus = `${ESCAPE}]7501;${status.programStatus}${STRING_TERMINATOR}`;
  process.stdout.write(`${title}${programStatus}`);
}

/** Prints one record line: a label and the exact text, after the guard, as grouped base64. */
function printRecord(label: string, text: string): void {
  const encoded = Buffer.from(`${RECORD_GUARD}${text}`, "utf8").toString("base64");
  const grouped = (encoded.match(RECORD_GROUP) ?? []).join(RECORD_GROUP_SEPARATOR);
  process.stdout.write(`${OUTPUT_PREFIX} ${label} ${grouped}\r\n`);
}

/** Ends the current turn with a reply, the way Claude's Stop hook reports it. */
async function finishTurn(reply: string): Promise<void> {
  appendTranscript("assistant", reply);
  await postHook("Stop", { last_assistant_message: reply });
  showState("idle");
}

/** Starts a turn for one submitted prompt and handles its directive, if any. */
async function startTurn(prompt: string): Promise<void> {
  printRecord("prompt", prompt);
  appendTranscript("user", prompt);
  showState("working");
  await postHook("UserPromptSubmit", { prompt });
  if (prompt.includes(DIRECTIVES.exit)) {
    await exitSession();
    return;
  }
  if (prompt.includes(DIRECTIVES.permission) || prompt.includes(DIRECTIVES.question)) {
    await askForAnswer(prompt.includes(DIRECTIVES.question) ? "question" : "permission");
    return;
  }
  if (prompt.includes(DIRECTIVES.busy)) {
    session.pending = "end-of-busy-turn";
    return;
  }
  showRawText(prompt);
  await finishTurnFor(prompt);
}

/** Prints what follows the show directive as one line, unencoded, so the terminal wraps it. */
function showRawText(prompt: string): void {
  const at = prompt.indexOf(DIRECTIVES.show);
  if (at >= 0) {
    process.stdout.write(`${prompt.slice(at + DIRECTIVES.show.length).trim()}\r\n`);
  }
}

/** Ends a turn that needed nothing from the person. */
async function finishTurnFor(prompt: string): Promise<void> {
  if (!prompt.includes(DIRECTIVES.fail)) {
    await finishTurn(`Stub reply: ${prompt}`);
    return;
  }
  const reply = "Stub turn failed on purpose.";
  appendTranscript("assistant", reply);
  await postHook("StopFailure", { error: "unknown", last_assistant_message: reply });
  showState("idle");
}

/**
 * Waits on the person. A permission is reported the way Claude's PermissionRequest hook does; a
 * question the way Claude's AskUserQuestion tool does (a PreToolUse for that tool).
 */
async function askForAnswer(kind: "permission" | "question"): Promise<void> {
  session.pending = "answer";
  showState(kind);
  if (kind === "permission") {
    await postHook("PermissionRequest", {
      tool_name: "Bash",
      tool_input: { command: "touch stub-agent-file" },
    });
    return;
  }
  await postHook("PreToolUse", {
    tool_name: "AskUserQuestion",
    tool_use_id: `toolu_${randomUUID().replace(/-/g, "")}`,
    tool_input: { questions: [{ question: "Which option?", options: [{ label: "A" }] }] },
  });
}

/** Handles one chunk of terminal input: records it, then answers, ends a turn or submits. */
async function receiveInput(chunk: Buffer): Promise<void> {
  const text = chunk.toString("utf8");
  printRecord("typed", text);
  process.stdout.write(SHOW_CURSOR);
  if (session.pending === "answer") {
    session.pending = "none";
    await finishTurn("Stub answered: the person replied.");
    return;
  }
  if (session.pending === "end-of-busy-turn") {
    // Like Claude Code, input typed during a turn is kept and submitted when it ends.
    session.pending = "none";
    await finishTurn("Stub busy turn ended.");
  }
  await collectPrompts(text);
}

/** Collects typed text until Enter; each Enter submits what came before it. */
async function collectPrompts(text: string): Promise<void> {
  session.typed += text;
  let enterIndex = session.typed.indexOf(ENTER);
  while (enterIndex >= 0) {
    const prompt = withoutPasteMarkers(session.typed.slice(0, enterIndex)).trim();
    session.typed = session.typed.slice(enterIndex + ENTER.length);
    // An empty Enter submits nothing, as in Claude Code.
    if (prompt.length > 0) {
      await startTurn(prompt);
    }
    enterIndex = session.typed.indexOf(ENTER);
  }
}

/** Reports the end of the session to Orca and exits cleanly. */
async function exitSession(): Promise<void> {
  if (session.exiting) {
    return;
  }
  session.exiting = true;
  await postHook("SessionEnd", { reason: "prompt_input_exit" });
  printRecord("exit", session.id);
  process.exit(0);
}

/** The prompt Orca passed after `--` on the command line, if any. */
function launchPrompt(args: readonly string[]): string {
  const separatorIndex = args.indexOf(PROMPT_SEPARATOR);
  return separatorIndex < 0 ? "" : args.slice(separatorIndex + 1).join(" ");
}

/** Takes terminal input and the signals that end a terminal. */
function listenForInput(): void {
  // Raw mode: no echo and no line editing, as in a real TUI; Orca's typed bytes arrive as sent.
  process.stdin.setRawMode(true);
  process.stdin.on("data", (chunk: Buffer) => enqueue(() => receiveInput(chunk)));
  process.stdin.on("end", () => void exitSession());
  process.on("SIGHUP", () => void exitSession());
  process.on("SIGTERM", () => void exitSession());
}

async function main(): Promise<void> {
  if (!process.stdin.isTTY) {
    process.stderr.write("the stub terminal agent needs a terminal\n");
    process.exit(2);
  }
  createTranscript();
  printRecord("ready", session.id);
  await postHook("SessionStart", { source: "startup" });
  showState("idle");
  const prompt = launchPrompt(process.argv.slice(2));
  if (prompt) {
    enqueue(() => startTurn(prompt));
  }
  listenForInput();
}

void main();
