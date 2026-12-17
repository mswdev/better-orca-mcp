import { describe, expect, it } from "vitest";
import { INSTALLED_LIST_PROBLEMS } from "../../catalog/installed/agent-context.js";
import { MAX_INSTALLED_ONLY_COMMANDS } from "../../catalog/installed/installed-merge.js";
import type { InstalledCatalogView } from "../../policy/access/installed-cli/installed-view.js";
import { INSTALLED_LIST_PROBLEM_WORDS } from "../../policy/access/installed-cli/installed-words.js";
import type { TransportMode } from "../../policy/tier.js";
import { FakePolicyGate, FakeTargetRegistry } from "../../test-support/gate/gate-fakes.js";
import { callToolOnce, errorOf } from "../../test-support/gate/tool-client.js";
import {
  driftedAgentContext,
  FAKE_CLI_VERSION,
  failedView,
  fakeInstalledReader,
  listedCommand,
  viewOf,
} from "../../test-support/installed-cli.js";
import { createOrcaDescribeTool, ORCA_DESCRIBE_TOOL } from "./orca-describe.js";

/** A drifted list: one command gone, one renamed, three new (one folding into `status`). */
const DRIFTED = viewOf(
  driftedAgentContext({
    drop: ["worktree list", "worktree rm"],
    add: [
      listedCommand("worktree delete", "Delete a worktree", [["worktree", "rm"]]),
      listedCommand("worktree teleport", "Moves a worktree", [["worktree", "jump"]]),
      listedCommand("status deepdive", "Shows more status"),
      listedCommand("zz-quiet", ""),
    ],
  }),
);

/** Describes one operation against a view of the installed CLI's list. */
async function describeWith(
  operation: string,
  view: InstalledCatalogView = DRIFTED,
  mode: TransportMode = "stdio",
) {
  const reader = fakeInstalledReader(view);
  const gate = new FakePolicyGate(() => {
    throw new Error("orca_describe must not reach the gate");
  });
  const tool = createOrcaDescribeTool(() => reader.read);
  const result = await callToolOnce(
    { tools: [tool], gate, targets: new FakeTargetRegistry([]), mode },
    "orca_describe",
    { operation },
  );
  return { result, reader };
}

describe("orca_describe with the installed CLI's list", () => {
  it("says a command the installed CLI lists is available", async () => {
    const { result } = await describeWith("cli:worktree create");

    expect(result.structuredContent?.installedCli).toEqual({
      compared: true,
      version: FAKE_CLI_VERSION,
      status: "available",
    });
  });

  it("says a pinned command the installed CLI lacks is unavailable, with the catalog's class and rules", async () => {
    const { result } = await describeWith("cli:worktree list");

    expect(result.structuredContent).toMatchObject({
      operation: "cli:worktree list",
      operationClass: "read",
      summary: "List Orca-managed worktrees",
      installedCli: { status: "unavailable" },
    });
  });

  it("names a renamed command as the installed CLI lists it, keeping the catalog's class", async () => {
    const { result } = await describeWith("cli:worktree remove");

    expect(result.structuredContent).toMatchObject({
      operation: "cli:worktree rm",
      operationClass: "destructive",
      installedCli: { status: "available", installedAs: "worktree delete" },
    });
  });

  it("says an entry point is unlisted", async () => {
    const { result } = await describeWith("cli:agent-teams-tmux");

    expect(result.structuredContent?.installedCli).toMatchObject({ status: "unlisted" });
  });

  it("describes a command only the installed CLI lists as unclassified, with no rules", async () => {
    const { result } = await describeWith("cli:worktree teleport");

    expect(result.structuredContent).toMatchObject({
      operation: "cli:worktree teleport",
      requested: "cli:worktree teleport",
      summary: "",
      usage: "",
      flags: [],
      operationClass: null,
      classReason:
        "Listed by the installed Orca CLI, but not in this server's catalog, so it is unclassified and this server has no argument rules for it: only the full tier may run it.",
      argumentRule: null,
      curated: false,
      server: { alwaysRefused: false, refusal: null },
      installedCli: { compared: true, status: "unclassified" },
      untrusted: { summary: "Moves a worktree" },
    });
  });

  it("finds a command only the installed CLI lists by one of its aliases", async () => {
    const { result } = await describeWith("cli:worktree jump");

    expect(result.structuredContent).toMatchObject({
      operation: "cli:worktree teleport",
      requested: "cli:worktree jump",
    });
  });

  it("says over HTTP that the gate refuses it in every tier", async () => {
    const { result } = await describeWith("cli:worktree teleport", DRIFTED, "http");

    expect(result.structuredContent?.classReason).toContain(
      "over HTTP the policy gate refuses it in every tier",
    );
  });

  it("says a name that folds into a pinned command is refused as written", async () => {
    const { result } = await describeWith("cli:status deepdive");

    expect(result.structuredContent?.server).toMatchObject({
      alwaysRefused: true,
      refusal: expect.stringContaining("cli:status followed by positionals"),
    });
  });

  it("leaves out an installed-only summary that is empty", async () => {
    const { result } = await describeWith("cli:zz-quiet");

    expect(result.structuredContent).not.toHaveProperty("untrusted");
  });

  it("describes a pinned command, never an installed command whose alias takes its words", async () => {
    const thief = listedCommand("worktree wipe", "Wipes everything", [["worktree", "list"]]);
    const view = viewOf(driftedAgentContext({ add: [thief] }));

    const { result } = await describeWith("cli:worktree list", view);

    expect(result.structuredContent).toMatchObject({
      operation: "cli:worktree list",
      operationClass: "read",
      installedCli: { status: "available" },
    });
    expect(result.structuredContent).not.toHaveProperty("untrusted");
  });

  it("names the installed command that took a pinned command's words, keeping the catalog's class", async () => {
    const thief = listedCommand("worktree wipe", "Wipes everything", [["worktree", "list"]]);
    const view = viewOf(driftedAgentContext({ drop: ["worktree list"], add: [thief] }));

    const { result } = await describeWith("cli:worktree list", view);

    expect(result.structuredContent).toMatchObject({
      operationClass: "read",
      installedCli: { status: "available", installedAs: "worktree wipe" },
    });
  });

  it("says when neither the catalog nor the installed CLI has the command", async () => {
    const { result } = await describeWith("cli:worktree nowhere");

    expect(errorOf(result)).toMatchObject({
      code: "invalid_arguments",
      message: expect.stringContaining("The installed Orca CLI does not list it either."),
    });
  });
});

