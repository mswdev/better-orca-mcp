import { describe, expect, it } from "vitest";
import { findUnclassifiedOperations } from "../classification-lookup.js";
import { CLASSIFICATION_TABLE } from "../classification-table.js";
import { parseOperationAddress } from "../operation.js";
import { getRpcCatalog } from "./rpc-catalog.js";
import { PENDING_RPC_METHODS } from "./rpc-pending.js";

/**
 * The most names the pending list may hold. Lower it when a family lands; raising it needs a
 * reviewed reason, such as a new pin that registers new methods.
 */
const PENDING_CEILING = 1102;

const catalog = getRpcCatalog();

/** The runtime method names the table classifies. */
function classifiedNames(): string[] {
  return CLASSIFICATION_TABLE.map((row) => parseOperationAddress(row.operation))
    .filter((address) => address.surface === "rpc")
    .map((address) => address.name);
}

/** Sorts names by UTF-16 code units, the order the list is kept in. */
function sortedNames(names: readonly string[]): string[] {
  return [...names].sort((left, right) => Number(left > right) - Number(left < right));
}

describe("default deny for runtime methods", () => {
  it("classifies or lists as pending every method at the pin, and nothing else", () => {
    const covered = sortedNames([...classifiedNames(), ...PENDING_RPC_METHODS]);

    expect(covered).toEqual(sortedNames(catalog.names));
  });

  it("lists no classified method as pending", () => {
    const classified = new Set(classifiedNames());

    const both = PENDING_RPC_METHODS.filter((name) => classified.has(name));

    expect(both).toEqual([]);
  });

  it("keeps the list sorted, with each name once", () => {
    expect(PENDING_RPC_METHODS).toEqual(sortedNames([...new Set(PENDING_RPC_METHODS)]));
  });

  it("does not let the list grow", () => {
    expect(PENDING_RPC_METHODS.length).toBeLessThanOrEqual(PENDING_CEILING);
  });

  it("leaves every pending method unclassified, so only the full tier may call it", () => {
    const pending = PENDING_RPC_METHODS.map((name) => ({ surface: "rpc" as const, name }));

    expect(findUnclassifiedOperations(pending)).toEqual(pending);
  });
});
