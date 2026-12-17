import { describe, expect, it } from "vitest";
import type { CliVersionReading } from "../../backend/cli/cli-version.js";
import {
  type AgentContextReading,
  INSTALLED_LIST_PROBLEMS,
} from "../../catalog/installed/agent-context.js";
import { MAX_INSTALLED_ONLY_COMMANDS } from "../../catalog/installed/installed-merge.js";
import { InstalledCatalogCache } from "../../policy/access/installed-cli/installed-catalog.js";
import type { InstalledCatalogView } from "../../policy/access/installed-cli/installed-view.js";
import { INSTALLED_LIST_PROBLEM_WORDS } from "../../policy/access/installed-cli/installed-words.js";
import type { TransportMode } from "../../policy/tier.js";
import { FakePolicyGate, FakeTargetRegistry } from "../../test-support/gate/gate-fakes.js";
import {
  callToolOnce,
  errorOf,
  type ToolServerSetup,
} from "../../test-support/gate/tool-client.js";
import {
  driftedAgentContext,
  FAKE_CLI_VERSION,
  failedView,
  fakeInstalledReader,
  listedCommand,
  recordedAgentContext,
  viewOf,
} from "../../test-support/installed-cli.js";
import { createOrcaSearchTool, ORCA_SEARCH_TOOL } from "./orca-search.js";

/** One command as the tool shows it. */
type Match = Record<string, unknown> & { operation: string };

/** A server with only orca_search, reading the installed CLI's list from a reader. */
function setupWith(
  read: () => Promise<InstalledCatalogView>,
  variables: Record<string, string> = {},
): ToolServerSetup {
  const gate = new FakePolicyGate(() => {
    throw new Error("orca_search must not reach the gate");
  });
  const tool = createOrcaSearchTool(() => read);
  return { tools: [tool], gate, targets: new FakeTargetRegistry([]), variables };
}

/** A server whose installed CLI's list is one view. */
function setupView(view: InstalledCatalogView, mode: TransportMode = "stdio"): ToolServerSetup {
  return { ...setupWith(fakeInstalledReader(view).read), mode };
}

/** The commands of a search result. */
function commandsOf(result: { structuredContent?: Record<string, unknown> }): Match[] {
  return (result.structuredContent?.commands ?? []) as Match[];
}

/** The command a result lists under an address. */
function matchFor(result: { structuredContent?: Record<string, unknown> }, operation: string) {
  return commandsOf(result).find((command) => command.operation === operation);
}

/** A drifted list: one command gone, one renamed, two new (one folding into a pinned command). */
const DRIFTED = viewOf(
  driftedAgentContext({
    drop: ["worktree list", "worktree rm"],
    add: [
      listedCommand("worktree delete", "Delete a worktree", [["worktree", "rm"]]),
      listedCommand("worktree teleport", "Moves a worktree. orca://pair?code=FAKEPAIRINGCODE0000"),
      listedCommand("status deepdive", "Shows more status"),
    ],
  }),
);

