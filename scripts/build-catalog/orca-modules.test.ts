import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { loadOrcaModules } from "./orca-modules.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const SYNTHETIC_ORCA = join(HERE, "fixtures", "synthetic-orca");
const NODE_MODULES = resolve(HERE, "..", "..", "node_modules");

describe("loadOrcaModules", () => {
  it("loads the spec list and Orca's own helpers from a checkout", async () => {
    const modules = await loadOrcaModules(SYNTHETIC_ORCA, NODE_MODULES);

    expect(modules.commandSpecs.map((spec) => spec.path.join(" "))).toEqual([
      "worktree rm",
      "account list",
      "sheets read",
      "claude-teams",
    ]);
    expect(modules.ignoresRemoteSelection(["account", "list"])).toBe(true);
    expect(modules.ignoresRemoteSelection(["worktree", "rm"])).toBe(false);
    expect(modules.globalValueFlags).toEqual(["pairing-code", "environment"]);
    expect(modules.booleanFlags.has("force")).toBe(true);
  });

  it("resolves Orca's package imports from this repository's packages", async () => {
    const modules = await loadOrcaModules(SYNTHETIC_ORCA, NODE_MODULES);

    expect(modules.commandSpecs[1].notes).toEqual(["Waits 5 seconds at most."]);
  });

  it("traces handler modules inside a checkout reached through a symbolic link", async () => {
    const directory = mkdtempSync(join(tmpdir(), "synthetic-orca-link-"));
    const link = join(directory, "checkout");
    symlinkSync(SYNTHETIC_ORCA, link, "dir");

    try {
      const modules = await loadOrcaModules(link, NODE_MODULES);

      expect(modules.handlerGroups.map((group) => group.module)).toEqual([
        "src/cli/workspaces/worktree.ts",
        "src/cli/accounts/account.ts",
      ]);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("traces each handler group to its module's source without loading it", async () => {
    const modules = await loadOrcaModules(SYNTHETIC_ORCA, NODE_MODULES);

    expect(modules.handlerGroups).toEqual([
      {
        name: "worktree",
        keys: ["worktree rm", "sheets read"],
        module: "src/cli/workspaces/worktree.ts",
      },
      {
        name: "account",
        keys: ["account list", "claude-teams"],
        module: "src/cli/accounts/account.ts",
      },
    ]);
  });

  it("fails instead of guessing when an import cannot be resolved", async () => {
    const checkout = mkdtempSync(join(tmpdir(), "synthetic-orca-"));
    mkdirSync(join(checkout, "src", "cli", "specs"), { recursive: true });
    writeFileSync(
      join(checkout, "src", "cli", "specs", "index.ts"),
      'export { COMMAND_SPECS } from "a-package-that-is-not-installed";\n',
    );

    try {
      await expect(loadOrcaModules(checkout, NODE_MODULES)).rejects.toThrow(/Build failed/);
    } finally {
      rmSync(checkout, { recursive: true, force: true });
    }
  });
});
