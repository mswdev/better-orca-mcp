import { describe, expect, it } from "vitest";
import { entry } from "../classification-row.js";
import { getCliCatalog } from "../cli-catalog.js";
import { describeOperation } from "./operation-description.js";

describe("describeOperation", () => {
  it("describes a command with its class, coverage and backend handling", () => {
    const description = describeOperation({ surface: "cli", name: "worktree list" });

    expect(description).toMatchObject({
      address: "cli:worktree list",
      requested: "cli:worktree list",
      operationClass: "read",
      classReason: "Lists worktrees (worktree.list).",
      curated: false,
      backend: { alwaysRefused: false, refusedOnPairedTargets: false },
      localPathFlags: [],
    });
    expect(description?.command?.summary).toBe("List Orca-managed worktrees");
  });

  it("shows which flags keep a message command a message, and the class otherwise", () => {
    const send = describeOperation({ surface: "cli", name: "orchestration send" });

    const plain = send?.argumentRule?.plainFlags.map((flag) => flag.name);
    expect(send?.operationClass).toBe("message");
    expect(send?.argumentRule?.otherwise).toBe("write");
    expect(plain).toEqual(["to", "subject", "body", "priority", "delivery", "retry-request"]);
    expect(send?.argumentRule?.otherFlags.map((flag) => flag.name)).toContain("interrupt");
    expect(send?.argumentRule?.plainFlags[0]).toMatchObject({ plainValue: "terminal-handle" });
    expect(send?.backend.refusedArguments).toContain("--from, which the server sets itself");
  });

  it("gives no rule for a row that has none", () => {
    const sources = {
      catalog: getCliCatalog(),
      table: [entry("cli:worktree list", "read", { reason: "A test row.", source: "none" })],
      curated: [],
    };

    const description = describeOperation({ surface: "cli", name: "worktree list" }, sources);

    expect(description?.operationClass).toBe("read");
    expect(description?.argumentRule).toBeUndefined();
  });

  it("resolves an alias to its canonical command", () => {
    const description = describeOperation({ surface: "cli", name: "worktree remove" });

    expect(description?.address).toBe("cli:worktree rm");
    expect(description?.requested).toBe("cli:worktree remove");
    expect(description?.operationClass).toBe("destructive");
    expect(description?.curated).toBe(false);
  });

  it("reports what the backend refuses and the flags that reach this machine", () => {
    const gmailRead = describeOperation({ surface: "cli", name: "gmail read" });
    const pluginShot = describeOperation({ surface: "cli", name: "plugin shot" });

    expect(gmailRead?.operationClass).toBe("read");
    expect(gmailRead?.backend.refusedOnPairedTargets).toBe(false);
    expect(gmailRead?.backend.refusedArguments).toEqual([
      "on a paired target, the flags that open a path on this server, also as positionals: --download, --out",
    ]);
    expect(gmailRead?.localPathFlags.map((row) => row.flag)).toEqual(["download", "out"]);
    expect(pluginShot?.operationClass).toBe("self");
    expect(pluginShot?.backend.refusedOnPairedTargets).toBe(true);
  });

  it("describes a pre-parser entry point the backend always refuses", () => {
    const description = describeOperation({ surface: "cli", name: "mcp stdio-bridge" });

    expect(description?.command).toBeUndefined();
    expect(description?.preParserEntryPoint?.source).toBe("src/cli/index.ts");
    expect(description?.backend.alwaysRefused).toBe(true);
  });

  it("reports an operation missing from the table as unclassified", () => {
    const sources = { catalog: getCliCatalog(), table: [], curated: [] };

    const description = describeOperation({ surface: "cli", name: "status" }, sources);

    expect(description?.operationClass).toBeUndefined();
    expect(description?.classReason).toBeUndefined();
  });

  it("describes a command with the fields orca_describe had before runtime methods", () => {
    const description = describeOperation({ surface: "cli", name: "worktree list" });

    expect(Object.keys(description ?? {}).sort()).toEqual([
      "address",
      "argumentRule",
      "backend",
      "classReason",
      "command",
      "curated",
      "localPathFlags",
      "notes",
      "operationClass",
      "preParserEntryPoint",
      "requested",
    ]);
  });

  it("knows no unknown command", () => {
    expect(describeOperation({ surface: "cli", name: "no such command" })).toBeUndefined();
  });

  it("describes no runtime method, as orca_describe reaches Orca by its CLI", () => {
    expect(describeOperation({ surface: "rpc", name: "git.diff" })).toBeUndefined();
  });
});
