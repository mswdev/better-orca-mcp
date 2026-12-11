import type { BackendResult, BackendResultMeta, OrcaBackend } from "../../backend.js";
import {
  assertArgsMatchOperation,
  type BackendCallOptions,
  type BackendRequest,
  type CliArgs,
} from "../../request.js";
import type { CliCommandRunner, CliInvocationResult } from "../cli-invocation.js";
import { type CallContext, callError } from "../error-mapping.js";
import { type ActsOnThisMachine, planCliCall } from "./call-plan.js";
import { type OutputPage, OutputPageStore, type PageOwner } from "./output-pages.js";

/** The smallest page: the longest UTF-8 character, so every page holds at least one. */
export const MIN_PAGE_BYTES = 4;
/** The longest delay Node's timers honour; a longer one fires at once. */
export const MAX_TIMEOUT_MS = 2_147_483_647;

/** Limits used when a request sets none. */
export interface CliCallDefaults {
  /** `ORCA_MCP_CALL_TIMEOUT_MS`. */
  readonly timeoutMs: number;
  /** `ORCA_MCP_OUTPUT_LIMIT_BYTES`. */
  readonly outputLimitBytes: number;
}

/** Everything a {@link CliBackend} needs. */
export interface CliBackendOptions {
  /** Runs rendered invocations (see `createCliInvoker`). */
  readonly runner: CliCommandRunner;
  /** The catalog's predicate for operations that act on this machine. Required. */
  readonly actsOnThisMachine: ActsOnThisMachine;
  readonly defaults: CliCallDefaults;
  /** Where truncated results wait to be read; a fresh store by default. */
  readonly pages?: OutputPageStore;
}

/** One call in progress, for building its result. */
interface CallInProgress {
  readonly owner: PageOwner;
  readonly limitBytes: number;
  readonly startedAt: number;
}

/**
 * The CLI backend: runs one `cli:` operation on one target through the Orca CLI. It chooses the
 * routing itself (callers only name the target), refuses selection flags and operations that act
 * on this machine for paired targets, pins risky command options, and cuts long results into
 * pages. It has no `subscribe`.
 *
 * It renders every call in one order, which the policy gate relies on: name words, then
 * positionals, then flags as single `--name=value` tokens, then its own flags (see `planCliCall`).
 */
export class CliBackend implements OrcaBackend {
  /** Always `cli`. */
  readonly kind = "cli" as const;
  private readonly pages: OutputPageStore;

  /**
   * @param options - Runner, predicate, default limits and page store.
   */
  constructor(private readonly options: CliBackendOptions) {
    this.pages = options.pages ?? new OutputPageStore();
  }

  /** {@inheritDoc OrcaBackend.call} */
  async call(request: BackendRequest): Promise<BackendResult> {
    assertArgsMatchOperation(request);
    assertUsableLimits(request.options, {
      target: request.target.name,
      operation: request.operation,
    });
    const call: CallInProgress = {
      owner: { target: request.target.name, operation: request.operation },
      limitBytes: request.options?.outputLimitBytes ?? this.options.defaults.outputLimitBytes,
      startedAt: performance.now(),
    };
    const cursor = request.options?.cursor;
    if (cursor !== undefined) {
      return this.storedPage(cursor, call);
    }
    const plan = planCliCall(
      { target: request.target, operation: request.operation, args: request.args as CliArgs },
      this.options.actsOnThisMachine,
    );
    const outcome = await this.options.runner.invoke({
      ...plan,
      timeoutMs: request.options?.timeoutMs ?? this.options.defaults.timeoutMs,
      ...(request.options?.signal === undefined ? {} : { signal: request.options.signal }),
    });
    return this.result(outcome, call);
  }

  /** The next page of an earlier result; never runs the CLI. */
  private storedPage(cursor: string, call: CallInProgress): BackendResult {
    const page = this.pages.nextPage(cursor, call.limitBytes, call.owner);
    if (page === undefined) {
      throw callError(call.owner, "invalid_arguments", "The cursor is unknown or has expired.");
    }
    return pageResult(page, call, undefined);
  }

  /** The whole result when it fits the limit, else its first page. */
  private result(outcome: CliInvocationResult, call: CallInProgress): BackendResult {
    const text = JSON.stringify(outcome.result);
    if (Buffer.byteLength(text, "utf8") <= call.limitBytes) {
      return { data: outcome.result, meta: meta(call, { truncated: false }, outcome.runtimeId) };
    }
    const page = this.pages.firstPage(text, call.limitBytes, call.owner);
    return pageResult(page, call, outcome.runtimeId);
  }
}

/** One page of a long result: the page's text, with the cursor to the next page when kept. */
function pageResult(
  page: OutputPage,
  call: CallInProgress,
  runtimeId: string | undefined,
): BackendResult {
  const paging = {
    truncated: page.truncated,
    ...(page.nextCursor === undefined ? {} : { nextCursor: page.nextCursor }),
  };
  return { data: page.text, meta: meta(call, paging, runtimeId) };
}

/** Builds a result's meta. */
function meta(
  call: CallInProgress,
  paging: Pick<BackendResultMeta, "truncated" | "nextCursor">,
  runtimeId: string | undefined,
): BackendResultMeta {
  return {
    target: call.owner.target,
    operation: call.owner.operation,
    backend: "cli",
    durationMs: Math.round(performance.now() - call.startedAt),
    ...paging,
    ...(runtimeId === undefined ? {} : { runtimeId }),
  };
}

/**
 * Refuses limits the backend cannot honour: a page smaller than one character, or a timeout that
 * is not a whole number of milliseconds a timer can wait.
 */
function assertUsableLimits(options: BackendCallOptions | undefined, context: CallContext): void {
  const { outputLimitBytes, timeoutMs } = options ?? {};
  if (outputLimitBytes !== undefined && !isWholeNumberBetween(outputLimitBytes, MIN_PAGE_BYTES)) {
    throw callError(
      context,
      "invalid_arguments",
      `outputLimitBytes must be at least ${MIN_PAGE_BYTES}.`,
    );
  }
  if (timeoutMs !== undefined && !isWholeNumberBetween(timeoutMs, 1, MAX_TIMEOUT_MS)) {
    throw callError(context, "invalid_arguments", "timeoutMs must be a positive whole number.");
  }
}

/** True for a whole number from `minimum` to `maximum`. */
function isWholeNumberBetween(
  value: number,
  minimum: number,
  maximum = Number.MAX_SAFE_INTEGER,
): boolean {
  return Number.isSafeInteger(value) && value >= minimum && value <= maximum;
}
