import { describe, expect, it } from "vitest";
import { describeOperation } from "../../catalog/describe/operation-description.js";
import { answerDescribe, answerSearch, tryParseOperation } from "./catalog-answers.js";
import {
  INVALID_OPERATION_WORDS,
  INVALID_SEARCH_OPTIONS_WORDS,
  RPC_NOT_CONNECTED_WORDS,
  UNKNOWN_OPERATION_WORDS,
} from "./failure-words.js";

describe("answerSearch", () => {
  it("names each match by the address orca.describe and orca.run take, with its class", () => {
    const answer = answerSearch({ query: "list worktrees", options: { limit: 2 } });

    expect(answer).toMatchObject({ status: "succeeded" });
    const matches = answer.status === "succeeded" ? (answer.value as { operation: string }[]) : [];
    expect(matches).toHaveLength(2);
    expect(matches[0]).toEqual({
      operation: "cli:worktree list",
      summary: expect.any(String),
      operationClass: "read",
    });
  });

  it("finds an entry point Orca runs before its parser only when refused commands are asked for", () => {
    const answer = answerSearch({ query: "stdio bridge", options: { includeRefused: true } });

    const matches = answer.status === "succeeded" ? (answer.value as unknown[]) : [];
    expect(matches).toContainEqual({
      operation: "cli:mcp stdio-bridge",
      summary: "",
      operationClass: "self",
    });
    expect(answerSearch({ query: "stdio bridge" })).toEqual({ status: "succeeded", value: [] });
  });

  it("refuses options it does not accept", () => {
    expect(answerSearch({ query: "x", options: { limit: 0 } })).toEqual({
      status: "refused",
      code: "invalid_arguments",
      message: INVALID_SEARCH_OPTIONS_WORDS,
    });
  });
});

describe("answerDescribe", () => {
  it("describes an operation with the catalog's own description, and notes its address", () => {
    const answer = answerDescribe({ operation: "cli:worktree list" });

    expect(answer).toEqual({
      status: "succeeded",
      value: describeOperation({ surface: "cli", name: "worktree list" }),
      note: { operation: "cli:worktree list" },
    });
  });

  it.each([
    [
      "an address that does not parse",
      "worktree list",
      "invalid_operation",
      INVALID_OPERATION_WORDS,
    ],
    ["an rpc: address", "rpc:status.get", "not_supported", RPC_NOT_CONNECTED_WORDS],
    [
      "a command the catalog does not have",
      "cli:no such thing",
      "unknown_operation",
      UNKNOWN_OPERATION_WORDS,
    ],
  ])("refuses %s", (_case, operation, code, message) => {
    expect(answerDescribe({ operation })).toEqual({ status: "refused", code, message });
  });
});

describe("tryParseOperation", () => {
  it("parses an address, and gives undefined for one that does not parse", () => {
    expect(tryParseOperation("cli:worktree list")).toEqual({
      surface: "cli",
      name: "worktree list",
    });
    expect(tryParseOperation("shell:ls")).toBeUndefined();
  });
});
