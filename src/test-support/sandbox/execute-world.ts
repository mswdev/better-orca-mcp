/**
 * TEST SUPPORT ONLY: `orca_execute` behind the real policy gate, with a scripted backend and a
 * recording audit sink, reached by a real MCP client in either transport mode. The backend never
 * reaches an Orca: it answers each request with a function the test gives, which may hang until
 * the call is aborted.
 */
import { AnswerTurns } from "../../backend/_shared/answer-turns.js";
import type { BackendResult, BackendRouter, OrcaBackend } from "../../backend/backend.js";
import { OrcaBackendError } from "../../backend/errors.js";
import type { BackendRequest } from "../../backend/request.js";
import { getClassificationLookup } from "../../catalog/classification-lookup.js";
import type { Target } from "../../fleet/target.js";
import { AllowedTargetRegistry } from "../../policy/access/allowed-target-registry.js";
import type { AuditEvent } from "../../policy/audit-event.js";
import { createPolicyConfig, isTargetAllowed } from "../../policy/engine/policy-config.js";
import { AuditedPolicyGate } from "../../policy/engine/policy-gate.js";
import type { Tier, TransportMode } from "../../policy/tier.js";
import type { SandboxEngineOptions } from "../../sandbox/engine/engine.js";
import type { ExecuteOutput } from "../../tools/execute/execute-schema.js";
import { createOrcaExecuteTool } from "../../tools/execute/orca-execute.js";
import { FakeTargetRegistry, pairedTarget } from "../gate/gate-fakes.js";
import { connectToolClient, errorOf, type ToolClient } from "../gate/tool-client.js";

/** Answers one backend request with Orca's `data`; may hang, or throw an `OrcaBackendError`. */
export type ScriptedAnswer = (request: BackendRequest) => unknown | Promise<unknown>;

/** Echoes the command and target of each request. */
export const ECHO_REQUEST: ScriptedAnswer = (request) => ({
  command: request.operation.name,
  target: request.target.name,
});

/** Never answers until the call is aborted, then fails as cancelled. */
export function hangUntilAborted(request: BackendRequest): Promise<unknown> {
  return new Promise((_resolve, reject) => {
    request.options?.signal?.addEventListener("abort", () =>
      reject(new OrcaBackendError({ code: "cancelled" })),
    );
  });
}

/** A backend and router in one that answers through a function and keeps every request. */
export class ScriptedBackend implements OrcaBackend, BackendRouter {
  readonly kind = "cli";
  /** Every request received, in order. */
  readonly requests: BackendRequest[] = [];

  /**
   * @param answer - Gives each call's `data`.
   */
  constructor(private readonly answer: ScriptedAnswer) {}

  async route(): Promise<OrcaBackend> {
    return this;
  }

  async call(request: BackendRequest): Promise<BackendResult> {
    this.requests.push(request);
    const data = await this.answer(request);
    const meta = { target: request.target.name, operation: request.operation, backend: "cli" };
    return { data, meta: { ...meta, backend: "cli", durationMs: 1, truncated: false } };
  }
}

/** How the world is set up; everything has a default. */
export interface ExecuteWorldSetup {
  /** The server's and the client's tier; `full` by default. */
  readonly tier?: Tier;
  /** The client's transport; `stdio` by default. */
  readonly mode?: TransportMode;
  /** The configured targets; `alpha` and `beta` by default. */
  readonly targets?: readonly Target[];
  /** The operator's target allow-list (`ORCA_MCP_TARGETS`); every target by default. */
  readonly allowedTargets?: readonly string[];
  /** Orca's answers; {@link ECHO_REQUEST} by default. */
  readonly answer?: ScriptedAnswer;
  /** Configuration variables, as `loadEnv` reads them. */
  readonly variables?: Readonly<Record<string, string>>;
  /** Options for the tool's engine, such as a shorter wall time. */
  readonly engineOptions?: SandboxEngineOptions;
}

/** A connected client of `orca_execute` and what the server behind it saw. */
export interface ExecuteWorld {
  readonly connection: ToolClient;
  readonly backend: ScriptedBackend;
  /** Every audit event the gate recorded, in order. */
  readonly audit: AuditEvent[];
}

/**
 * Connects a client to a server offering `orca_execute` through the real gate.
 *
 * @param setup - Tier, transport, targets, answers, configuration and engine options.
 * @returns The world; close its connection after the test.
 */
export async function connectExecuteWorld(setup: ExecuteWorldSetup = {}): Promise<ExecuteWorld> {
  const tier = setup.tier ?? "full";
  const backend = new ScriptedBackend(setup.answer ?? ECHO_REQUEST);
  const audit: AuditEvent[] = [];
  const config = createPolicyConfig({
    ORCA_MCP_TIER: tier,
    ORCA_MCP_TARGETS: setup.allowedTargets === undefined ? undefined : [...setup.allowedTargets],
    ORCA_MCP_DENY: undefined,
  });
  const gate = new AuditedPolicyGate({
    turns: new AnswerTurns(),
    lookup: getClassificationLookup(),
    config,
    router: backend,
    audit: { record: async (event) => void audit.push(event) },
  });
  const all = new FakeTargetRegistry(
    setup.targets ?? [pairedTarget("alpha"), pairedTarget("beta")],
  );
  const targets = new AllowedTargetRegistry(all, (name) => isTargetAllowed(config, name));
  const tools = [createOrcaExecuteTool(setup.engineOptions)];
  const connection = await connectToolClient({
    tools,
    gate,
    targets,
    tier,
    ...(setup.mode === undefined ? {} : { mode: setup.mode }),
    ...(setup.variables === undefined ? {} : { variables: setup.variables }),
  });
  return { connection, backend, audit };
}

/** What one `orca_execute` call returned. */
export interface ExecuteCallResult {
  /** The structured output; undefined for a tool error. */
  readonly output: ExecuteOutput | undefined;
  /** The tool error, for a result marked `isError`. */
  readonly error: Record<string, unknown> | undefined;
  /** The size of the whole result as sent, in bytes. */
  readonly bytes: number;
}

/**
 * Calls `orca_execute` once.
 *
 * @param world - The connected world.
 * @param script - The script.
 * @returns The output, or the tool error.
 */
export async function executeScript(
  world: ExecuteWorld,
  script: string,
): Promise<ExecuteCallResult> {
  const result = await world.connection.client.callTool({
    name: "orca_execute",
    arguments: { script },
  });
  const bytes = Buffer.byteLength(JSON.stringify(result), "utf8");
  if (result.isError === true) {
    return { output: undefined, error: errorOf(result), bytes };
  }
  return { output: result.structuredContent as ExecuteOutput, error: undefined, bytes };
}
