/**
 * TEST SUPPORT ONLY: hand-written fakes for the seams below `tools/` (the policy gate, the
 * target registry, the backend router) and recorded Orca answers for curated operations. The
 * fixtures under `src/policy/access/fixtures/` were recorded from the pinned `orca-ide serve` in
 * the integration harness and scrubbed: ids are placeholders, paths and hostnames use example
 * values, and no pairing code or token appears.
 */

import { readFileSync } from "node:fs";
import { AnswerTurns } from "../../backend/_shared/answer-turns.js";
import type { BackendResult, BackendRouter, OrcaBackend } from "../../backend/backend.js";
import { OrcaBackendError, type OrcaBackendErrorCode } from "../../backend/errors.js";
import type { BackendRequest } from "../../backend/request.js";
import type { OperationAddress } from "../../catalog/operation.js";
import { type PairedTarget, parseTargetName, type Target } from "../../fleet/target.js";
import type { TargetRegistry } from "../../fleet/target-registry.js";
import type { AuthContext } from "../../policy/auth-context.js";
import type {
  PageReadQuery,
  PageReadResult,
  PolicyCall,
  PolicyDecision,
  PolicyDenialReason,
  PolicyExecution,
  PolicyGate,
  PolicyQuery,
  ServerSubscriptionOpening,
  ServerSubscriptionRequest,
  StreamReadQuery,
  StreamReadRecord,
} from "../../policy/gate.js";
import type { Tier } from "../../policy/tier.js";

const FIXTURE_DIRECTORY = new URL("../../policy/access/fixtures/", import.meta.url);

/**
 * The `result` of a recorded CLI answer.
 *
 * @param name - The fixture's file name without `.json`.
 * @returns The envelope's `result`, as the backend hands it to the gate.
 */
export function loadAnswerFixture(name: string): unknown {
  const fixture = JSON.parse(readFileSync(new URL(`${name}.json`, FIXTURE_DIRECTORY), "utf8"));
  return JSON.parse(fixture.stdout).result;
}

/**
 * A stdio caller at a tier.
 *
 * @param tier - The caller's tier; `full` by default.
 * @returns The caller's auth context.
 */
export function stdioAuth(tier: Tier = "full"): AuthContext {
  return { scheme: "stdio", clientId: "stdio", tier };
}

/**
 * A paired target.
 *
 * @param name - A valid target name.
 * @returns The target, reached through a saved environment of the same name.
 */
export function pairedTarget(name: string): PairedTarget {
  return { kind: "paired", name: parseTargetName(name), environmentName: `env-${name}` };
}

/** A registry holding a fixed list of targets, or failing every call with a given error. */
export class FakeTargetRegistry implements TargetRegistry {
  /**
   * @param targets - The targets, in the order `list` returns them.
   * @param failure - When set, every call throws it.
   */
  constructor(
    private readonly targets: readonly Target[],
    private readonly failure?: unknown,
  ) {}

  async list(): Promise<readonly Target[]> {
    if (this.failure !== undefined) {
      throw this.failure;
    }
    return this.targets;
  }

  async get(name: string): Promise<Target | undefined> {
    return (await this.list()).find((target) => target.name === name);
  }
}

/** Answers one gated call. */
export type GateAnswer = (call: PolicyCall) => PolicyExecution | Promise<PolicyExecution>;

const ALLOWED = { allowed: true, operationClass: "read", confirmedByHuman: false } as const;

/** Decides one authorization. */
export type GateDecision = (request: PolicyQuery) => PolicyDecision;

/**
 * A gate that records every call and answers each with a given function. Authorizations (asked
 * by tools that act, before they send) are recorded too, and allowed unless a decision function
 * says otherwise.
 */
export class FakePolicyGate implements PolicyGate {
  /** A queue of answer steps of its own; this fake runs no backend. */
  readonly turns = new AnswerTurns();
  /** Every call executed, in order. */
  readonly calls: PolicyCall[] = [];
  /** Every authorization asked for, in order, with the arguments given. */
  readonly authorizations: PolicyQuery[] = [];

  /**
   * @param answer - Answers each call.
   * @param decide - Decides each authorization; allows every one by default.
   */
  constructor(
    private readonly answer: GateAnswer,
    private readonly decide: GateDecision = () => ALLOWED,
  ) {}

  async authorize(request: PolicyQuery): Promise<PolicyDecision> {
    this.authorizations.push(request);
    return this.decide(request);
  }

  async execute(call: PolicyCall): Promise<PolicyExecution> {
    this.calls.push(call);
    return this.answer(call);
  }

  /** Opens nothing: the tools these fakes serve never subscribe. */
  async openServerSubscription(
    request: ServerSubscriptionRequest,
  ): Promise<ServerSubscriptionOpening> {
    const error = new OrcaBackendError({ code: "not_supported", target: request.target.name });
    return { status: "failed", error };
  }