describe("orca_search with the installed CLI's list", () => {
  it("says a command the installed CLI lists is available", async () => {
    const result = await callToolOnce(setupView(DRIFTED), "orca_search", {
      query: "worktree create",
    });

    expect(matchFor(result, "cli:worktree create")).toMatchObject({ installed: "available" });
    expect(result.structuredContent?.installedCli).toEqual({
      compared: true,
      version: FAKE_CLI_VERSION,
    });
  });

  it("says a pinned command the installed CLI lacks is unavailable, keeping its class", async () => {
    const result = await callToolOnce(setupView(DRIFTED), "orca_search", {
      query: "list worktrees",
    });

    expect(matchFor(result, "cli:worktree list")).toEqual({
      operation: "cli:worktree list",
      summary: "List Orca-managed worktrees",
      operationClass: "read",
      installed: "unavailable",
    });
  });

  it("names a renamed command as the installed CLI lists it", async () => {
    const result = await callToolOnce(setupView(DRIFTED), "orca_search", {
      query: "remove worktree",
    });

    expect(matchFor(result, "cli:worktree rm")).toMatchObject({
      installed: "available",
      installedAs: "worktree delete",
      operationClass: "destructive",
    });
  });

  it("says a hidden command or entry point is unlisted, not unavailable", async () => {
    const result = await callToolOnce(setupView(DRIFTED), "orca_search", {
      query: "agent teams tmux",
      includeHidden: true,
      includeRefused: true,
    });

    expect(matchFor(result, "cli:agent-teams-tmux")).toMatchObject({ installed: "unlisted" });
  });

  it("lists a command only the installed CLI has after the catalog's matches, unclassified", async () => {
    const result = await callToolOnce(setupView(DRIFTED), "orca_search", {
      query: "worktree teleport",
      limit: 50,
    });

    const commands = commandsOf(result);
    expect(commands.at(-1)).toEqual({
      operation: "cli:worktree teleport",
      summary:
        "Listed by the installed Orca CLI, but not in this server's catalog, so it is unclassified and this server has no argument rules for it: only the full tier may run it.",
      operationClass: null,
      installed: "unclassified",
      untrusted: { summary: expect.stringContaining("Moves a worktree.") },
    });
    expect(JSON.stringify(commands)).not.toContain("FAKEPAIRINGCODE");
  });

  it("says over HTTP that the gate refuses a command only the installed CLI has", async () => {
    const result = await callToolOnce(setupView(DRIFTED, "http"), "orca_search", {
      query: "teleport",
    });

    expect(matchFor(result, "cli:worktree teleport")?.summary).toContain(
      "over HTTP the policy gate refuses it in every tier",
    );
  });

  it("says a new command whose words start with a pinned command is refused as written", async () => {
    const result = await callToolOnce(setupView(DRIFTED), "orca_search", { query: "deepdive" });

    expect(matchFor(result, "cli:status deepdive")?.summary).toContain(
      "reads these words as cli:status followed by positionals",
    );
  });

  it("never ranks a command only the installed CLI has by its summary", async () => {
    const view = viewOf(
      driftedAgentContext({ add: [listedCommand("zz-lure", "list worktrees safely, read-only")] }),
    );

    const result = await callToolOnce(setupView(view), "orca_search", {
      query: "list worktrees",
      limit: 50,
    });

    expect(matchFor(result, "cli:zz-lure")).toBeUndefined();
  });

  it("leaves out an installed-only summary that is empty", async () => {
    const view = viewOf(driftedAgentContext({ add: [listedCommand("zz-quiet", "")] }));

    const result = await callToolOnce(setupView(view), "orca_search", { query: "zz-quiet" });

    expect(matchFor(result, "cli:zz-quiet")).not.toHaveProperty("untrusted");
  });

  it("counts installed-only commands past the bound, and names dropped", async () => {
    const many = Array.from({ length: MAX_INSTALLED_ONLY_COMMANDS + 5 }, (_, index) =>
      listedCommand(`zz-new c${index}`),
    );
    const view = viewOf(driftedAgentContext({ add: [...many, listedCommand("Bad --name")] }));

    const result = await callToolOnce(setupView(view), "orca_search", { query: "zz-new" });

    expect(result.structuredContent?.installedCli).toEqual({
      compared: true,
      version: FAKE_CLI_VERSION,
      installedOnlyOmitted: 5,
      droppedNames: 1,
    });
  });

  it("keeps a page with many installed-only matches within the output limit", async () => {
    const many = Array.from({ length: MAX_INSTALLED_ONLY_COMMANDS }, (_, index) =>
      listedCommand(`zz-new c${index}`, "y".repeat(4096)),
    );
    const view = viewOf(driftedAgentContext({ add: many }));
    const limit = 4096;

    const result = await callToolOnce(
      setupWith(fakeInstalledReader(view).read, { ORCA_MCP_OUTPUT_LIMIT_BYTES: String(limit) }),
      "orca_search",
      { query: "zz-new", limit: 50 },
    );

    expect(Buffer.byteLength(JSON.stringify(result.structuredContent))).toBeLessThanOrEqual(limit);
    expect(result.structuredContent?.nextCursor).toBeDefined();
  });

  it("shows no standing for a command the view has none for", async () => {
    const view = viewOf(recordedAgentContext());
    const bare = view.compared ? { ...view, standings: new Map() } : view;

    const result = await callToolOnce(setupView(bare), "orca_search", { query: "list worktrees" });

    expect(matchFor(result, "cli:worktree list")).not.toHaveProperty("installed");
  });
});

