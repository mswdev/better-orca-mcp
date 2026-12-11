import type { ClassificationLookup } from "./classification.js";
import type { ArgumentRule } from "./classification-row.js";
import { CLASSIFICATION_TABLE, type ClassificationEntry } from "./classification-table.js";
import {
  formatOperationAddress,
  type OperationAddress,
  type OperationClass,
  parseOperationAddress,
} from "./operation.js";

/**
 * Builds a lookup from table rows. Each row's address is parsed, so a malformed or duplicated
 * row fails at startup instead of silently leaving an operation unclassified.
 *
 * @param entries - Table rows; the checked-in {@link CLASSIFICATION_TABLE} by default.
 * @returns A lookup that answers from the rows only, with each row's argument rule. Any other
 *   operation is unclassified.
 * @throws Error when a row's address is malformed or appears twice.
 */
export function createClassificationLookup(
  entries: readonly ClassificationEntry[] = CLASSIFICATION_TABLE,
): ClassificationLookup {
  const classes = new Map<string, OperationClass>();
  const rules = new Map<string, ArgumentRule>();
  for (const row of entries) {
    const key = formatOperationAddress(parseOperationAddress(row.operation));
    if (classes.has(key)) {
      throw new Error(`Duplicate classification for ${key}`);
    }
    classes.set(key, row.operationClass);
    if (row.argumentRule !== undefined) {
      rules.set(key, row.argumentRule);
    }
  }
  // Keys are built the way formatOperationAddress builds them; a malformed address never matches.
  return {
    lookup: (address) => classes.get(`${address.surface}:${address.name}`),
    argumentRule: (address) => rules.get(`${address.surface}:${address.name}`),
  };
}

/** The lookup over the checked-in table, built once. */
const CHECKED_IN_LOOKUP = createClassificationLookup();

/**
 * The classification lookup the server uses: the checked-in table.
 *
 * @returns The shared lookup over {@link CLASSIFICATION_TABLE}.
 */
export function getClassificationLookup(): ClassificationLookup {
  return CHECKED_IN_LOOKUP;
}

/**
 * Whether an operation acts on the machine running this server whatever target is named (class
 * `self`). The CLI backend refuses these for a paired target, because Orca would run them here
 * instead. This is the only list of such operations in the server: it reads the checked-in table.
 *
 * @param address - The operation.
 * @returns True when the checked-in table classes it `self`.
 */
export function isSelfOperation(address: OperationAddress): boolean {
  return CHECKED_IN_LOOKUP.lookup(address) === "self";
}

/**
 * Returns the operations a lookup leaves unclassified. The default-deny test feeds the curated
 * operations through it, and the full CLI and RPC catalogs will be fed through it too: any result
 * is an operation that only the `full` tier may run.
 *
 * @param operations - The operations to check.
 * @param lookup - The lookup to ask; the checked-in table by default.
 * @returns The unclassified operations, in input order.
 */
export function findUnclassifiedOperations(
  operations: readonly OperationAddress[],
  lookup: ClassificationLookup = CHECKED_IN_LOOKUP,
): OperationAddress[] {
  return operations.filter((address) => lookup.lookup(address) === undefined);
}
