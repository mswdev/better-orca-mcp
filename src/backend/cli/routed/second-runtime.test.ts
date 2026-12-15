import { describe, expect, it } from "vitest";
import { getCliCatalog } from "../../../catalog/cli-catalog.js";
import { describeOperation } from "../../../catalog/describe/operation-description.js";
import type { TargetInventory } from "../../../fleet/saved-target-registry.js";
import {
  createLocalTarget,
  createPairedTarget,
  parseTargetName,
  type TargetKind,
} from "../../../fleet/target.js";
import type { SkippedEnvironment } from "../../../fleet/target-naming.js";
import { OrcaBackendError } from "../../errors.js";
import type { CliFlags } from "../../request.js";
import {
  assertSecondRuntimeServed,
  findSecondRuntimeRow,
  SECOND_RUNTIME_ROWS,
  type ServedRuntimes,
} from "./second-runtime.js";

const CONTEXT = {
  target: parseTargetName("work"),
  operation: { surface: "cli", name: "terminal switch" },
} as const;
const [REVEAL_ROW, AUTOMATION_ROW, BOT_WORK_ROW] = SECOND_RUNTIME_ROWS;
const TWO_PAIRED: TargetInventory = {
  targets: [
    createLocalTarget(),
    createPairedTarget({ name: "work", environmentName: "work" }),
    createPairedTarget({ name: "lab", environmentName: "lab" }),
  ],
  skipped: [],
};
const SKIPPED: SkippedEnvironment = {
  environment: { id: "env-3", name: "Lab Box" },
  reason: "invalid_name",
};

/** Served runtimes from a transport, an allow-list and an inventory, counting inventory reads. */
function servedFor(
  transport: "stdio" | "http",
  allowedTargets: readonly string[] | undefined,
  inventory: TargetInventory | Error = TWO_PAIRED,
): ServedRuntimes & { readonly reads: () => number } {
  let reads = 0;
  return {
    includesLocal: transport === "stdio",
    allowedTargets,
    inventory: async () => {
      reads += 1;
      if (inventory instanceof Error) {
        throw inventory;
      }
      return inventory;
    },
    reads: () => reads,
  };
}

/** The row a call matches, from its candidates, flags and target kind. */
function rowFor(candidates: readonly string[], targetKind: TargetKind, flags: CliFlags = {}) {
  return findSecondRuntimeRow({ candidates, flags, targetKind });
}

/** The error `assertSecondRuntimeServed` throws, or undefined when the call may run. */
async function refusalOf(
  row: (typeof SECOND_RUNTIME_ROWS)[number] | undefined,
  served: ServedRuntimes,
): Promise<OrcaBackendError | undefined> {
  try {
    await assertSecondRuntimeServed(row, served, CONTEXT);
    return undefined;
  } catch (error) {
    return error as OrcaBackendError;
  }
}

describe("findSecondRuntimeRow", () => {
  it("matches terminal switch and its alias terminal focus on a paired target only", () => {
    expect(rowFor(["terminal", "terminal switch"], "paired")).toBe(REVEAL_ROW);
    expect(rowFor(["terminal", "terminal focus"], "paired")).toBe(REVEAL_ROW);
    expect(rowFor(["terminal", "terminal switch"], "local")).toBeUndefined();
  });

  it("matches a command reached through positionals", () => {
    expect(rowFor(["terminal", "terminal focus", "terminal focus x"], "paired")).toBe(REVEAL_ROW);
    expect(rowFor(["bot", "bot work", "bot work list"], "paired")).toBe(BOT_WORK_ROW);
  });

  it("matches automations create on the local target unless --bot names a bot", () => {
    const candidates = ["automations", "automations create"];

    expect(rowFor(candidates, "local")).toBe(AUTOMATION_ROW);
    expect(rowFor(candidates, "local", { repo: "id:repo-1" })).toBe(AUTOMATION_ROW);
    expect(rowFor(candidates, "local", { bot: [] })).toBe(AUTOMATION_ROW);
    expect(rowFor(candidates, "local", { bot: "triage" })).toBeUndefined();
    expect(rowFor(candidates, "local", { bot: ["triage"] })).toBeUndefined();
    expect(rowFor(candidates, "local", { bot: ["triage", "ops"] })).toBeUndefined();
    expect(rowFor(candidates, "paired", { repo: "id:repo-1" })).toBeUndefined();
  });

  it.each([
    ["a bare --bot", true],
    ["an empty --bot", ""],
    ["a blank --bot", "  "],
    ["an empty last --bot", ["triage", ""]],
  ] as const)(
    "still matches automations create with %s, which Orca may read as no bot",
    (_label, bot) => {
      const flags = { bot: bot as CliFlags[string] };

      expect(rowFor(["automations", "automations create"], "local", flags)).toBe(AUTOMATION_ROW);
    },
  );

  it("matches bot work list on every kind of target", () => {
    expect(rowFor(["bot", "bot work", "bot work list"], "local")).toBe(BOT_WORK_ROW);
    expect(rowFor(["bot", "bot work", "bot work list"], "paired")).toBe(BOT_WORK_ROW);
  });

  it("matches nothing for other commands", () => {
    expect(rowFor(["bot", "bot work", "bot work forget"], "local")).toBeUndefined();
    expect(rowFor(["worktree", "worktree ps"], "paired")).toBeUndefined();
  });
});

