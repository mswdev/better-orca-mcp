/**
 * Stub chat agent for the integration harness. Orca's chat host starts it as `claude` in the
 * harness's server container, and nowhere else, speaking Claude Code's stream-json protocol over
 * standard input and output: newline-delimited JSON frames, with `control_request` and
 * `control_response` frames in both directions. It is no model and no account; each turn answers
 * at once unless the prompt holds a behaviour switch (see `DIRECTIVES`).
 *
 * The frame shapes follow what Orca's own packaged-server chat test scripts
 * (`src/main/orcad/testing/structured-chat/orcad-structured-chat-scenario.ts`) and what Orca reads
 * from a model listing (`src/main/claude/structured/launch/claude-structured-model-catalog.ts`).
 * Run by Node with type stripping, so this file uses only erasable TypeScript and `node:` imports.
 */
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { createInterface } from "node:readline";

/**
 * The harness server image's sentinel (`integration/Dockerfile`, server stage): a variable and a
 * file, both required. Checked first, before the stub reads its input or writes anything: it
 * belongs to the harness container only, where its terminal sibling posts to Orca's hooks.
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

/** Prompt words that change a turn. Anything else gets an immediate reply. */
const DIRECTIVES = {
  /** Ask Orca for a tool permission and wait for its answer. */
  permission: "stub:permission",
  /** Ask the person a question (Claude's AskUserQuestion tool) and wait for the answer. */
  question: "stub:question",
  /** End the turn with an error result, as Claude reports an API error. */
  fail: "stub:fail",
  /** End the turn as an aborted run (`error_during_execution`). */
  abort: "stub:abort",
} as const;

/** How a turn ends. */
type TurnEnding = "success" | "failure" | "aborted";

/**
 * The result frame's fields for each ending. Claude reports an API error with the `success`
 * subtype and `is_error` (Orca: `claudeResultFailure` in
 * `src/main/claude/structured/launch/claude-structured-provider-fallback.ts`), and a run cut short
 * with `error_during_execution` and its `errors`, as Orca's own chat scenario does
 * (`src/main/wsl/orcad/__tests__/wsl-orcad-chat-scenario.ts`). Orca reads both as a failed turn
 * and shows the `errors` text, or else the `result` text, as the turn's error.
 */
const RESULT_FIELDS: Record<TurnEnding, Frame> = {
  success: { subtype: "success", is_error: false },
  failure: { subtype: "success", is_error: true },
  aborted: {
    subtype: "error_during_execution",
    is_error: true,
    errors: ["Stub run aborted on purpose."],
  },
};

/** The one model this stub offers, in the shape of Claude's model listing. */
const STUB_MODELS = [{ value: "sonnet", displayName: "Stub Sonnet", description: "Stub model" }];
/** Claude passes the provider session id on its command line. */
const SESSION_ID_FLAG = "--session-id=";
/** Claude echoes each user frame back when Orca asks it to. */
const REPLAY_FLAG = "--replay-user-messages";

/** The answer choices of the stub's question. */
const QUESTION_OPTIONS = [
  { label: "First", description: "The first option" },
  { label: "Second", description: "The second option" },
];
/** A turn takes no time and no tokens; Orca only needs the fields present. */
const STUB_DURATION_MS = 0;
const STUB_TOKEN_COUNT = 0;
const STUB_TURN_COUNT = 1;

/** A frame on the wire: a JSON object with a `type`. */
type Frame = Record<string, unknown>;

const session = {
  id: providerSessionId(process.argv.slice(2)),
  replaysUserMessages: process.argv.includes(REPLAY_FLAG),
  /** The tool request this stub is waiting on Orca to answer, if any. */
  pendingRequestId: null as string | null,
};

/** The provider session id from the command line, or a new one when Orca passed none. */
function providerSessionId(args: readonly string[]): string {
  const flag = args.find((arg) => arg.startsWith(SESSION_ID_FLAG));
  return flag ? flag.slice(SESSION_ID_FLAG.length) : randomUUID();
}

/** Writes one frame as one line. */
function emit(frame: Frame): void {
  process.stdout.write(`${JSON.stringify(frame)}\n`);
}

/** Adds the fields every Claude session frame carries. */
function sessionFrame(fields: Frame): Frame {
  return { uuid: randomUUID(), session_id: session.id, parent_tool_use_id: null, ...fields };
}

/** An assistant frame holding the given content blocks. */
function assistantFrame(content: Frame[], stopReason: string): Frame {
  const message = {
    id: `msg_${randomUUID()}`,
    type: "message",
    role: "assistant",
    model: STUB_MODELS[0].value,
    content,
    stop_reason: stopReason,
  };
  return sessionFrame({ type: "assistant", message });
}

