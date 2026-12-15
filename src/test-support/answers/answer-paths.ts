/**
 * TEST SUPPORT ONLY: this server's real paths from an answer's bytes to the tool result a client
 * receives, with nothing faked between them but Orca. Each path runs `orca_run_read` through a
 * real MCP client, the real policy gate and a real backend:
 *
 * - the CLI paths start a real process that prints the answer, read by the real `CliInvoker`;
 * - the staged path answers `reply_staged` from a fake Orca client, so Orca's own staged reader
 *   (vendored) reads the parts and parses the joined text, as it does for a paired runtime;
 * - the one-frame path answers in one frame from the fake client, which parses the text as Orca's
 *   socket reader does: refused over Orca's own limits (`REMOTE_RUNTIME_JSON_STRUCTURE_LIMITS`),
 *   up to the largest WebSocket frame Orca's client accepts.
 *
 * It reaches no Orca.
 */
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AnswerSlots } from "../../backend/_shared/answer-slots.js";
import { ConcurrencyLimiter } from "../../backend/_shared/concurrency-limiter.js";
import { findJsonTextExcess, type JsonTextLimits } from "../../backend/_shared/json-text-count.js";
import { OutputPageStore } from "../../backend/_shared/output-pages.js";
import { SurfaceBackendRouter } from "../../backend/backend-router.js";
import { buildChildEnvironment } from "../../backend/cli/child-environment.js";
import { neutralWorkingDirectory } from "../../backend/cli/cli-executable.js";
import { CliInvoker, MAX_CLI_STDOUT_BYTES } from "../../backend/cli/cli-invocation.js";
import { longWaitSlotsFor } from "../../backend/cli/long-waits.js";
import { runProcess } from "../../backend/cli/process-runner.js";
import { CliBackend } from "../../backend/cli/routed/cli-backend.js";
import { NativeBackend } from "../../backend/native/backend/native-backend.js";
import {
  RemoteRuntimeClientError,
  RUNTIME_RPC_READ_STAGED_REPLY_METHOD,
  type RuntimeRpcResponse,
} from "../../backend/native/orca-client.js";
import { MAX_STAGED_REPLY_LENGTH } from "../../backend/native/paired-channel.js";
import { getClassificationLookup } from "../../catalog/classification-lookup.js";
import { loadEnv } from "../../config/env.js";
import { createPairedTarget } from "../../fleet/target.js";
import {
  AUDIT_FILE_MAX_BYTES,
  AUDIT_FILE_NAME,
  AUDIT_FILES_KEPT,
  AuditLog,
} from "../../policy/audit/audit-log.js";
import { RotatingFile } from "../../policy/audit/rotating-file.js";
import { createPolicyConfig } from "../../policy/engine/policy-config.js";
import { AuditedPolicyGate } from "../../policy/engine/policy-gate.js";
import { ORCA_RUN_READ_TOOL, ORCA_RUN_READ_TOOL_NAME } from "../../tools/catalog/orca-run-read.js";
import { EVERY_RUNTIME_SERVED } from "../cli-fakes.js";
import { FakeTargetRegistry } from "../gate/gate-fakes.js";
import { connectToolClient, type ToolClient } from "../gate/tool-client.js";
import { FakeOrcaClient } from "../native/fake-orca-client.js";
import { compatibleStatus, failedReply, okReply } from "../native/fake-replies.js";

/** How one call ended: a value, or the error the tool returned. */
export interface PathOutcome {
  readonly isError: boolean;
  readonly code?: string;
  readonly orcaCode?: string;
  readonly message?: string;
}

/** One path an answer comes in by, filled to its cap by a shape. */
export interface AnswerPath {
  readonly name: string;
  /**
   * The most JSON a shape may fill on this path, around the envelope: bytes for the CLI, UTF-16
   * code units for a staged answer, as each path counts its cap. A path past the cap adds a MiB.
   */
  readonly shapeBytes: number;
  /** Calls `orca_run_read` once, with the answer holding `shapeText` where the result goes. */
  run(shapeText: string): Promise<PathOutcome>;
}

/** The name of every path, in the order {@link AnswerPaths.paths} lists them. */
export const ANSWER_PATH_NAMES = [
  "CLI answer",
  "CLI error data",
  "staged native answer",
  "one-frame native answer",
  "CLI answer past the cap",
  "staged native answer past the cap",
] as const;
const [
  CLI_ANSWER,
  CLI_ERROR_DATA,
  STAGED_ANSWER,
  ONE_FRAME_ANSWER,
  CLI_PAST_THE_CAP,
  STAGED_PAST_THE_CAP,
] = ANSWER_PATH_NAMES;

