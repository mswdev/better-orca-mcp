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
   * Returns which calls of one operation keep its class (see `classifyCall`). The server's lookup,
   * over the checked-in table, always has this method. A lookup without it classes by operation
   * alone: every call has the operation's class. It is optional only so that test fakes written
   * before argument rules existed stay valid.
   *
   * @param address - The operation.
   * @returns The rule, or `undefined` when every call of the operation has its class.
   */
  argumentRule?(address: OperationAddress): ArgumentRule | undefined;
}
