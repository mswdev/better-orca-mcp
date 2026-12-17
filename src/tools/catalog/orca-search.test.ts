import { describe, expect, it } from "vitest";
import { MAX_SEARCH_LIMIT } from "../../catalog/search/command-search.js";
import { FakePolicyGate, FakeTargetRegistry } from "../../test-support/gate/gate-fakes.js";
import {
  callToolOnce,
  errorOf,
  type ToolServerSetup,
} from "../../test-support/gate/tool-client.js";
import { FAKE_CLI_VERSION, fakeInstalledReader } from "../../test-support/installed-cli.js";
import { createOrcaSearchTool } from "./orca-search.js";

/**
 * A server with only orca_search, reading the installed CLI's list from the recorded one; its gate
 * refuses everything, and is never called.
 */
function setup(variables: Record<string, string> = {}): ToolServerSetup & { gate: FakePolicyGate } {
  const gate = new FakePolicyGate(() => {
    throw new Error("orca_search must not reach the gate");
  });
  const reader = fakeInstalledReader();
  const tool = createOrcaSearchTool(() => reader.read);
  return { tools: [tool], gate, targets: new FakeTargetRegistry([]), variables };
}

/** The operations of a search result. */
function operationsOf(result: { structuredContent?: Record<string, unknown> }): string[] {
  const commands = (result.structuredContent?.commands ?? []) as { operation: string }[];
  return commands.map((command) => command.operation);
}

describe("orca_search", () => {
  it("finds commands for a request in words, best first, with their class, reaching no Orca", async () => {
    const server = setup();

    const result = await callToolOnce(server, "orca_search", { query: "list worktrees", limit: 3 });

    expect(operationsOf(result)[0]).toBe("cli:worktree list");
    expect(result.structuredContent?.commands).toContainEqual(
      expect.objectContaining({ operation: "cli:worktree list", operationClass: "read" }),
    );
    expect(server.gate.calls).toEqual([]);
  });

  it("pages through every match with the cursor", async () => {
    const server = setup();
    const first = await callToolOnce(server, "orca_search", { query: "worktree", limit: 2 });

    const second = await callToolOnce(server, "orca_search", {
      query: "worktree",
      limit: 2,
      cursor: first.structuredContent?.nextCursor,
    });

    expect(operationsOf(first)).toHaveLength(2);
    expect(operationsOf(second)).toHaveLength(2);
    expect(operationsOf(second)).not.toContain(operationsOf(first)[0]);
  });

  it("refuses a cursor from another query", async () => {
    const server = setup();
    const first = await callToolOnce(server, "orca_search", { query: "worktree", limit: 1 });

    const result = await callToolOnce(server, "orca_search", {
      query: "terminal",
      cursor: first.structuredContent?.nextCursor,
    });

    expect(errorOf(result)).toMatchObject({ code: "invalid_arguments" });
  });

  it("leaves out hidden and refused commands unless asked", async () => {
    const server = setup();

    const plain = await callToolOnce(server, "orca_search", { query: "claude teams" });
    const all = await callToolOnce(server, "orca_search", {
      query: "claude teams",
      includeRefused: true,
      includeHidden: true,
    });

    expect(operationsOf(plain)).not.toContain("cli:claude-teams");
    expect(operationsOf(all)).toContain("cli:claude-teams");
  });

  it("says why a refused command is refused and what to use instead, and nothing on another", async () => {
    const server = setup();

    const result = await callToolOnce(server, "orca_search", {
      query: "pair a phone",
      includeRefused: true,
    });

    const commands = (result.structuredContent?.commands ?? []) as Record<string, unknown>[];
    const pair = commands.find((command) => command.operation === "cli:pair");
    const devices = commands.find((command) => command.operation === "cli:pair devices");
    expect(pair?.refusal).toContain("Run `orca pair` on that machine itself");
    expect(devices).toBeDefined();
    expect(devices).not.toHaveProperty("refusal");
  });

  it("leaves out runtime methods unless asked", async () => {
    const server = setup();
    const query = { query: "git diff", limit: MAX_SEARCH_LIMIT };

    const plain = operationsOf(await callToolOnce(server, "orca_search", query));
    const withMethods = operationsOf(
      await callToolOnce(server, "orca_search", { ...query, includeMethods: true }),
    );

    expect(plain.every((operation) => operation.startsWith("cli:"))).toBe(true);
    expect(withMethods).toContain("rpc:git.diff");
  });

  it.each([
    { surface: "rpc", includeMethods: false },
    { surface: "cli", includeMethods: true },
  ])("lists only the $surface surface when asked", async ({ surface, includeMethods }) => {
    const server = setup();

    const result = await callToolOnce(server, "orca_search", {
      query: "git diff",
      surface,
      includeMethods,
    });

    expect(operationsOf(result).length).toBeGreaterThan(0);
    expect(operationsOf(result).every((op) => op.startsWith(`${surface}:`))).toBe(true);
  });

  it("refuses a cursor from a search of another surface", async () => {
    const server = setup();
    const first = await callToolOnce(server, "orca_search", { query: "git", limit: 1 });

    const result = await callToolOnce(server, "orca_search", {
      query: "git",
      surface: "rpc",
      cursor: first.structuredContent?.nextCursor,
    });

    expect(errorOf(result)).toMatchObject({ code: "invalid_arguments" });
  });

  it("finds nothing for a request with no matching word", async () => {
    const result = await callToolOnce(setup(), "orca_search", { query: "zzzqqq" });

    expect(result.structuredContent).toEqual({
      commands: [],
      installedCli: { compared: true, version: FAKE_CLI_VERSION },
    });
  });

  it.each([
    ["an empty query", { query: "   " }],
    ["a limit above the maximum", { query: "worktree", limit: MAX_SEARCH_LIMIT + 1 }],
  ])("refuses %s", async (_label, args) => {
    expect(errorOf(await callToolOnce(setup(), "orca_search", args))).toMatchObject({
      code: "invalid_arguments",
    });
  });
});
