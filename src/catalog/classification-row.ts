import type { OperationClass } from "./operation.js";

/** One flag of an argument rule, with why it is or is not plain, from Orca's source. */
/**
 * A kind of value a plain flag may be limited to. `terminal-handle` is one `term_` handle, which
 * Orca resolves only to that terminal's own mailbox.
 */
export type PlainValueKind = "terminal-handle";

/** One flag of an argument rule, with the reason for its place there. */
export interface RuleFlag {
  /** The flag's name, without dashes. */
  readonly name: string;
  /** One line, naming the Orca source it was checked against. */
  readonly reason: string;
  /**
   * When set, the flag is plain only with a single value of this kind. Any other value, a repeated
   * flag or a bare switch makes the call not plain.
   */
  readonly plainValue?: PlainValueKind;
}

/**
 * Which calls of an operation keep its class. A call keeps the row's class only when its arguments
 * are known and every flag it passes, and every flag its positionals fill, is plain (with a value of
 * the flag's {@link RuleFlag.plainValue} kind, where it names one); every other
 * call has the class {@link ArgumentRule.otherwise}, which is stricter. Nothing a caller sends can
 * lower a class.
 */
export interface ArgumentRule {
  /** Flags that can do no more than the row's class allows. */
  readonly plainFlags: readonly RuleFlag[];
  /** Every other flag of the command at the pin, each with why it is not plain. */
  readonly otherFlags: readonly RuleFlag[];
  /** The class of any call that is not plain. */
  readonly otherwise: OperationClass;
}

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
  /** Which calls keep the class; without one, every call of the operation has it. */
  readonly argumentRule?: ArgumentRule;
}

/** The evidence for one row: why it has its class and where that was checked. */
export interface RowEvidence {
  /** One line. */
  readonly reason: string;
  /** Orca source paths, separated by `; `. */
  readonly source: string;
  /** Which calls keep the class, for an operation whose flags can do more than it allows. */
  readonly argumentRule?: ArgumentRule;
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
  const row = { operation, operationClass, reason: evidence.reason, source: evidence.source };
  return evidence.argumentRule === undefined
    ? row
    : { ...row, argumentRule: evidence.argumentRule };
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
