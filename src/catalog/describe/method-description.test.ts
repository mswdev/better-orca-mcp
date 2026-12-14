import { describe, expect, it } from "vitest";
import { checkRequest } from "../../backend/native/backend/request-checks.js";
import { isStreamingMethod } from "../../backend/native/streaming-methods.js";
import type { BackendRequest } from "../../backend/request.js";
import { parseTargetName } from "../../fleet/target.js";
import { getRpcCatalog } from "../_shared/rpc-catalog.js";
import { PENDING_RPC_METHODS } from "../_shared/rpc-pending.js";
import {
  describeMethod,
  RPC_BACKEND_HANDLING,
  RPC_STREAM_BACKEND_HANDLING,
} from "./method-description.js";
import { CHECKED_IN_SOURCES } from "./operation-description.js";

describe("describeMethod", () => {
  it("describes a runtime method with its class, entry and parameter reach", () => {
    const description = describeMethod("git.diff");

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
      ...CHECKED_IN_SOURCES,
      curated: [{ surface: "rpc" as const, name: "git.diff" }],
    };

    expect(describeMethod("git.diff", sources)?.curated).toBe(true);
    expect(describeMethod("git.diff")?.curated).toBe(false);
  });

  it("reports a pending runtime method as unclassified", () => {
    const pending = PENDING_RPC_METHODS[0] ?? "";

    const description = describeMethod(pending);

    expect(description?.method?.name).toBe(pending);
    expect(description?.operationClass).toBeUndefined();
  });

  it("knows no unknown runtime method", () => {
    expect(describeMethod("no.such.method")).toBeUndefined();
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
    const stream = describeMethod("terminal.subscribe");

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
