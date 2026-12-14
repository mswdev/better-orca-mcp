/**
 * What both live resources share: they read the live-event journal, for the caller, on every
 * target the caller may use, and are listed only while a paired target exists.
 */
import type { EventJournal, ViewReadRequest } from "../../events/event-journal.js";
import type { Target } from "../../fleet/target.js";
import { listVisibleTargets } from "../../policy/access/target-resolution.js";
import { AuditUnavailableError } from "../../policy/gate.js";
import type { ResourceRead } from "../_shared/define-resource.js";
import type { ResourceDependencies } from "../_shared/resource-context.js";

/** Said when the server keeps no journal. */
export const NO_JOURNAL_MESSAGE = "This server does not keep live events.";

/** Said when the caller may use no paired target. */
export const NO_PAIRED_TARGET_MESSAGE =
  "Live events need a paired target: the local Orca runtime's socket answers single calls only.";

/** A live resource's body when it cannot be read: the error, in a tool's words. */
export interface LiveReadError {
  readonly error: {
    /** `not_supported` when nothing here can be read; `internal` when the read went unrecorded. */
    readonly code: "not_supported" | "internal";
    readonly message: string;
    readonly retryable: false;
  };
}

/** What a live resource reads with: the journal and the request for this caller. */
export interface LiveRead {
  readonly journal: EventJournal;
  readonly request: ViewReadRequest;
}

/**
 * Whether a live resource is listed: when the server keeps a journal and the caller may use a
 * paired target.
 *
 * @param dependencies - The server's dependencies for this caller.
 * @returns True when a paired target exists.
 */
export async function hasPairedTarget(dependencies: ResourceDependencies): Promise<boolean> {
  if (dependencies.journal === undefined) {
    return false;
  }
  const targets = await listVisibleTargets(dependencies.targets);
  return targets.some((target) => target.kind === "paired");
}

/**
 * The journal and the read request for this caller, on every target it may use.
 *
 * @param read - The resource read.
 * @returns What to read with, or the error body when there is no journal or no paired target.
 * @throws TargetListingError when the targets cannot be listed.
 */
export async function prepareLiveRead(read: ResourceRead): Promise<LiveRead | LiveReadError> {
  const { dependencies, caller } = read;
  if (dependencies.journal === undefined) {
    return notSupported(NO_JOURNAL_MESSAGE);
  }
  const targets: readonly Target[] = await listVisibleTargets(dependencies.targets);
  if (!targets.some((target) => target.kind === "paired")) {
    return notSupported(NO_PAIRED_TARGET_MESSAGE);
  }
  const streamCaller = {
    auth: caller.auth,
    mode: caller.mode,
    tool: caller.tool,
    origin: "resource" as const,
  };
  return { journal: dependencies.journal, request: { caller: streamCaller, targets } };
}

/**
 * Reads the journal for a live resource. A read the audit log could not record becomes the same
 * error body a call refused for that reason gets, with no content.
 *
 * @param read - The journal read, which records itself before it returns.
 * @returns What the journal read, or the error body.
 */
export async function readRecorded<Result>(
  read: () => Promise<Result>,
): Promise<Result | LiveReadError> {
  try {
    return await read();
  } catch (error) {
    if (error instanceof AuditUnavailableError) {
      return { error: error.toClientError() };
    }
    throw error;
  }
}

/** Whether a prepared read is the error body. */
export function isLiveReadError<Value extends object>(
  value: Value | LiveReadError,
): value is LiveReadError {
  return "error" in value;
}

/** The error body for a read that is not supported here. */
function notSupported(message: string): LiveReadError {
  return { error: { code: "not_supported", message, retryable: false } };
}
