import { describe, expect, it } from "vitest";
import { INSTALLED_LIST_PROBLEMS } from "../../../catalog/installed/agent-context.js";
import {
  driftedAgentContext,
  FAKE_CLI_VERSION,
  failedView,
  listedCommand,
  recordedAgentContext,
  viewOf,
} from "../../../test-support/installed-cli.js";
import {
  checkInstalledCli,
  describeInstalledOnly,
  INSTALLED_LIST_PROBLEM_WORDS,
} from "./installed-words.js";

describe("describeInstalledOnly", () => {
  const entry = { name: "worktree teleport", aliases: [], untrustedSummary: "" };

  it("says only the full tier may run it over stdio, and that it has no argument rules", () => {
    const words = describeInstalledOnly(entry, "stdio");

    expect(words).toContain("unclassified");
    expect(words).toContain("no argument rules");
    expect(words).toContain("only the full tier may run it");
  });

  it("says the gate refuses it in every tier over HTTP", () => {
    expect(describeInstalledOnly(entry, "http")).toContain(
      "over HTTP the policy gate refuses it in every tier",
    );
  });

  it("says a folded name is refused as written, naming the pinned command", () => {
    const words = describeInstalledOnly({ ...entry, foldsInto: "status" }, "stdio");

    expect(words).toContain("cli:status followed by positionals");
    expect(words).toContain("refuses this name as written");
  });
});

describe("checkInstalledCli", () => {
  it("says a list that matches the catalog matches it", () => {
    const check = checkInstalledCli(viewOf(recordedAgentContext()));

    expect(check).toEqual({
      compared: true,
      version: FAKE_CLI_VERSION,
      unavailable: 0,
      installedOnly: 0,
      droppedNames: 0,
      words: "The installed Orca CLI's own command list matches this server's catalog.",
    });
  });

  it("counts missing, new and dropped names, in words", () => {
    const context = driftedAgentContext({
      add: [listedCommand("worktree teleport"), listedCommand("Bad Name")],
      drop: ["worktree list"],
    });

    const check = checkInstalledCli(viewOf(context));

    expect(check).toMatchObject({ unavailable: 1, installedOnly: 1, droppedNames: 1 });
    expect(check.words).toContain("1 command of this server's catalog is missing from it");
    expect(check.words).toContain("It lists 1 command this server's catalog lacks");
    expect(check.words).toContain("It listed 1 name that is not a valid command name, dropped.");
  });

  it("counts in the plural, past the bound of kept installed-only commands", () => {
    const many = Array.from({ length: 150 }, (_, index) => listedCommand(`zz-new c${index}`));
    const context = driftedAgentContext({ add: many, drop: ["worktree list", "worktree rm"] });

    const check = checkInstalledCli(viewOf(context));

    expect(check).toMatchObject({ unavailable: 2, installedOnly: 150 });
    const compared = viewOf(context);
    const twoDropped = compared.compared ? { ...compared, droppedNames: 2 } : compared;
    expect(checkInstalledCli(twoDropped).words).toContain(
      "It listed 2 names that are not valid command names, dropped.",
    );
    expect(check.words).toContain("2 commands of this server's catalog are missing");
    expect(check.words).toContain("It lists 150 commands");
  });

  it.each(INSTALLED_LIST_PROBLEMS)("reports %s as a warning in fixed words", (problem) => {
    expect(checkInstalledCli(failedView(problem))).toEqual({
      compared: false,
      problem,
      words: INSTALLED_LIST_PROBLEM_WORDS[problem],
    });
  });

  it("states no release when the CLI reported none", () => {
    const view = { ...viewOf(recordedAgentContext()), cliVersion: undefined };

    expect(checkInstalledCli(view)).not.toHaveProperty("version");
  });
});