/** The target every path calls; the fake Orca client's saved pairing has the same name. */
const TARGET = createPairedTarget({ name: "harness", environmentName: "harness" });
/** The read the CLI paths run, and the runtime method the staged path calls. */
const CLI_OPERATION = "cli:worktree list";
const RPC_OPERATION = "rpc:worktree.ps";
/** The runtime method the one-frame path calls; the fake answers it in one frame. */
const ONE_FRAME_METHOD = "worktree.list";
const ONE_FRAME_OPERATION = `rpc:${ONE_FRAME_METHOD}`;
/**
 * The largest WebSocket message Orca's client accepts (`REMOTE_RUNTIME_MAX_WEBSOCKET_FRAME_BYTES`,
 * 8 MiB and 64 bytes, `src/shared/remote-runtime/remote-runtime-memory-limits.ts` at the pinned
 * commit), less the 64 bytes of framing.
 */
const MAX_ONE_FRAME_BYTES = 8 * 1024 * 1024;
/** What Orca's socket reader allows one frame (`REMOTE_RUNTIME_JSON_STRUCTURE_LIMITS`). */
const ORCA_FRAME_LIMITS: JsonTextLimits = {
  maxTokens: 256 * 1024,
  maxDepth: 64,
  maxTokensWithLineBreaks: Number.MAX_SAFE_INTEGER,
};
/** Long enough for the largest answer on a slow machine. */
const CALL_TIMEOUT_MS = 120_000;
/** Concurrency per target: the most `ORCA_MCP_CLI_CONCURRENCY` allows. */
const CONCURRENCY = 32;
/** Orca's part length for a staged reply (`RUNTIME_RPC_STAGED_REPLY_PART_CHARS`). */
const STAGED_PART_LENGTH = 1024 * 1024;
/** How far past its cap a "past the cap" path fills. */
const PAST_THE_CAP = 1024 * 1024;
const EXECUTABLE_MODE = 0o755;

/** The CLI's success envelope around a result, as `printResult` writes it, without indentation. */
const SUCCESS_ENVELOPE = ['{"id":"cli","ok":true,"result":', ',"_meta":{"runtimeId":"rt-1"}}'];
/** The CLI's failure envelope around an error's `data`. */
const FAILURE_ENVELOPE = [
  '{"id":"cli","ok":false,"error":{"code":"worktree_list_failed","message":"Failed.","data":',
  '},"_meta":{"runtimeId":"rt-1"}}',
];
/** A staged reply's envelope around its result; its id is the staged answer's. */
const STAGED_ENVELOPE = [
  '{"id":"reply-1","ok":true,"result":',
  ',"_meta":{"runtimeId":"runtime-fake-1"}}',
];

/** Everything the paths share: the client, the backends, and where the CLI's answer is written. */
export interface AnswerPaths {
  readonly paths: readonly AnswerPath[];
  /**
   * Sends one answer by the CLI and the staged path at once, `count` calls each, all to the one
   * target, and returns how each ended.
   */
  together(shapeText: string, count: number): Promise<readonly PathOutcome[]>;
  close(): Promise<void>;
}

/**
 * Builds the server once, as `createOrcaAccess` does (both backends share one set of slots for
 * large answers and one page store), behind the real gate at `observe`, and the paths that reach
 * it.
 *
 * @returns The paths and how to stop everything.
 */
export async function openAnswerPaths(): Promise<AnswerPaths> {
  const directory = mkdtempSync(join(tmpdir(), "answer-paths-"));
  const answerFile = join(directory, "answer.json");
  const fake = new FakeOrcaClient();
  const staged = new RuntimeAnswers(fake);
  const shared = { answerSlots: new AnswerSlots(), pages: new OutputPageStore() };
  const cli = cliBackend(writeCli(directory, answerFile), shared);
  const audit = auditLogIn(directory);
  const client = await connectClient(cli, nativeBackend(fake, shared), audit);
  const sends = new AnswerSends(client, answerFile, staged);
  const close = async () => {
    await client.close();
    await audit.close();
    rmSync(directory, { recursive: true, force: true });
  };
  return { paths: sends.paths(), together: (text, count) => sends.together(text, count), close };
}

/** What both backends share, as in `createOrcaAccess`. */
interface SharedAnswerLimits {
  readonly answerSlots: AnswerSlots;
  readonly pages: OutputPageStore;
}

/** Puts an answer where the stand-in CLI or the fake runtime gives it out, and calls the tool. */
class AnswerSends {
  /**
   * @param client - The MCP client.
   * @param answerFile - What the stand-in CLI prints.
   * @param staged - What the fake runtime stages.
   */
  constructor(
    private readonly client: ToolClient,
    private readonly answerFile: string,
    private readonly staged: RuntimeAnswers,
  ) {}