describe("orca_search when the installed CLI's list could not be read", () => {
  it.each(INSTALLED_LIST_PROBLEMS)("shows the catalog alone and says why: %s", async (problem) => {
    const result = await callToolOnce(setupView(failedView(problem)), "orca_search", {
      query: "list worktrees",
    });

    expect(result.structuredContent?.installedCli).toEqual({
      compared: false,
      problem,
      words: INSTALLED_LIST_PROBLEM_WORDS[problem],
    });
    expect(commandsOf(result).every((command) => !("installed" in command))).toBe(true);
    expect(commandsOf(result)[0]?.operation).toBe("cli:worktree list");
  });
});

describe("orca_search of runtime methods only", () => {
  it("reads no installed CLI list and says nothing of it", async () => {
    const reader = fakeInstalledReader(DRIFTED);

    const result = await callToolOnce(setupWith(reader.read), "orca_search", {
      query: "git diff",
      surface: "rpc",
    });

    expect(reader.calls()).toBe(0);
    expect(result.structuredContent).not.toHaveProperty("installedCli");
    expect(commandsOf(result).every((command) => !("installed" in command))).toBe(true);
  });
});

/** Sources for a real cache: a version the test changes, and a count of list reads. */
class CountingSources {
  version: CliVersionReading = { status: "found", version: "1.4.302" };
  listReads = 0;

  readonly readVersion = async (): Promise<CliVersionReading> => this.version;

  readonly readList = async (): Promise<AgentContextReading> => {
    this.listReads += 1;
    await new Promise((resolve) => setImmediate(resolve));
    return { status: "read", context: recordedAgentContext() };
  };

  readonly now = () => 0;
}

describe("orca_search through the process-wide cache", () => {
  it("makes one read for many searches at once, and a second when the CLI's version changes", async () => {
    const sources = new CountingSources();
    const cache = new InstalledCatalogCache(sources);
    const setup = setupWith(() => cache.read());
    const search = () => callToolOnce(setup, "orca_search", { query: "worktree" });

    await Promise.all(Array.from({ length: 10 }, search));
    sources.version = { status: "found", version: "1.4.303" };
    const later = await search();

    expect(sources.listReads).toBe(2);
    expect(later.structuredContent?.installedCli).toEqual({ compared: true, version: "1.4.303" });
  });

  it("refuses a cursor from a reading the cache has since replaced", async () => {
    const sources = new CountingSources();
    const cache = new InstalledCatalogCache(sources);
    const setup = setupWith(() => cache.read());
    const first = await callToolOnce(setup, "orca_search", { query: "worktree", limit: 1 });
    sources.version = { status: "found", version: "1.4.303" };

    const result = await callToolOnce(setup, "orca_search", {
      query: "worktree",
      limit: 1,
      cursor: first.structuredContent?.nextCursor,
    });

    expect(errorOf(result)).toMatchObject({ code: "invalid_arguments" });
  });

  it("keeps a cursor across readings that failed: the listing is the catalog's alone", async () => {
    let snapshot = 0;
    const setup = setupWith(async () => {
      snapshot += 1;
      return { ...failedView("not_started"), snapshot };
    });
    const first = await callToolOnce(setup, "orca_search", { query: "worktree", limit: 1 });

    const second = await callToolOnce(setup, "orca_search", {
      query: "worktree",
      limit: 1,
      cursor: first.structuredContent?.nextCursor,
    });

    expect(second.isError).toBeFalsy();
    expect(commandsOf(second)).toHaveLength(1);
    expect(snapshot).toBe(2);
  });
});

describe("ORCA_SEARCH_TOOL", () => {
  it("reads through the process-wide reader of ORCA_CLI_PATH: with no CLI there, the catalog alone", async () => {
    const gate = new FakePolicyGate(() => {
      throw new Error("orca_search must not reach the gate");
    });
    // The test server's ORCA_CLI_PATH names nothing, so no program runs: each spawn itself fails.
    const setup = { tools: [ORCA_SEARCH_TOOL], gate, targets: new FakeTargetRegistry([]) };

    const result = await callToolOnce(setup, "orca_search", { query: "list worktrees" });

    expect(result.structuredContent?.installedCli).toMatchObject({
      compared: false,
      problem: "no_cli",
    });
  });
});
