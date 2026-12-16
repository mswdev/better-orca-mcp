import type { OperationAddress } from "../catalog/operation.js";
import type { ExecutionHost } from "../fleet/execution-host.js";
import type { Target } from "../fleet/target.js";
import type { AnswerRun } from "./_shared/answer-turns.js";
import { OrcaBackendError } from "./errors.js";

/**
 * CLI flags that choose which machine a command runs on, or reach another machine from it. Only
 * the backend chooses the target, so callers can never pass these:
 *
 * - `--environment` and `--pairing-code` select a pairing.
 * - `--host` can select a paired server as well as an SSH machine; `--project-host-setup` picks a
 *   project setup bound to a host, so it is in the same class.
 * - `--parent-environment` makes `worktree create` and `worktree set` look up the parent worktree
 *   over a second connection, to another environment.
 * - `--include-remote` makes `orchestration worker-list` add connected servers' workers.
 * - `--on` and `--on-client` reroute `orchestration` commands to another machine.
 *
 * The backend sets `--host` itself, only from {@link CliArgs.executionHost} and only as `local`
 * or `ssh:<id>` (see `formatExecutionHostFlag`).
 *
 * Orca reference (pinned commit): the global flags in `src/shared/cli/cli-argument-boundary.ts`;
 * `src/cli/workspaces/worktree-project-target.ts`, `src/cli/workspaces/worktree-parent-fields.ts`,
 * `src/cli/orchestration/workers/worker-terminal-handlers.ts` and the specs in `src/cli/specs/`.
 */
export const TARGET_SELECTION_FLAGS = [
  "environment",
  "pairing-code",
  "host",
  "project-host-setup",
  "parent-environment",
  "include-remote",
  "on",
  "on-client",
] as const;

/** One of {@link TARGET_SELECTION_FLAGS}. */
export type TargetSelectionFlag = (typeof TARGET_SELECTION_FLAGS)[number];

/** A CLI flag value: `true` for a bare flag, a string for a valued flag, a list for a repeatable one. */
export type CliFlagValue = true | string | readonly string[];

/**
 * CLI flags by name, without the leading `--`. The type refuses the target-selection flags at
 * compile time; the CLI backend also refuses them at runtime with `target_selection_rejected`.
 */
export type CliFlags = Readonly<Record<string, CliFlagValue>> & {
  readonly [Flag in TargetSelectionFlag]?: never;
};

/** Arguments for a CLI command. The backend adds `--json` and the target selection itself. */
export interface CliArgs {
  readonly kind: "cli";
  /** Positional arguments after the command path. */
  readonly positionals: readonly string[];
  /** Flags, by name without `--`. */
  readonly flags: CliFlags;
  /**
   * Where inside the target's runtime the command runs: its own machine or one of its saved SSH
   * targets. The backend renders it as `--host local` or `--host ssh:<id>`; omitted, no `--host`
   * is passed. It can never name another runtime.
   */
  readonly executionHost?: ExecutionHost;
}

/** Parameters for a runtime RPC method. */
export interface RpcArgs {
  readonly kind: "rpc";
  /** The method's params object, or `undefined` for methods that take none. */
  readonly params?: Readonly<Record<string, unknown>>;
}

/** Arguments for one call; `kind` must equal the operation's surface. */
export type BackendArgs = CliArgs | RpcArgs;

/** Limits and controls for one call. Unset values fall back to the configured defaults. */
export interface BackendCallOptions {
  /** Give up after this long, with a `timeout` error. */
  readonly timeoutMs?: number;
  /** Abort the call, with a `cancelled` error. */
  readonly signal?: AbortSignal;
  /** Return at most this many bytes of output; the rest is reachable through `nextCursor`. */
  readonly outputLimitBytes?: number;
  /** Continue a truncated result from the cursor a previous call returned. */
  readonly cursor?: string;
  /**
   * The call's turns for the heavy steps of reading its answer, opened by the caller from the
   * server's `AnswerTurns` and closed by it once the answer's last step has run. A backend called
   * without one opens and closes its own, so the steps take turns either way.
   */
  readonly answerRun?: AnswerRun;
}

/**
 * One call to Orca. `target` is the only way to choose where it runs: there is deliberately no
 * environment, host or pairing field, and {@link CliFlags} refuses the CLI's own selection flags.
 */
export interface BackendRequest {
  /** Where the call runs. */
  readonly target: Target;
  /** What to run. */
  readonly operation: OperationAddress;
  /** Its arguments, matching `operation.surface`. */
  readonly args: BackendArgs;
  /** Limits and controls. */
  readonly options?: BackendCallOptions;
}

/**
 * Checks that a request's arguments fit its operation's surface.
 *
 * @param request - The request to check.
 * @throws OrcaBackendError with code `invalid_arguments` when `args.kind` differs from
 *   `operation.surface`.
 */
export function assertArgsMatchOperation(request: BackendRequest): void {
  if (request.args.kind === request.operation.surface) {
    return;
  }
  throw new OrcaBackendError({
    code: "invalid_arguments",
    message: `This operation takes ${request.operation.surface} arguments.`,
    target: request.target.name,
    operation: request.operation,
  });
}