/** Ends the current turn with a text reply and a result frame. */
function finishTurn(reply: string, ending: TurnEnding = "success"): void {
  emit(assistantFrame([{ type: "text", text: reply }], "end_turn"));
  emit(
    sessionFrame({
      type: "result",
      ...RESULT_FIELDS[ending],
      duration_ms: STUB_DURATION_MS,
      duration_api_ms: STUB_DURATION_MS,
      num_turns: STUB_TURN_COUNT,
      result: reply,
      total_cost_usd: 0,
      usage: { input_tokens: STUB_TOKEN_COUNT, output_tokens: STUB_TOKEN_COUNT },
    }),
  );
}

/** Answers Orca's own control requests: the model listing, settings, and anything else. */
function answerControlRequest(frame: Frame): void {
  const request = (frame.request ?? {}) as Frame;
  const responses: Record<string, Frame> = {
    initialize: { commands: [], models: STUB_MODELS },
    list_models: { models: STUB_MODELS },
    get_settings: { applied: { model: null, effort: null }, effective: {} },
  };
  const response = responses[String(request.subtype)] ?? {};
  emit({
    type: "control_response",
    response: { subtype: "success", request_id: frame.request_id, response },
  });
}

/** Orca answered a tool request: finish the turn that was waiting on it. */
function receiveControlResponse(frame: Frame): void {
  const response = (frame.response ?? {}) as Frame;
  if (session.pendingRequestId === null || response.request_id !== session.pendingRequestId) {
    return;
  }
  session.pendingRequestId = null;
  const reply = (response.response ?? {}) as Frame;
  const decision = reply.behavior === "allow" ? "allowed" : "refused";
  // A question's answers come back in the tool's input, keyed by question (Claude's own shape).
  const answers = ((reply.updatedInput ?? {}) as Frame).answers;
  const received = answers === undefined ? "" : ` with answers ${JSON.stringify(answers)}`;
  finishTurn(`Stub answered: the request was ${decision}${received}.`);
}

/** The text of a user frame's message, whether a string or text blocks. */
function userText(frame: Frame): string {
  const content = ((frame.message ?? {}) as Frame).content;
  if (typeof content === "string") {
    return content;
  }
  const blocks = Array.isArray(content) ? (content as Frame[]) : [];
  return blocks.map((block) => (typeof block.text === "string" ? block.text : "")).join("");
}

/** Runs one turn for a user frame. */
function receiveUserMessage(frame: Frame): void {
  if (session.replaysUserMessages) {
    emit({ ...frame, session_id: session.id, parent_tool_use_id: null, isReplay: true });
  }
  const text = userText(frame);
  if (text.includes(DIRECTIVES.permission)) {
    askForTool("Bash", { command: "touch stub-agent-file" });
    return;
  }
  if (text.includes(DIRECTIVES.question)) {
    askForTool("AskUserQuestion", {
      questions: [
        {
          question: "Which option?",
          header: "Option",
          multiSelect: false,
          options: QUESTION_OPTIONS,
        },
      ],
    });
    return;
  }
  if (text.includes(DIRECTIVES.fail)) {
    finishTurn("Stub turn failed on purpose.", "failure");
    return;
  }
  if (text.includes(DIRECTIVES.abort)) {
    finishTurn("Stub run aborted on purpose.", "aborted");
    return;
  }
  finishTurn(`Stub reply: ${text}`);
}

/**
 * Asks to use a tool, as Claude does: the tool call in an assistant frame, then a `can_use_tool`
 * request. Orca approves a request itself while Claude reports Full access, so before a permission
 * request the stub reports the `default` mode, as Claude does after the person leaves Full access
 * (`src/main/claude/structured/permissions/claude-full-access-policy.ts`).
 */
function askForTool(toolName: string, input: Frame): void {
  const toolUseId = `toolu_${randomUUID().replace(/-/g, "")}`;
  if (toolName !== "AskUserQuestion") {
    emit(
      sessionFrame({ type: "system", subtype: "status", status: null, permissionMode: "default" }),
    );
  }
  emit(assistantFrame([{ type: "tool_use", id: toolUseId, name: toolName, input }], "tool_use"));
  session.pendingRequestId = randomUUID();
  emit({
    type: "control_request",
    request_id: session.pendingRequestId,
    request: { subtype: "can_use_tool", tool_name: toolName, input, tool_use_id: toolUseId },
  });
}

/** Routes one input line; lines that are not JSON frames are ignored. */
function receiveLine(line: string): void {
  let frame: Frame;
  try {
    frame = JSON.parse(line) as Frame;
  } catch {
    return;
  }
  const handlers: Record<string, (frame: Frame) => void> = {
    control_request: answerControlRequest,
    control_response: receiveControlResponse,
    user: receiveUserMessage,
  };
  handlers[String(frame.type)]?.(frame);
}

createInterface({ input: process.stdin }).on("line", receiveLine);
process.stdin.on("end", () => process.exit(0));
