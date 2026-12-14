/**
 * The server side of a script's four functions, for one `orca_execute` call. It holds the tool's
 * caller (the policy gate, who is calling and how) and the caller's target registry, never a
 * router or a backend: every `orca.run` call goes through `callCatalogOperation`, the gate's one
 * path for a catalogued call, with the sandbox as its origin. A script gets no confirmation
 * prompt: the gate refuses a call that would need one (`sandbox_destructive`).
 */
import type { Target } from "../../fleet/target.js";
import type { TargetRegistry } from "../../fleet/target-registry.js";
import { callCatalogOperation } from "../../policy/access/catalog-call.js";
import type { GatedCaller } from "../../policy/access/gated-call.js";
import {
  listVisibleTargets,
  type TargetListingError,
} from "../../policy/access/target-resolution.js";
import type {
  DescribeRequest,
  HostAnswer,
  HostCallContext,
  RunRequest,
  SandboxHost,
  SearchRequest,
} from "../../sandbox/host.js";
import { readRunArguments } from "./call-arguments.js";
import { answerDescribe, answerSearch, tryParseOperation } from "./catalog-answers.js";
import {
  FAILURE_WORDS,
  INVALID_OPERATION_WORDS,
  INVALID_RUN_ARGUMENTS_WORDS,
  refusal,
  UNKNOWN_TARGET_WORDS,
} from "./failure-words.js";
import { toRunAnswer } from "./run-answer.js";

/** What one script's host is built from. */
export interface ExecuteHostSources {
  /** The `orca_execute` call's caller: the gate, who is calling, how, and the tool's name. */
  readonly caller: GatedCaller;
  /** The targets the caller may use: the operator's allow-list already applied. */
  readonly targets: TargetRegistry;
  /** The longest one call to Orca may take (`ORCA_MCP_CALL_TIMEOUT_MS`). */
  readonly callTimeoutMs: number;
}

/** The shortest timeout a call is given, so a call made just before the deadline still starts. */
const MIN_CALL_TIMEOUT_MS = 1;

/** The caller's targets, or the answer for a listing that failed. */
type TargetListing =
  | { readonly listed: true; readonly targets: readonly Target[] }
  | { readonly listed: false; readonly answer: HostAnswer };

/** The four functions of one script. */
export class ExecuteHost implements SandboxHost {
  /** The caller's targets, listed once per script: listing them runs Orca's CLI. */
  private targetList: Promise<readonly Target[]> | undefined;

  /**
   * @param sources - The caller, its targets and the call timeout.
   */
  constructor(private readonly sources: ExecuteHostSources) {}

  /** {@inheritDoc SandboxHost.targets} */
  async targets(): Promise<HostAnswer> {
    const listing = await this.listTargets();
    if (!listing.listed) {
      return listing.answer;
    }
    const value = listing.targets.map((target) => ({ name: target.name, kind: target.kind }));
    return { status: "succeeded", value };
  }

  /** {@inheritDoc SandboxHost.search} */
  async search(request: SearchRequest): Promise<HostAnswer> {
    return answerSearch(request);
  }

  /** {@inheritDoc SandboxHost.describe} */
  async describe(request: DescribeRequest): Promise<HostAnswer> {
    return answerDescribe(request);
  }

  /** {@inheritDoc SandboxHost.run} */
  async run(request: RunRequest, context: HostCallContext): Promise<HostAnswer> {
    const operation = tryParseOperation(request.operation);
    if (operation === undefined) {
      return refusal("invalid_operation", INVALID_OPERATION_WORDS);
    }
    const args = readRunArguments(request.args);
    if (args === undefined) {
      return refusal("invalid_arguments", INVALID_RUN_ARGUMENTS_WORDS);
    }
    const listing = await this.listTargets();
    if (!listing.listed) {
      return listing.answer;
    }
    const target = listing.targets.find((candidate) => candidate.name === request.target);
    if (target === undefined) {
      return refusal("unknown_target", UNKNOWN_TARGET_WORDS);
    }
    const timeoutMs = this.timeoutFor(context);
    const outcome = await callCatalogOperation(this.callerFor(context), {
      target,
      operation,
      ...args,
      timeoutMs,
    });
    return toRunAnswer(outcome);
  }

  /**
   * The tool's caller, as the sandbox: the gate refuses what a script may not do, records the
   * call under the tool's name, and the call is aborted when the script ends.
   */
  private callerFor(context: HostCallContext): GatedCaller {
    return { ...this.sources.caller, origin: "sandbox", signal: context.signal };
  }

  /** The call timeout, never past the script's deadline. */
  private timeoutFor(context: HostCallContext): number {
    const timeoutMs = Math.min(this.sources.callTimeoutMs, context.remainingMs);
    return Math.max(MIN_CALL_TIMEOUT_MS, timeoutMs);
  }

  /**
   * The caller's targets, or the answer for a listing that failed. A failed listing is not kept,
   * so a later call lists again.
   */
  private async listTargets(): Promise<TargetListing> {
    this.targetList ??= listVisibleTargets(this.sources.targets);
    try {
      return { listed: true, targets: await this.targetList };
    } catch (error) {
      this.targetList = undefined;
      return { listed: false, answer: listingFailure(error) };
    }
  }
}

/**
 * A listing that failed, in fixed words: its own message can carry the CLI's text.
 * `listVisibleTargets` wraps every error in a `TargetListingError`; were anything else thrown, the
 * answer would have no words, and the engine reports a host that answers so as `internal`.
 */
function listingFailure(error: unknown): HostAnswer {
  const { code } = error as TargetListingError;
  return { status: "failed", code, message: FAILURE_WORDS[code] };
}