  /** Allows every read. */
  async authorizeStreamRead(_query: StreamReadQuery): Promise<PolicyDecision> {
    return ALLOWED;
  }

  /** Records nothing. */
  async recordStreamRead(_record: StreamReadRecord): Promise<void> {}

  /** Every page read asked for, in order. */
  readonly pageReads: PageReadQuery[] = [];
  /** Answers each page read; no cursor is known by default. */
  answerPage: (query: PageReadQuery) => PageReadResult = () => ({ status: "unknown" });

  async readPage(query: PageReadQuery): Promise<PageReadResult> {
    this.pageReads.push(query);
    return this.answerPage(query);
  }
}

/**
 * A successful execution.
 *
 * @param call - The call it answers.
 * @param data - The answer's `result`.
 * @param truncated - Whether the backend cut it; false by default.
 * @returns The execution.
 */
export function succeeded(call: PolicyCall, data: unknown, truncated = false): PolicyExecution {
  return { status: "succeeded", decision: ALLOWED, result: backendResult(call, data, truncated) };
}

/** A backend result for a call. */
function backendResult(call: PolicyCall, data: unknown, truncated: boolean): BackendResult {
  const meta = { target: call.target.name, operation: call.operation, backend: "cli" as const };
  return { data, meta: { ...meta, durationMs: 1, truncated } };
}

/**
 * A denied execution.
 *
 * @param reason - Why the gate refused.
 * @param message - The gate's message.
 * @returns The execution.
 */
export function denied(reason: PolicyDenialReason, message = "Denied."): PolicyExecution {
  return { status: "denied", decision: { allowed: false, reason, message } };
}

/**
 * A failed execution.
 *
 * @param code - The backend error code.
 * @param details - The server's message, operation, Orca's code and Orca's own message, when set.
 * @returns The execution.
 */
export function failed(
  code: OrcaBackendErrorCode,
  details: {
    message?: string;
    operation?: OperationAddress;
    orcaCode?: string;
    orcaMessage?: string;
    orcaData?: { readonly requestSent: false };
    serverNeverStarted?: true;
  } = {},
): PolicyExecution {
  return { status: "failed", decision: ALLOWED, error: new OrcaBackendError({ code, ...details }) };
}

/**
 * A backend and router in one: every call goes to `answer`, and every request is kept. Its
 * results name the backend that would have served the call: `native` for an `rpc:` call.
 */
export class FakeBackend implements OrcaBackend, BackendRouter {
  readonly kind = "cli";
  /** Every request received, in order. */
  readonly requests: BackendRequest[] = [];

  /**
   * @param answer - Returns the `data` of each call's result.
   */
  constructor(private readonly answer: (request: BackendRequest) => unknown) {}

  async route(): Promise<OrcaBackend> {
    return this;
  }

  async call(request: BackendRequest): Promise<BackendResult> {
    this.requests.push(request);
    const meta = {
      target: request.target.name,
      operation: request.operation,
      backend: request.args.kind === "rpc" ? ("native" as const) : ("cli" as const),
    };
    return { data: this.answer(request), meta: { ...meta, durationMs: 1, truncated: false } };
  }
}

/** The recorded `worktree ps` answer with two worktrees. */
export const WORKTREE_PS_FIXTURE = "worktree-ps-two-worktrees";

/** A recorded `worktree ps` row: the fields tests change. */
interface RecordedRow {
  worktreeId: string;
  path: string;
  displayName: string;
  [field: string]: unknown;
}

/**
 * A `worktree ps` answer with many worktrees, each a copy of the recorded main worktree with its
 * own id, path and title.
 *
 * @param count - How many worktrees.
 * @returns The answer, shaped as Orca sends it.
 */
export function manyWorktreesAnswer(count: number): Record<string, unknown> {
  const recorded = loadAnswerFixture(WORKTREE_PS_FIXTURE) as { worktrees: RecordedRow[] };
  const [, main] = recorded.worktrees;
  const worktrees = Array.from({ length: count }, (_, index) => ({
    ...main,
    worktreeId: `${main?.worktreeId}-${index}`,
    path: `/path/to/workspaces/project/wt-${index}`,
    displayName: `wt-${index}`,
  }));
  return { ...recorded, worktrees, totalCount: count };
}

/**
 * Answers each call by its command path (`agent list`, `worktree ps`, ...); a call to any other
 * command fails the test.
 *
 * @param answers - One answer per command path.
 * @returns The gate answer.
 */
export function answerByOperation(answers: Readonly<Record<string, GateAnswer>>): GateAnswer {
  return (call) => {
    const answer = answers[call.operation.name];
    if (answer === undefined) {
      throw new Error(`unexpected call: ${call.operation.name}`);
    }
    return answer(call);
  };
}
