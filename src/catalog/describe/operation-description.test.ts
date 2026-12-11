import { describe, expect, it } from "vitest";
import { checkRequest } from "../../backend/native/backend/request-checks.js";
import { isStreamingMethod } from "../../backend/native/streaming-methods.js";
import type { BackendRequest } from "../../backend/request.js";
import { parseTargetName } from "../../fleet/target.js";
import { getRpcCatalog } from "../_shared/rpc-catalog.js";
import { PENDING_RPC_METHODS } from "../_shared/rpc-pending.js";
import { entry } from "../classification-row.js";
import { CLASSIFICATION_TABLE } from "../classification-table.js";
import { getCliCatalog } from "../cli-catalog.js";
import { CURATED_OPERATIONS } from "../curated-operations.js";
import {
  describeOperation,
  RPC_BACKEND_HANDLING,
  RPC_STREAM_BACKEND_HANDLING,
} from "./operation-description.js";

/** The checked-in sources, spelled out so a test can replace one. */
const DEFAULT_SOURCES = {
  catalog: getCliCatalog(),
  table: CLASSIFICATION_TABLE,
  curated: CURATED_OPERATIONS,
};

describe("describeOperation", () => {
  it("describes a command with its class, coverage and backend handling", () => {
    const description = describeOperation({ surface: "cli", name: "worktree list" });

    expect(description).toMatchObject({
      address: "cli:worktree list",
      requested: "cli:worktree list",
      operationClass: "read",
      classReason: "Lists worktrees.",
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

  it("describes a runtime method with its class, entry and parameter reach", () => {
    const description = describeOperation({ surface: "rpc", name: "git.diff" });

    expect(description).toMatchObject({
      address: "rpc:git.diff",
      requested: "rpc:git.diff",
      operationClass: "read",
      argumentRule: undefined,
      command: undefined,
      preParserEntryPoint: undefined,
      backend: RPC_BACKEND_HANDLING,
      localPathFlags: [],
    });
    expect(description?.method?.params.kind).toBe("schema");
    const filePath = description?.parameterReach.find((row) => row.parameter === "filePath");
    expect(filePath).toMatchObject({ kind: "path", scope: "worktree-links-followed" });
  });

  it("marks a runtime method a curated tool calls as curated", () => {
    const sources = {
      ...DEFAULT_SOURCES,
      curated: [{ surface: "rpc" as const, name: "git.diff" }],
    };

    expect(describeOperation({ surface: "rpc", name: "git.diff" }, sources)?.curated).toBe(true);
  });

  it("reports a pending runtime method as unclassified", () => {
    const pending = PENDING_RPC_METHODS[0] ?? "";

    const description = describeOperation({ surface: "rpc", name: pending });

    expect(description?.method?.name).toBe(pending);
    expect(description?.operationClass).toBeUndefined();
  });

  it("gives a command no runtime method and no parameter reach", () => {
    const description = describeOperation({ surface: "cli", name: "worktree list" });

    expect(description?.method).toBeUndefined();
    expect(description?.parameterReach).toEqual([]);
  });

  it("knows no unknown command and no unknown runtime method", () => {
    expect(describeOperation({ surface: "cli", name: "no such command" })).toBeUndefined();
    expect(describeOperation({ surface: "rpc", name: "no.such.method" })).toBeUndefined();
  });
});

describe("RPC_BACKEND_HANDLING", () => {
  it("matches the native backend, which refuses another runtime as the execution host", () => {
    const request = (hostId: string): BackendRequest => ({
      target: { kind: "local", name: parseTargetName("local") },
      operation: { surface: "rpc", name: "git.diff" },
      args: { kind: "rpc", params: { hostId } },
    });

    expect(() => checkRequest(request("runtime:env-1"))).toThrow(/another runtime/);
    expect(() => checkRequest(request("ssh:build-box"))).not.toThrow();
  });

  it("gives a streaming method the stream handling, as the native backend streams it", () => {
    const stream = describeOperation({ surface: "rpc", name: "terminal.subscribe" });

    expect(stream?.method?.streaming).toBe(true);
    expect(stream?.backend).toBe(RPC_STREAM_BACKEND_HANDLING);
  });

  it("agrees with the native backend on which methods stream", () => {
    const disagreeing = getRpcCatalog()
      .methods.filter((method) => method.streaming !== isStreamingMethod(method.name))
      .map((method) => method.name);

    expect(disagreeing).toEqual([]);
  });
});
