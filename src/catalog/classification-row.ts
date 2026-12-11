import type { OperationClass } from "./operation.js";

/** One row of the classification table. */
export interface ClassificationEntry {
  /** The operation's string form, for example `cli:agent list`. */
  readonly operation: string;
  /** Its class. */
  readonly operationClass: OperationClass;
  /** Why it has that class, in one line. */
  readonly reason: string;
  /**
   * The Orca source the class was checked against, at the pinned commit (`orca-pin.json`): the
   * command's spec, its handler and any file the reason depends on, relative to the Orca repository.
   */
  readonly source: string;
}

/** The evidence for one row: why it has its class and where that was checked. */
export interface RowEvidence {
  /** One line. */
  readonly reason: string;
  /** Orca source paths, separated by `; `. */
  readonly source: string;
}

/**
 * Builds one row.
 *
 * @param operation - The operation's string form, such as `cli:worktree rm`.
 * @param operationClass - Its class.
 * @param evidence - Reason and Orca source.
 * @returns The row.
 */
export function entry(
  operation: string,
  operationClass: OperationClass,
  evidence: RowEvidence,
): ClassificationEntry {
  return { operation, operationClass, reason: evidence.reason, source: evidence.source };
}

/**
 * Builds one `self` row: an operation that acts on the machine running this server whatever
 * target is named.
 *
 * @param operation - The operation's string form.
 * @param evidence - Reason and Orca source.
 * @returns The row.
 */
export function self(operation: string, evidence: RowEvidence): ClassificationEntry {
  return entry(operation, "self", evidence);
}