  /** Every path, at its cap and past it. */
  paths(): AnswerPath[] {
    const success = (text: string) => this.printed(SUCCESS_ENVELOPE, text);
    const failure = (text: string) => this.printed(FAILURE_ENVELOPE, text);
    const staged = (text: string) => this.stagedAnswer(text);
    const cliCap = MAX_CLI_STDOUT_BYTES - SUCCESS_ENVELOPE.join("").length;
    const stagedCap = MAX_STAGED_REPLY_LENGTH - STAGED_ENVELOPE.join("").length;
    return [
      { name: CLI_ANSWER, shapeBytes: cliCap, run: success },
      {
        name: CLI_ERROR_DATA,
        shapeBytes: MAX_CLI_STDOUT_BYTES - FAILURE_ENVELOPE.join("").length,
        run: failure,
      },
      { name: STAGED_ANSWER, shapeBytes: stagedCap, run: staged },
      {
        name: ONE_FRAME_ANSWER,
        shapeBytes: MAX_ONE_FRAME_BYTES - STAGED_ENVELOPE.join("").length,
        run: (text) => this.oneFrameAnswer(text),
      },
      { name: CLI_PAST_THE_CAP, shapeBytes: cliCap + PAST_THE_CAP, run: success },
      { name: STAGED_PAST_THE_CAP, shapeBytes: stagedCap + PAST_THE_CAP, run: staged },
    ];
  }

  /** `count` CLI calls and `count` staged calls of one answer, all at once. */
  together(shapeText: string, count: number): Promise<readonly PathOutcome[]> {
    writeFileSync(this.answerFile, `${SUCCESS_ENVELOPE[0]}${shapeText}${SUCCESS_ENVELOPE[1]}`);
    this.staged.text = `${STAGED_ENVELOPE[0]}${shapeText}${STAGED_ENVELOPE[1]}`;
    const calls = Array.from({ length: count }, () => [
      callRead(this.client, CLI_OPERATION),
      callRead(this.client, RPC_OPERATION),
    ]);
    return this.staged.forgettingRequests(Promise.all(calls.flat()));
  }

  /** The stand-in CLI prints the envelope around the shape. */
  private printed(envelope: readonly string[], shapeText: string): Promise<PathOutcome> {
    writeFileSync(this.answerFile, `${envelope[0]}${shapeText}${envelope[1]}`);
    return callRead(this.client, CLI_OPERATION);
  }

  /** The fake runtime answers in one frame around the shape. */
  private oneFrameAnswer(shapeText: string): Promise<PathOutcome> {
    this.staged.oneFrameText = `${STAGED_ENVELOPE[0]}${shapeText}${STAGED_ENVELOPE[1]}`;
    return this.staged.forgettingRequests(callRead(this.client, ONE_FRAME_OPERATION));
  }

  /** The fake runtime stages the reply around the shape. */
  private stagedAnswer(shapeText: string): Promise<PathOutcome> {
    this.staged.text = `${STAGED_ENVELOPE[0]}${shapeText}${STAGED_ENVELOPE[1]}`;
    return this.staged.forgettingRequests(callRead(this.client, RPC_OPERATION));
  }
}

/** Writes a stand-in CLI that prints the answer file, whatever its arguments. */
function writeCli(directory: string, answerFile: string): string {
  const path = join(directory, "orca");
  writeFileSync(path, `#!/bin/sh\nexec cat "${answerFile}"\n`);
  chmodSync(path, EXECUTABLE_MODE);
  return path;
}

/** The routed CLI backend over the real invoker and process runner. */
function cliBackend(executable: string, shared: SharedAnswerLimits): CliBackend {
  const runner = new CliInvoker({
    answerSlots: shared.answerSlots,
    executable,
    environment: buildChildEnvironment({ variables: process.env }),
    workingDirectory: neutralWorkingDirectory(),
    limiter: new ConcurrencyLimiter(CONCURRENCY),
    longWaitLimiter: new ConcurrencyLimiter(longWaitSlotsFor(CONCURRENCY)),
    runProcess,
  });
  return new CliBackend({
    runner,
    pages: shared.pages,
    actsOnThisMachine: () => false,
    defaults: { timeoutMs: CALL_TIMEOUT_MS, outputLimitBytes: MAX_CLI_STDOUT_BYTES },
    served: EVERY_RUNTIME_SERVED,
  });
}

/** The variables the server runs with: tier `observe`, a long call timeout. */
const SERVER_VARIABLES = {
  ORCA_MCP_TIER: "observe",
  ORCA_MCP_CALL_TIMEOUT_MS: `${CALL_TIMEOUT_MS}`,
};

/** The native backend over the fake Orca client. */
function nativeBackend(fake: FakeOrcaClient, shared: SharedAnswerLimits): NativeBackend {
  const env = loadEnv({ variables: SERVER_VARIABLES });
  return new NativeBackend({
    ...shared,
    orcaUserDataPath: "/path/to/data",
    defaults: { timeoutMs: CALL_TIMEOUT_MS, outputLimitBytes: env.ORCA_MCP_OUTPUT_LIMIT_BYTES },
    dialConcurrency: CONCURRENCY,
    client: fake,
  });
}

