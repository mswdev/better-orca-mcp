import { chmodSync, existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { afterEach, describe, expect, it } from "vitest";
import { getClassificationLookup } from "../catalog/classification-lookup.js";
import { parseOperationAddress } from "../catalog/operation.js";
import { loadEnv, loadOperatorEnv } from "../config/env.js";
import { parseTargetName } from "../fleet/target.js";
import { AllowedTargetRegistry } from "../policy/access/allowed-target-registry.js";
import { callCatalogOperation } from "../policy/access/catalog-call.js";
import type { GatedCaller } from "../policy/access/gated-call.js";
import { resolveTarget } from "../policy/access/target-resolution.js";
import { createPolicyConfig } from "../policy/engine/policy-config.js";
import { AuditedPolicyGate } from "../policy/engine/policy-gate.js";
import { clearSecretValues } from "../redaction.js";
import { stdioAuth } from "../test-support/gate/gate-fakes.js";
import { writeStandInOrca } from "../test-support/gate/stand-in-orca.js";
import { compatibleStatus } from "../test-support/native/fake-replies.js";
import {
  okLine,
  ScriptedLocalRuntime,
  type ScriptedRequest,
} from "../test-support/native/scripted-local-runtime.js";
import { FREE_ANSWER_BYTES } from "./_shared/answer-slots.js";
import { SurfaceBackendRouter } from "./backend-router.js";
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

describe("createOrcaAccess's one large answer at a time for a target", () => {
  const local = { kind: "local", name: parseTargetName("local") } as const;
  /** Past the bytes an answer reads without a turn: each answer here needs the target's turn. */
  const LARGE_ANSWER_LENGTH = FREE_ANSWER_BYTES * 2;
  /** Ample for a 2 MiB local answer to be read, were it not waiting for its turn. */
  const READ_TIME_MS = 300;
  const WAIT_STEP_MS = 10;
  const EXECUTABLE_MODE = 0o755;
  /** Where Orca publishes its local runtime's metadata in its data directory (`runtime-bootstrap.ts:42`). */
  const RUNTIME_METADATA_FILE = "orca-runtime.json";
  let runtime: ScriptedLocalRuntime | undefined;

  afterEach(async () => {
    await runtime?.close();
    runtime = undefined;
    clearSecretValues();
  });

  /** A compatible status, then a large answer. */
  function largeLocalAnswers(request: ScriptedRequest) {
    const result =
      request.method === "status.get" ? compatibleStatus() : "b".repeat(LARGE_ANSWER_LENGTH);
    return [{ write: okLine(request, result) }];
  }

  /**
   * An Orca CLI that prints a large answer's head, marks that it did, and finishes only once
   * released: the pipe holds far less than the head, so the mark means the server read past the
   * bytes it reads without a turn.
   */
  function writeHeldCli(directory: string): { path: string; printed: string; release: string } {
    const printed = join(directory, "printed");
    const release = join(directory, "release");
    const path = join(directory, "orca");
    const head = `printf '{"id":"cli","ok":true,"result":"'; head -c ${LARGE_ANSWER_LENGTH} /dev/zero | tr '\\0' a`;
    const wait = `while [ ! -e "${release}" ]; do sleep 0.01; done`;
    const tail = `printf '"}\\n'`;
    writeFileSync(path, `#!/bin/sh\n${head}\ntouch "${printed}"\n${wait}\n${tail}\n`);
    chmodSync(path, EXECUTABLE_MODE);
    return { path, printed, release };
  }

  /** Waits until a file exists. */
  async function untilExists(path: string): Promise<void> {
    while (!existsSync(path)) {
      await delay(WAIT_STEP_MS);
    }
  }

  /** The server's access to Orca, its CLI held as {@link writeHeldCli} says, its runtime scripted. */
  async function accessWithHeldCli() {
    const directory = mkdtempSync(join(tmpdir(), "orca-access-turn-"));
    directories.push(directory);
    runtime = await ScriptedLocalRuntime.start(largeLocalAnswers);
    writeFileSync(join(directory, RUNTIME_METADATA_FILE), JSON.stringify(runtime.metadata()));
    const cli = writeHeldCli(directory);
    const env = loadOperatorEnv({ ORCA_CLI_PATH: cli.path, ORCA_USER_DATA_PATH: directory });
    return { access: createOrcaAccess(env), cli };
  }

  it("reads a local runtime's large answer only after the CLI's large answer for local ends", async () => {
    const { access, cli } = await accessWithHeldCli();
    const ended: string[] = [];
    const cliArgs = { kind: "cli", positionals: [], flags: {} } as const;
    const runtimeArgs = { kind: "rpc" } as const;

    const fromCli = access.backend.call({
      target: local,
      operation: parseOperationAddress("cli:status"),
      args: cliArgs,
    });
    await untilExists(cli.printed);
    const fromRuntime = access.native.call({
      target: local,
      operation: parseOperationAddress("rpc:worktree.list"),
      args: runtimeArgs,
    });
    void fromCli.then(() => ended.push("cli"));
    void fromRuntime.then(() => ended.push("runtime"));
    await delay(READ_TIME_MS);
    const endedWhileCliHeld = [...ended];
    writeFileSync(cli.release, "");
    await Promise.all([fromCli, fromRuntime]);

    expect(endedWhileCliHeld).toEqual([]);
    expect(ended).toEqual(["cli", "runtime"]);
  });
});

describe("createOrcaAccess's one listing of the targets at a time", () => {
  /** As many calls as the largest `ORCA_MCP_CLI_CONCURRENCY` the measurements used. */
  const CALLS_AT_ONCE = 32;

  it("starts at most two listings for 32 rpc: calls at once, each resolving its target", async () => {
    const orca = standIn();
    const dataDirectory = mkdtempSync(join(tmpdir(), "orca-access-data-"));
    directories.push(dataDirectory);
    const env = loadEnv({
      variables: { ORCA_CLI_PATH: orca.path, ORCA_USER_DATA_PATH: dataDirectory },
    });
    const access = createOrcaAccess(env);
    const caller: GatedCaller = {
      gate: new AuditedPolicyGate({
        turns: access.turns,
        lookup: getClassificationLookup(),
        config: createPolicyConfig(env),
        router: new SurfaceBackendRouter({ cli: access.backend, rpc: access.native }),
        audit: { record: async () => undefined },
      }),
      auth: stdioAuth("observe"),
      mode: "stdio",
      tool: "orca_run",
    };
    const targets = new AllowedTargetRegistry(access.registry, () => true);

    // What a tool does for each call: resolve the target, then call through the gate.
    const outcomes = await Promise.all(
      Array.from({ length: CALLS_AT_ONCE }, async () => {
        const target = await resolveTarget(targets, "local");
        return await callCatalogOperation(caller, {
          target,
          operation: parseOperationAddress("rpc:status.get"),
        });
      }),
    );

    const listings = orca
      .runs()
      .filter((run) => run.argv.slice(0, 2).join(" ") === "environment list");
    expect(listings.length).toBeGreaterThanOrEqual(1);
    expect(listings.length).toBeLessThanOrEqual(2);
    // The data directory holds no runtime metadata, so every call ends there, reaching no runtime.
    expect(new Set(outcomes.map((outcome) => outcome.target))).toEqual(new Set(["local"]));
  });
});