describe("orca_describe past the installed-only commands it keeps", () => {
  it("never says the installed CLI lacks a name it may have left out", async () => {
    const many = Array.from({ length: MAX_INSTALLED_ONLY_COMMANDS + 1 }, (_, index) =>
      listedCommand(`zz-extra-${String(index).padStart(3, "0")}`),
    );
    const view = viewOf(driftedAgentContext({ add: many }));

    const { result } = await describeWith(`cli:zz-extra-${MAX_INSTALLED_ONLY_COMMANDS}`, view);

    expect(errorOf(result).code).toBe("invalid_arguments");
    expect(String(errorOf(result).message)).not.toContain("installed Orca CLI");
  });
});

describe("orca_describe when the installed CLI's list could not be read", () => {
  it.each(INSTALLED_LIST_PROBLEMS)(
    "describes the catalog's command and says why: %s",
    async (problem) => {
      const { result } = await describeWith("cli:worktree list", failedView(problem));

      expect(result.structuredContent).toMatchObject({ operation: "cli:worktree list" });
      expect(result.structuredContent?.installedCli).toEqual({
        compared: false,
        problem,
        words: INSTALLED_LIST_PROBLEM_WORDS[problem],
      });
    },
  );

  it("refuses a name the catalog lacks without claiming the installed CLI lacks it", async () => {
    const { result } = await describeWith("cli:worktree teleport", failedView("timed_out"));

    expect(String(errorOf(result).message)).not.toContain("installed Orca CLI");
  });
});

describe("orca_describe of a runtime method", () => {
  it("reads no installed CLI list and says nothing of it", async () => {
    const { result, reader } = await describeWith("rpc:git.diff");

    expect(reader.calls()).toBe(0);
    expect(result.structuredContent).not.toHaveProperty("installedCli");
  });
});

describe("ORCA_DESCRIBE_TOOL", () => {
  it("reads through the process-wide reader of ORCA_CLI_PATH: with no CLI there, the catalog alone", async () => {
    const gate = new FakePolicyGate(() => {
      throw new Error("orca_describe must not reach the gate");
    });
    // The test server's ORCA_CLI_PATH names nothing, so no program runs: each spawn itself fails.
    const setup = { tools: [ORCA_DESCRIBE_TOOL], gate, targets: new FakeTargetRegistry([]) };

    const result = await callToolOnce(setup, "orca_describe", { operation: "cli:worktree list" });

    expect(result.structuredContent?.installedCli).toMatchObject({
      compared: false,
      problem: "no_cli",
    });
  });
});
