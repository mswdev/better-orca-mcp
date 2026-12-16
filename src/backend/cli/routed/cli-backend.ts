import { measureAnswer } from "../../_shared/answer-limits.js";
import { type AnswerRun, AnswerTurns } from "../../_shared/answer-turns.js";
import { assertUsableLimits } from "../../_shared/call-limits.js";
import { callError } from "../../_shared/error-shaping.js";
import { type OutputPage, OutputPageStore, type PageOwner } from "../../_shared/output-pages.js";
import type { BackendResult, BackendResultMeta, OrcaBackend } from "../../backend.js";
import { assertArgsMatchOperation, type BackendRequest, type CliArgs } from "../../request.js";
import type { CliCommandRunner, CliInvocationResult } from "../cli-invocation.js";
import { type ActsOnThisMachine, planCliCall } from "./call-plan.js";
import { assertSecondRuntimeServed, type ServedRuntimes } from "./second-runtime.js";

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
  /**
   * What decides whether a command that opens a second runtime may run (`SECOND_RUNTIME_ROWS`):
   * whether this machine's Orca is a target, the allow-list, and the registry's inventory.
   */
  readonly served: ServedRuntimes;
  /** Where truncated results wait to be read; a fresh store by default. */
  readonly pages?: OutputPageStore;
  /** The server's queue of answer steps; a queue of its own by default. */
  readonly turns?: AnswerTurns;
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
 * on this machine for paired targets, pins risky command options, refuses a command that would
 * open a runtime this server does not serve, and cuts long results into pages. It has no
 * `subscribe`.
 *
 * It renders every call in one order, which the policy gate relies on: name words, then
 * positionals, then flags as single `--name=value` tokens, then its own flags (see `planCliCall`).
 */
export class CliBackend implements OrcaBackend {
  /** Always `cli`. */
  readonly kind = "cli" as const;
  private readonly pages: OutputPageStore;
  private readonly turns: AnswerTurns;

  /**
   * @param options - Runner, predicate, default limits and page store.
   */
  constructor(private readonly options: CliBackendOptions) {
    this.pages = options.pages ?? new OutputPageStore();
    this.turns = options.turns ?? new AnswerTurns();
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
    const given = request.options?.answerRun;
    const run = given ?? this.turns.open(request.options?.signal);
    try {
      const outcome = await this.invoke(request, run);
      await run.turn("result");
      return this.result(outcome, call);
    } finally {
      if (given === undefined) {
        run.close();
      }
    }
  }

  /**
   * Plans the call, refuses it when it would open a runtime this server does not serve, and only
   * then runs the CLI.
   */
  private async invoke(request: BackendRequest, run: AnswerRun): Promise<CliInvocationResult> {
    const { secondRuntime, ...plan } = planCliCall(
      { target: request.target, operation: request.operation, args: request.args as CliArgs },
      this.options.actsOnThisMachine,
    );
    await assertSecondRuntimeServed(secondRuntime, this.options.served, plan.context);
    return this.options.runner.invoke({
      ...plan,
      timeoutMs: request.options?.timeoutMs ?? this.options.defaults.timeoutMs,
      // A long wait spends at most one ordinary call's time in line, then gets its whole time.
      ...(plan.isLongWait === true ? { lineTimeoutMs: this.options.defaults.timeoutMs } : {}),
      run,
      ...(request.options?.signal === undefined ? {} : { signal: request.options.signal }),
    });
  }

  /** The next page of an earlier result; never runs the CLI. */
  private storedPage(cursor: string, call: CallInProgress): BackendResult {
    const page = this.pages.nextPage(cursor, call.limitBytes, call.owner);
    if (page === undefined) {
      throw callError(call.owner, "invalid_arguments", "The cursor is unknown or has expired.");
    }
    return pageResult(page, call, undefined);
  }

  /**
   * The whole result when it fits the limit, else its first page. A result over
   * `MAX_ANSWER_BYTES` once redacted is refused (`measureAnswer`), never cut into pages.
   */
  private result(outcome: CliInvocationResult, call: CallInProgress): BackendResult {
    const text = JSON.stringify(outcome.result);
    if (measureAnswer(text, call.owner) <= call.limitBytes) {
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
