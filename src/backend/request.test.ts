import { describe, expect, it } from "vitest";
import { createPairedTarget } from "../fleet/target.js";
import { OrcaBackendError } from "./errors.js";
import {
  assertArgsMatchOperation,
  type BackendRequest,
  type CliArgs,
  type CliFlags,
  TARGET_SELECTION_FLAGS,
} from "./request.js";

const TARGET = createPairedTarget({ name: "laptop", environmentName: "laptop" });

describe("TARGET_SELECTION_FLAGS", () => {
  it("lists the CLI flags that would let a caller choose the machine", () => {
    expect(TARGET_SELECTION_FLAGS).toEqual([
      "environment",
      "pairing-code",
      "host",
      "on",
      "on-client",
    ]);
  });

  it("is refused by the CliFlags type at compile time", () => {
    // @ts-expect-error: callers may not choose the environment.
    const smuggled: CliFlags = { environment: "other-machine" };
    // @ts-expect-error: callers may not choose a host either.
    const viaHost: CliFlags = { host: "runtime:other-server" };
    const allowed: CliFlags = { worktree: "path:/srv/project", json: true, file: ["a", "b"] };

    expect(smuggled).toBeDefined();
    expect(viaHost).toBeDefined();
    expect(allowed.worktree).toBe("path:/srv/project");
  });
});

describe("CliArgs.executionHost", () => {
  it("is the typed way to ask for --host, and it cannot name another runtime", () => {
    const onSsh: CliArgs = {
      kind: "cli",
      positionals: [],
      flags: {},
      executionHost: { kind: "ssh", id: "ssh-1700000000000-abc123" },
    };
    const onRuntime: CliArgs = {
      kind: "cli",
      positionals: [],
      flags: {},
      // @ts-expect-error: an execution host is local or ssh, never runtime.
      executionHost: { kind: "runtime", id: "other-server" },
    };

    expect(onSsh.executionHost).toEqual({ kind: "ssh", id: "ssh-1700000000000-abc123" });
    expect(onRuntime).toBeDefined();
  });
});

describe("assertArgsMatchOperation", () => {
  it("accepts CLI arguments for a CLI operation", () => {
    const request: BackendRequest = {
      target: TARGET,
      operation: { surface: "cli", name: "worktree list" },
      args: { kind: "cli", positionals: [], flags: {} },
    };

    expect(() => assertArgsMatchOperation(request)).not.toThrow();
  });

  it("refuses RPC parameters for a CLI operation", () => {
    const request: BackendRequest = {
      target: TARGET,
      operation: { surface: "cli", name: "worktree list" },
      args: { kind: "rpc", params: {} },
    };

    expect(() => assertArgsMatchOperation(request)).toThrow(OrcaBackendError);
    expect(() => assertArgsMatchOperation(request)).toThrow("This operation takes cli arguments.");
  });
});
