import { describe, expect, it } from "vitest";
import type { OperationAddress } from "../../catalog/operation.js";
import { withoutDroppedResultKeys } from "./result-shaping.js";

const SEARCH: OperationAddress = { surface: "cli", name: "search" };
const ANSWER = {
  kind: "results",
  hits: [],
  page: { cursor: null, hasMore: false },
  durationMs: 3.2,
};

describe("withoutDroppedResultKeys", () => {
  it("drops Orca's timing figure from a search answer, keeping everything else", () => {
    const result = withoutDroppedResultKeys(ANSWER, SEARCH);

    expect(result).toEqual({ kind: "results", hits: [], page: { cursor: null, hasMore: false } });
  });

  it("drops it only at the top level", () => {
    const nested = { kind: "results", hits: [{ durationMs: 1 }], durationMs: 2 };

    const result = withoutDroppedResultKeys(nested, SEARCH);

    expect(result).toEqual({ kind: "results", hits: [{ durationMs: 1 }] });
  });

  it.each([
    ["another command", { surface: "cli", name: "worktree list" }],
    ["the runtime method a search calls", { surface: "rpc", name: "aiVault.searchSessions" }],
  ] as const)("leaves a key of the same name in an answer of %s", (_label, operation) => {
    const result = withoutDroppedResultKeys(ANSWER, operation);

    expect(result).toBe(ANSWER);
  });

  it.each([
    ["no such key", { kind: "results", hits: [] }],
    ["a list", [{ durationMs: 1 }]],
    ["a string", "durationMs"],
    ["null", null],
  ])("passes a search answer with %s as it is", (_label, answer) => {
    const result = withoutDroppedResultKeys(answer, SEARCH);

    expect(result).toEqual(answer);
  });
});
