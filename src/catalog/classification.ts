import type { ArgumentRule } from "./classification-row.js";
import type { OperationAddress, OperationClass } from "./operation.js";

/**
 * Looks up the checked-in class of an operation. The table itself is built in a later
 * milestone; this is the seam the policy gate reads it through.
 *
 * Default deny: `undefined` means unclassified, and the gate then requires the `full` tier.
 */
export interface ClassificationLookup {
  /**
   * Returns the class of one operation.
   *
   * @param address - The operation.
   * @returns Its class, or `undefined` when it is unclassified.
   */
  lookup(address: OperationAddress): OperationClass | undefined;

  /**
   * Returns which calls of one operation keep its class (see `classifyCall`). Required, so that no
   * lookup can class a call by its operation alone and let a call with a flag that does more keep
   * the operation's class.
   *
   * @param address - The operation.
   * @returns The rule, or `undefined` when every call of the operation has its class.
   */
  argumentRule(address: OperationAddress): ArgumentRule | undefined;
}