/** Connects a client to a server offering `orca_run_read` at `observe`, behind the real gate. */
async function connectClient(
  cli: CliBackend,
  native: NativeBackend,
  audit: AuditLog,
): Promise<ToolClient> {
  const variables = SERVER_VARIABLES;
  const env = loadEnv({ variables });
  const gate = new AuditedPolicyGate({
    lookup: getClassificationLookup(),
    config: createPolicyConfig(env),
    router: new SurfaceBackendRouter({ cli, rpc: native }),
    audit,
  });
  const targets = new FakeTargetRegistry([TARGET]);
  return connectToolClient({
    tools: [ORCA_RUN_READ_TOOL],
    gate,
    targets,
    tier: "observe",
    variables,
  });
}

/** Calls `orca_run_read` once and keeps only how it ended. */
async function callRead(client: ToolClient, operation: string): Promise<PathOutcome> {
  const result = await client.client.callTool(
    { name: ORCA_RUN_READ_TOOL_NAME, arguments: { target: TARGET.name, operation } },
    { timeout: CALL_TIMEOUT_MS },
  );
  if (result.isError !== true) {
    return { isError: false };
  }
  const [block] = result.content as Array<{ text: string }>;
  const error = JSON.parse(block?.text ?? "{}").error as Record<string, string>;
  return { isError: true, code: error.code, orcaCode: error.orcaCode, message: error.message };
}

/**
 * Answers the fake Orca client as a paired runtime: `status.get` is compatible, the one-frame
 * method gets `oneFrameText` parsed, and any other method is `reply_staged`, each part read
 * getting its slice of `text`.
 */
class RuntimeAnswers {
  /** The staged reply's whole JSON text. */
  text = "";
  /** The one-frame reply's JSON text. */
  oneFrameText = "";

  /**
   * @param fake - The fake client to answer.
   */
  constructor(private readonly fake: FakeOrcaClient) {
    fake.responder = (request) => this.answerOnItsOwnTurn(request.method, request.params);
  }

  /**
   * Waits for the calls, then empties the fake client's record of requests. A record keeps each
   * request's abort signal, and through its listeners the part it answered, which is a slice of
   * the whole staged text: kept, they would hold every answer the run sends.
   */
  async forgettingRequests<Value>(calls: Promise<Value>): Promise<Value> {
    try {
      return await calls;
    } finally {
      this.fake.requests.length = 0;
    }
  }

  /**
   * One answer, given on a turn of the event loop of its own, as a socket's frame arrives: an
   * answer given at once would run every call's work in one unbroken chain of microtasks.
   */
  private async answerOnItsOwnTurn(
    method: string,
    params: unknown,
  ): Promise<RuntimeRpcResponse<unknown>> {
    await new Promise((resolve) => setImmediate(resolve));
    return this.answer(method, params);
  }

  /** One answer. */
  private answer(method: string, params: unknown): RuntimeRpcResponse<unknown> {
    if (method === "status.get") {
      return okReply(compatibleStatus());
    }
    if (method === ONE_FRAME_METHOD) {
      return parsedFrame(this.oneFrameText);
    }
    if (method === RUNTIME_RPC_READ_STAGED_REPLY_METHOD) {
      const { offset } = params as { offset: number };
      return okReply({ text: this.text.slice(offset, offset + STAGED_PART_LENGTH) });
    }
    return failedReply("reply_staged", "staged", { replyId: "staged-1", length: this.text.length });
  }
}

/**
 * One frame's reply, parsed as Orca's socket reader parses it: refused as an invalid answer over
 * Orca's limits (`parseRemoteRuntimeJsonText`).
 */
function parsedFrame(text: string): RuntimeRpcResponse<unknown> {
  if (findJsonTextExcess(text, ORCA_FRAME_LIMITS) !== undefined) {
    throw new RemoteRuntimeClientError("invalid_runtime_response", "Invalid response.");
  }
  return JSON.parse(text) as RuntimeRpcResponse<unknown>;
}

/**
 * The server's real audit log, writing its file in the directory, with a logger that keeps quiet
 * so the child's stderr stays empty. The gate waits on it as in production: any wait it puts
 * between the backend's answer and the tool's result shows up here.
 */
function auditLogIn(directory: string): AuditLog {
  const quiet = { info: () => undefined, error: () => undefined };
  const file = new RotatingFile({
    path: join(directory, AUDIT_FILE_NAME),
    maxBytes: AUDIT_FILE_MAX_BYTES,
    keptFiles: AUDIT_FILES_KEPT,
  });
  return new AuditLog(quiet, file);
}
