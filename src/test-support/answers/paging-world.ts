/**
 * TEST SUPPORT ONLY: the run tools and `orca_run_page` behind the real policy gate, over both real
 * backends: the CLI backend over a fake command runner and the native backend over a fake Orca
 * client. Each call is made by a real MCP client as the client a test names, so two clients'
 * cursors, quotas and tiers can be told apart. Every audit event is kept, and written by the real
 * audit log to the server's logger, as in production; every log line (at trace level) is kept. It
 * reaches no Orca.
 */
import pino from "pino";
import { AnswerBudget } from "../../backend/_shared/answer-budget.js";
import { AnswerTurns } from "../../backend/_shared/answer-turns.js";
import { SurfaceBackendRouter } from "../../backend/backend-router.js";
import { MAX_CLI_STDOUT_BYTES } from "../../backend/cli/cli-invocation.js";
import { CliBackend } from "../../backend/cli/routed/cli-backend.js";
import { NativeBackend } from "../../backend/native/backend/native-backend.js";
import { getClassificationLookup } from "../../catalog/classification-lookup.js";
import { createPairedTarget } from "../../fleet/target.js";
import { TRUNCATION_MARKER } from "../../policy/access/untrusted-text.js";
import { AnswerPageStore } from "../../policy/answer-pages.js";
import { AuditLog } from "../../policy/audit/audit-log.js";
import type { AuditEvent } from "../../policy/audit-event.js";
import type { AuthContext } from "../../policy/auth-context.js";
import { createPolicyConfig, type PolicyConfig } from "../../policy/engine/policy-config.js";
import { AuditedPolicyGate } from "../../policy/engine/policy-gate.js";
import type { Tier, TransportMode } from "../../policy/tier.js";
import { ORCA_RUN_READ_TOOL } from "../../tools/catalog/orca-run-read.js";
import { ORCA_RUN_WRITE_TOOL } from "../../tools/catalog/orca-run-write.js";
import { ORCA_RUN_PAGE_TOOL } from "../../tools/catalog/run-page/orca-run-page.js";
import { EVERY_RUNTIME_SERVED, FakeCommandRunner } from "../cli-fakes.js";
import { FakeTargetRegistry } from "../gate/gate-fakes.js";
import {
  callToolOnce,
  type ElicitationAnswer,
  type ReceivedToolResult,
} from "../gate/tool-client.js";
import { FakeOrcaClient } from "../native/fake-orca-client.js";
import { compatibleStatus, okReply } from "../native/fake-replies.js";

/** The paired target every call names; the fake Orca client's saved pairing has its name. */
export const PAGING_TARGET = createPairedTarget({ name: "harness", environmentName: "harness" });

/** The output limit the server runs with: the smallest, so a modest answer takes several pages. */
export const PAGING_OUTPUT_LIMIT_BYTES = 1024;

/** Long enough for any call here. */
const CALL_TIMEOUT_MS = 30_000;
/** Dials the native backend makes at once. */
const DIAL_CONCURRENCY = 2;

/** A grant id no record, log line, result or error may hold. */
export const SENTINEL_GRANT_ID = "sentinel-grant-id-5d1e";

/** Who makes a call: its identity, its transport, and what it answers a confirmation prompt. */
export interface PagingClient {
  readonly auth: AuthContext;
  readonly mode?: TransportMode;
  readonly elicitation?: ElicitationAnswer;
}

/**
 * An OAuth client with a grant of its own, over HTTP.
 *
 * @param clientId - The client's id.
 * @param tier - Its tier; `full` by default.
 * @param grantId - Its grant; one named after the client by default.
 * @returns The client.
 */
export function oauthClient(clientId: string, tier: Tier = "full", grantId?: string): PagingClient {
  return {
    auth: { scheme: "oauth", clientId, grantId: grantId ?? `grant-${clientId}`, tier },
    mode: "http",
  };
}

/** The two clients most tests use; A's grant id is the sentinel. */
export const CLIENT_A = oauthClient("client-a", "full", SENTINEL_GRANT_ID);
/** The other client. */
export const CLIENT_B = oauthClient("client-b");

/** The world's policy settings, as `loadEnv` reads them. */
export interface PagingPolicy {
  readonly tier?: Tier;
  readonly targets?: readonly string[];
  readonly deny?: readonly string[];
}

/** What a world is built with. */
export interface PagingWorldOptions {
  readonly policy?: PagingPolicy;
  /** The server's output limit; {@link PAGING_OUTPUT_LIMIT_BYTES} by default. */
  readonly outputLimitBytes?: number;
  /** The store's clock; real time by default. */
  readonly now?: () => number;
}

/** The gate, both fakes behind it, what the audit log and the logger were given. */
export interface PagingWorld {
  readonly gate: AuditedPolicyGate;
  readonly cli: FakeCommandRunner;
  readonly rpc: FakeOrcaClient;
  readonly budget: AnswerBudget;
  readonly pages: AnswerPageStore;
  readonly events: AuditEvent[];
  readonly logLines: string[];
  /** Answers every `rpc:` call (after the status check) with this result. */
  answerRpc(result: unknown): void;
  /** Changes the policy the gate decides on, as if the operator had changed it. */
  setPolicy(policy: PagingPolicy): void;
  /** Calls one tool once, as the client given. */
  call(
    client: PagingClient,
    tool: string,
    args: Readonly<Record<string, unknown>>,
  ): Promise<ReceivedToolResult>;
}

