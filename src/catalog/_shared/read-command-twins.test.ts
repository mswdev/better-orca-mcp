import { describe, expect, it } from "vitest";
import { CLASSIFICATION_TABLE } from "../classification-table.js";
import { READ_COMMAND_TWINS } from "./read-command-twins.js";
import { getRpcCatalog } from "./rpc-catalog.js";

/** A dotted name in a reason, such as `mcpServers.list`; only names the RPC catalog has count. */
const DOTTED_NAME = /\b[a-z][A-Za-z0-9]*(?:\.[A-Za-z][A-Za-z0-9]*)+\b/g;

const rpc = getRpcCatalog();
const rows = new Map(CLASSIFICATION_TABLE.map((row) => [row.operation, row]));

/** The runtime methods a reason names. */
function methodsNamedIn(reason: string): string[] {
  const names = new Set(reason.match(DOTTED_NAME) ?? []);
  return [...names].filter((name) => rpc.findMethod(name) !== undefined);
}

/** Whether a method is classed stricter than `read`; an unclassified one needs `full`. */
function isStricterThanRead(method: string): boolean {
  return rows.get(`rpc:${method}`)?.operationClass !== "read";
}

/** Every `read` CLI command paired with each method its reason names that is classed stricter. */
function computedPairs(): string[] {
  return CLASSIFICATION_TABLE.filter(
    (row) => row.operation.startsWith("cli:") && row.operationClass === "read",
  ).flatMap((row) =>
    methodsNamedIn(row.reason)
      .filter(isStricterThanRead)
      .map((method) => `${row.operation} ${method}`),
  );
}

const reviewedPairs = READ_COMMAND_TWINS.map((twin) => `${twin.command} ${twin.method}`);

describe("READ_COMMAND_TWINS", () => {
  it("reviews every read command whose reason names a method classed stricter", () => {
    const pairs = computedPairs();

    const unreviewed = pairs.filter((pair) => !reviewedPairs.includes(pair));

    expect(pairs.length).toBeGreaterThan(0);
    expect(unreviewed).toEqual([]);
  });

  it("holds only pairs that still are such a pair", () => {
    const pairs = computedPairs();

    const stale = reviewedPairs.filter((pair) => !pairs.includes(pair));

    expect(stale).toEqual([]);
  });

  it("lists each pair once, with a reason and its source", () => {
    expect(new Set(reviewedPairs).size).toBe(reviewedPairs.length);
    for (const twin of READ_COMMAND_TWINS) {
      expect(twin.reason, twin.command).not.toBe("");
      expect(twin.source, twin.command).toMatch(/^src\/.+:\d/);
    }
  });

  it("counts a method with no row as stricter, since it needs the full tier", () => {
    expect(isStricterThanRead("no.suchMethod")).toBe(true);
  });

  it("finds only names the runtime-method catalog has", () => {
    const reason = "Calls mcpServers.list, then reads config.json and no.suchMethod.";

    const methods = methodsNamedIn(reason);

    expect(methods).toEqual(["mcpServers.list"]);
  });
});