describe("assertSecondRuntimeServed: terminal focus on a paired target", () => {
  it.each([
    ["stdio with no allow-list", servedFor("stdio", undefined), true],
    ["stdio with an allow-list naming local", servedFor("stdio", ["local", "work"]), true],
    ["stdio with an allow-list without local", servedFor("stdio", ["work", "lab"]), false],
    ["HTTP with no allow-list", servedFor("http", undefined), false],
    ["HTTP with an allow-list naming local", servedFor("http", ["local", "work"]), false],
  ])("%s: runs is %s", async (_label, served, isRun) => {
    const error = await refusalOf(REVEAL_ROW, served);

    expect(error === undefined).toBe(isRun);
    expect(served.reads()).toBe(0);
  });

  it("refuses with this server's own words, naming rpc:terminal.focus", async () => {
    const error = await refusalOf(REVEAL_ROW, servedFor("http", undefined));

    expect(error).toBeInstanceOf(OrcaBackendError);
    expect(error).toMatchObject({ code: "not_supported", target: "work" });
    expect(error?.message).toBe(REVEAL_ROW?.message);
    expect(error?.message).toMatch(/^This server refuses /);
    expect(error?.message).toContain('rpc:terminal.focus with navigation "host"');
    expect(error?.message).toMatch(/Nothing was started\.$/);
  });
});

describe("assertSecondRuntimeServed: commands that reach saved environments", () => {
  for (const row of [AUTOMATION_ROW, BOT_WORK_ROW]) {
    it.each([
      ["stdio with no allow-list", servedFor("stdio", undefined), true, 0],
      ["HTTP with no allow-list", servedFor("http", undefined), true, 0],
      ["an allow-list naming every target", servedFor("stdio", ["local", "work", "lab"]), true, 1],
      ["an allow-list naming every paired target", servedFor("http", ["work", "lab"]), true, 1],
      ["an allow-list missing a paired target", servedFor("stdio", ["local", "work"]), false, 1],
    ])(`${row?.commands[0]}, %s: runs is %s`, async (_label, served, isRun, reads) => {
      const error = await refusalOf(row, served);

      expect(error === undefined).toBe(isRun);
      expect(error?.message).toBe(isRun ? undefined : row?.message);
      expect(served.reads()).toBe(reads);
    });
  }

  it("counts a saved environment with no target as not allowed", async () => {
    const inventory = { targets: TWO_PAIRED.targets, skipped: [SKIPPED] };

    const error = await refusalOf(BOT_WORK_ROW, servedFor("stdio", ["work", "lab"], inventory));

    expect(error).toMatchObject({ code: "not_supported", message: BOT_WORK_ROW?.message });
  });

  it("refuses in its own words when the saved environments cannot be listed", async () => {
    const served = servedFor("stdio", ["local"], new Error("orca environment list failed"));

    const error = await refusalOf(AUTOMATION_ROW, served);

    expect(error).toMatchObject({ code: "backend_unavailable", target: "work" });
    expect(error?.message).toMatch(/^This server could not list the saved environments/);
    expect(error?.message).not.toContain("orca environment list failed");
  });

  it("says that the command, not every process, was not started", () => {
    expect(AUTOMATION_ROW?.message).toMatch(/The command was not started\.$/);
    expect(BOT_WORK_ROW?.message).toMatch(/The command was not started\.$/);
  });
});

describe("assertSecondRuntimeServed: a call with no row", () => {
  it("passes without reading the registry", async () => {
    const served = servedFor("http", ["work"]);

    const error = await refusalOf(undefined, served);

    expect(error).toBeUndefined();
    expect(served.reads()).toBe(0);
  });
});

describe("SECOND_RUNTIME_ROWS and orca_describe", () => {
  it.each(SECOND_RUNTIME_ROWS.flatMap((row) => row.commands))(
    "%s: its description says when this server refuses it",
    (command) => {
      const description = describeOperation({ surface: "cli", name: command });

      const notes = description?.notes.map((note) => note.text) ?? [];

      expect(description).toBeDefined();
      expect(notes.filter((text) => text.includes("ORCA_MCP_TARGETS"))).toHaveLength(1);
    },
  );
});

describe("SECOND_RUNTIME_ROWS and the catalog", () => {
  it.each(SECOND_RUNTIME_ROWS.map((row) => [row.commands[0], row] as const))(
    "%s: names the command and every alias the catalog has for it",
    (_command, row) => {
      const entry = getCliCatalog().findCommand(row.commands[0] ?? "");

      expect(entry).toBeDefined();
      expect([...row.commands].sort()).toEqual([entry?.name, ...(entry?.aliases ?? [])].sort());
    },
  );
});