/** The gate's policy, from the world's settings. */
function policyConfig(policy: PagingPolicy): PolicyConfig {
  return createPolicyConfig({
    ORCA_MCP_TIER: policy.tier ?? "full",
    ORCA_MCP_TARGETS: policy.targets === undefined ? undefined : [...policy.targets],
    ORCA_MCP_DENY: policy.deny === undefined ? undefined : [...policy.deny],
  });
}

/** Both real backends over their fakes, sharing one queue of answer steps and one budget. */
function buildRouter(parts: {
  cli: FakeCommandRunner;
  rpc: FakeOrcaClient;
  turns: AnswerTurns;
  budget: AnswerBudget;
}): SurfaceBackendRouter {
  const defaults = { timeoutMs: CALL_TIMEOUT_MS, outputLimitBytes: MAX_CLI_STDOUT_BYTES };
  const cli = new CliBackend({
    runner: parts.cli,
    turns: parts.turns,
    actsOnThisMachine: () => false,
    defaults,
    served: EVERY_RUNTIME_SERVED,
  });
  const rpc = new NativeBackend({
    orcaUserDataPath: "/path/to/data",
    defaults,
    dialConcurrency: DIAL_CONCURRENCY,
    client: parts.rpc,
    answerBudget: parts.budget,
    turns: parts.turns,
  });
  return new SurfaceBackendRouter({ cli, rpc });
}

/** The tool server one call is made on, as one client. */
function callerOf(
  parts: { gate: AuditedPolicyGate; logger: pino.Logger; limit: number },
  client: PagingClient,
) {
  return {
    tools: [ORCA_RUN_READ_TOOL, ORCA_RUN_WRITE_TOOL, ORCA_RUN_PAGE_TOOL],
    gate: parts.gate,
    targets: new FakeTargetRegistry([PAGING_TARGET]),
    logger: parts.logger,
    tier: client.auth.tier,
    auth: client.auth,
    variables: { ORCA_MCP_OUTPUT_LIMIT_BYTES: `${parts.limit}` },
    ...(client.mode === undefined ? {} : { mode: client.mode }),
    ...(client.elicitation === undefined ? {} : { elicitation: client.elicitation }),
  };
}

/**
 * Builds the world.
 *
 * @param options - The policy, the output limit and the store's clock.
 * @returns The world.
 */
export function buildPagingWorld(options: PagingWorldOptions = {}): PagingWorld {
  const events: AuditEvent[] = [];
  const logLines: string[] = [];
  const turns = new AnswerTurns();
  const budget = new AnswerBudget();
  const clock = options.now === undefined ? {} : { now: options.now };
  const pages = new AnswerPageStore({ budget, ...clock });
  const cli = new FakeCommandRunner();
  const rpc = new FakeOrcaClient();
  // A config the world can change in place: the gate keeps the object it was given.
  const config: { -readonly [Key in keyof PolicyConfig]: PolicyConfig[Key] } = {
    ...policyConfig(options.policy ?? {}),
  };
  const logger = pino({ level: "trace" }, { write: (line: string) => logLines.push(line) });
  const auditLog = new AuditLog(logger);
  const gate = new AuditedPolicyGate({
    ...{ lookup: getClassificationLookup(), config, turns, pages },
    router: buildRouter({ cli, rpc, turns, budget }),
    audit: {
      record: async (event) => {
        events.push(event);
        await auditLog.record(event);
      },
    },
  });
  const parts = { gate, logger, limit: options.outputLimitBytes ?? PAGING_OUTPUT_LIMIT_BYTES };
  return {
    ...{ gate, cli, rpc, budget, pages, events, logLines },
    answerRpc: (result) => {
      rpc.responder = (request) =>
        request.method === "status.get" ? okReply(compatibleStatus()) : okReply(result);
    },
    setPolicy: (policy) => {
      const { allowedTargets, ...rest } = policyConfig(policy);
      Object.assign(config, rest, { allowedTargets });
    },
    call: (client, tool, args) => callToolOnce(callerOf(parts, client), tool, { ...args }),
  };
}

/** What a run tool or `orca_run_page` returned on success. */
export interface PageOutput {
  readonly target: string;
  readonly operation: string;
  readonly untrusted: unknown;
  readonly truncated?: boolean;
  readonly nextCursor?: string;
}

/**
 * The output of a call that succeeded.
 *
 * @param result - A tool result.
 * @returns Its structured output.
 * @throws Error when the call failed, with its error.
 */
export function outputOf(result: ReceivedToolResult): PageOutput {
  if (result.isError === true || result.structuredContent === undefined) {
    throw new Error(`The call failed: ${JSON.stringify(result.content)}`);
  }
  return result.structuredContent as unknown as PageOutput;
}

/**
 * The text a page shows of the answer: its `untrusted` string without the truncation marker.
 *
 * @param output - A page's output; its `untrusted` is a string.
 * @returns The page's share of the answer's JSON text.
 */
export function pageText(output: PageOutput): string {
  const text = output.untrusted as string;
  return output.truncated === true ? text.slice(0, -TRUNCATION_MARKER.length) : text;
}

/**
 * Reads every page after a first one, as one client, following each cursor.
 *
 * @param world - The world.
 * @param client - The client that made the first call.
 * @param first - The first call's output.
 * @returns Every page's output, the first included, in order.
 */
export async function readEveryPage(
  world: PagingWorld,
  client: PagingClient,
  first: PageOutput,
): Promise<PageOutput[]> {
  const pages = [first];
  let cursor = first.nextCursor;
  while (cursor !== undefined) {
    const result = await world.call(client, "orca_run_page", {
      target: first.target,
      operation: first.operation,
      cursor,
    });
    const page = outputOf(result);
    pages.push(page);
    cursor = page.nextCursor;
  }
  return pages;
}
