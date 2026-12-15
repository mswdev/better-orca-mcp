import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { parseOperationAddress } from "../catalog/operation.js";
import { loadOperatorEnv } from "../config/env.js";
import { parseTargetName } from "../fleet/target.js";
import { writeStandInOrca } from "../test-support/gate/stand-in-orca.js";
import { createOrcaAccess } from "./orca-access.js";

const directories: string[] = [];

afterEach(() => {
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

/** A stand-in Orca in a fresh directory. */
function standIn() {
  const directory = mkdtempSync(join(tmpdir(), "orca-access-"));
  directories.push(directory);
  return writeStandInOrca(directory);
}

describe("createOrcaAccess", () => {
  it("lists local and each saved pairing in stdio mode, and only the pairings over HTTP", async () => {
    const orca = standIn();

    const stdio = createOrcaAccess(loadOperatorEnv({ ORCA_CLI_PATH: orca.path }));
    const http = createOrcaAccess(
      loadOperatorEnv({ ORCA_CLI_PATH: orca.path, MCP_TRANSPORT: "http" }),
    );

    expect((await stdio.registry.list()).map((target) => target.name)).toEqual([
      "local",
      "harness",
    ]);
    expect((await http.registry.list()).map((target) => target.name)).toEqual(["harness"]);
  });

  it("runs the machine path and the backend through the same executable and Orca data directory", async () => {
    const orca = standIn();
    const env = loadOperatorEnv({
      ORCA_CLI_PATH: orca.path,
      ORCA_USER_DATA_PATH: "/path/to/data/orca",
    });
    const access = createOrcaAccess(env);

    await access.registry.list();
    await access.backend.call({
      target: { kind: "local", name: parseTargetName("local") },
      operation: parseOperationAddress("cli:status"),
      args: { kind: "cli", positionals: [], flags: {} },
    });

    const runs = orca.runs();
    expect(runs.map((run) => run.argv[0])).toEqual(["environment", "status"]);
    expect(runs.map((run) => run.orcaUserDataPath)).toEqual([
      "/path/to/data/orca",
      "/path/to/data/orca",
    ]);
  });
});

describe("createOrcaAccess's CLI backend and second runtimes", () => {
  const harness = {
    kind: "paired",
    name: parseTargetName("harness"),
    environmentName: "harness",
  } as const;

  it("refuses over HTTP a command that would reach this machine's Orca, starting nothing", async () => {
    const orca = standIn();
    const access = createOrcaAccess(
      loadOperatorEnv({ ORCA_CLI_PATH: orca.path, MCP_TRANSPORT: "http" }),
    );

    const call = access.backend.call({
      target: harness,
      operation: parseOperationAddress("cli:terminal switch"),
      args: { kind: "cli", positionals: [], flags: { terminal: "term_1" } },
    });

    await expect(call).rejects.toMatchObject({ code: "not_supported" });
    expect(orca.runs()).toEqual([]);
  });

  it("checks the allow-list against the saved environments it lists, then refuses", async () => {
    const orca = standIn();
    const env = loadOperatorEnv({ ORCA_CLI_PATH: orca.path, MCP_TRANSPORT: "http" });
    const access = createOrcaAccess({ ...env, ORCA_MCP_TARGETS: ["elsewhere"] });

    const call = access.backend.call({
      target: harness,
      operation: parseOperationAddress("cli:bot work list"),
      args: { kind: "cli", positionals: [], flags: { bot: "triage" } },
    });

    await expect(call).rejects.toMatchObject({ code: "not_supported" });
    expect(orca.runs().map((run) => run.argv.slice(0, 2))).toEqual([["environment", "list"]]);
  });
});

describe("createOrcaAccess's native backend", () => {
  it("reads the configured Orca data directory, never another, for the local target", async () => {
    const dataDirectory = mkdtempSync(join(tmpdir(), "orca-access-data-"));
    directories.push(dataDirectory);
    const access = createOrcaAccess(loadOperatorEnv({ ORCA_USER_DATA_PATH: dataDirectory }));

    const call = access.native.call({
      target: { kind: "local", name: parseTargetName("local") },
      operation: parseOperationAddress("rpc:status.get"),
      args: { kind: "rpc" },
    });

    // The directory holds no runtime metadata, so no runtime is reached.
    expect(access.native.kind).toBe("native");
    await expect(call).rejects.toMatchObject({ code: "target_unreachable" });
  });
});
