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
      "project-host-setup",
      "parent-environment",
      "include-remote",
      "on",
      "on-client",
    ]);
  });

  it("is refused by the CliFlags type at compile time", () => {
    // @ts-expect-error: callers may not choose the environment.
    const smuggled: CliFlags = { environment: "other-machine" };
    // @ts-expect-error: callers may not choose a host either.
    const viaHost: CliFlags = { host: "runtime:other-server" };
    // @ts-expect-error: a project host setup is bound to a host.
    const viaProjectHostSetup: CliFlags = { "project-host-setup": "setup-1" };
    // @ts-expect-error: a parent environment opens a second connection.
    const viaParentEnvironment: CliFlags = { "parent-environment": "other-machine" };
    // @ts-expect-error: including remote workers reaches connected servers.
    const viaIncludeRemote: CliFlags = { "include-remote": true };
    // @ts-expect-error: callers may not reroute orchestration commands.
    const viaOn: CliFlags = { on: "other-server" };
    // @ts-expect-error: nor reroute them to a client.
    const viaOnClient: CliFlags = { "on-client": "other-client" };
    // @ts-expect-error: nor pass a pairing code.
    const viaPairingCode: CliFlags = { "pairing-code": "fake-code" };
    const allowed: CliFlags = { worktree: "path:/srv/project", json: true, file: ["a", "b"] };

    const refused = [
      smuggled,
      viaPairingCode,
      viaHost,
      viaProjectHostSetup,
      viaParentEnvironment,
      viaIncludeRemote,
      viaOn,
      viaOnClient,
    ];

    // One compile-time case per flag: a new flag without one fails here.
    expect(refused).toHaveLength(TARGET_SELECTION_FLAGS.length);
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
