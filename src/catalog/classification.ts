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
  classify(address: OperationAddress): OperationClass | undefined;
}
