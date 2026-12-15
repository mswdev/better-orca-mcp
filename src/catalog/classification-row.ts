import type { OperationClass } from "./operation.js";

/**
 * A kind of value a plain flag may be limited to. `terminal-handle` is one `term_` handle, which
 * Orca resolves only to that terminal's own mailbox. `conversation-scope` is exactly
 * `conversation`, the session-search scope that matches only what people and agents wrote.
 */
export type PlainValueKind = "terminal-handle" | "conversation-scope";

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
 * One parameter path of a runtime method's rule, with the reason for its place there. A path names
 * a value inside the method's `params` object: property names joined by `.`, with `[]` after the
 * name of a list for each of its elements, such as `answers[].optionIds[]`.
 */
export interface RuleParameter {
  /** The path, as above. */
  readonly path: string;
  /** One line, naming the Orca source it was checked against. */
  readonly reason: string;
}

/**
 * Which calls of a runtime method keep its class, by the parameters they pass. A call keeps the
 * row's class only when its `params` is one plain JSON object and the path of every value in it is
 * one of {@link ParameterRule.plainPaths}; every other call has the rule's
 * {@link ArgumentRule.otherwise} class.
 */
export interface ParameterRule {
  /** Parameter paths that can do no more than the row's class allows. */
  readonly plainPaths: readonly RuleParameter[];
  /** Every other parameter path of the method at the pin, each with why it is not plain. */
  readonly otherPaths: readonly RuleParameter[];
}

/**
 * Which calls of an operation keep its class. A call keeps the row's class only when its arguments
 * are known and every flag it passes, and every flag its positionals fill, is plain (with a value of
 * the flag's {@link RuleFlag.plainValue} kind, where it names one), and, when the rule names
 * {@link ArgumentRule.requiresOneOf}, it passes one of those flags; every other call has the class
 * {@link ArgumentRule.otherwise}, which is stricter. A runtime method's rule names no flags: it
 * decides by {@link ArgumentRule.parameters} instead. Nothing a caller sends can lower a class.
 */
export interface ArgumentRule {
  /** Flags that can do no more than the row's class allows. */
  readonly plainFlags: readonly RuleFlag[];
  /** Every other flag of the command at the pin, each with why it is not plain. */
  readonly otherFlags: readonly RuleFlag[];
  /** The class of any call that is not plain. */
  readonly otherwise: OperationClass;
  /**
   * For an operation whose default does more than its class allows: plain flags of which a call
   * must pass at least one, itself or through a positional that fills it, to keep the row's class.
   * A call that passes none has the class `otherwise`, so leaving a flag out never keeps the
   * class. A flag given as an empty list is not passed: the backend renders no token for it.
   * Without this field, no flag is required.
   */
  readonly requiresOneOf?: readonly string[];
  /**
   * For a runtime method only: the parameter paths that keep the row's class. A runtime method's
   * row with a rule but no parameters gives every call the class `otherwise`.
   */
  readonly parameters?: ParameterRule;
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
