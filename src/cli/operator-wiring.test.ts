import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { openOAuthDatabase } from "../auth/oauth/oauth-database.js";
import { MachineCli } from "../backend/cli/machine/machine-cli.js";
import { SERVER_PROCESS_SLOTS } from "../backend/cli/process-runner.js";
import { CliBackend } from "../backend/cli/routed/cli-backend.js";
import { LISTING_PROCESS_RESERVE } from "../config/cli-processes.js";
import { loadOperatorEnv } from "../config/env.js";
import { loadOrcaPin } from "../config/orca-pin.js";
import { SavedTargetRegistry } from "../fleet/saved-target-registry.js";
import { pipedInput, TextCollector } from "../test-support/operator-fakes.js";
import { createOperatorDependencies } from "./operator-wiring.js";

describe("createOperatorDependencies", () => {
  it("wires the machine path, the registry and the CLI backend from configuration", () => {
    const env = loadOperatorEnv({
      ORCA_CLI_PATH: "/path/to/orca",
      ORCA_USER_DATA_PATH: "/path/to/data/orca",
      ORCA_MCP_TARGET_TIMEOUT_MS: "5000",
    });
    const streams = {
      stdout: new TextCollector(),
      stderr: new TextCollector(),
      stdin: pipedInput(""),
    };

    const dependencies = createOperatorDependencies(env, { streams });

    expect(dependencies.pairings).toBeInstanceOf(MachineCli);
    expect(dependencies.registry).toBeInstanceOf(SavedTargetRegistry);
    expect(dependencies.backend).toBeInstanceOf(CliBackend);
    expect(dependencies.stdout).toBe(streams.stdout);
    expect(dependencies.pinnedOrcaVersion).toBe(loadOrcaPin().version);
    expect(dependencies.targetTimeoutMs).toBe(5000);
  });

  it("sizes the process pool and the doctor's width from the same setting, so the doctor never starves itself", () => {
    const sizeBefore = SERVER_PROCESS_SLOTS.size;
    try {
      const dependencies = createOperatorDependencies(
        loadOperatorEnv({ ORCA_MCP_CLI_PROCESSES: "5" }),
      );

      expect(SERVER_PROCESS_SLOTS.size).toBe(5);
      expect(dependencies.doctorConcurrency).toBe(5 - LISTING_PROCESS_RESERVE);
    } finally {
      SERVER_PROCESS_SLOTS.resize(sizeBefore);
    }
  });

  it("lists targets through the configured CLI", async () => {
    // Node stands in for the CLI: it prints no envelope, which shows the call went through it.
    const env = loadOperatorEnv({ ORCA_CLI_PATH: process.execPath });

    const listing = createOperatorDependencies(env).registry.inventory();

    await expect(listing).rejects.toMatchObject({ code: "internal" });
  });

  it("includes the local target only in stdio mode", async () => {
    const stdio = createOperatorDependencies(loadOperatorEnv({}));
    const http = createOperatorDependencies(loadOperatorEnv({ MCP_TRANSPORT: "http" }));
    const includes = (registry: unknown) => Reflect.get(registry as object, "sources").includeLocal;

    expect(includes(stdio.registry)).toBe(true);
    expect(includes(http.registry)).toBe(false);
    expect(stdio.stdout).toBe(process.stdout);
    expect(stdio.stdin).toBe(process.stdin);
  });

  it("opens the OAuth database under ORCA_MCP_DATA_DIR, and only one that exists", () => {
    const directory = mkdtempSync(join(tmpdir(), "operator-wiring-test-"));
    const open = (variables: Record<string, string>) =>
      createOperatorDependencies(loadOperatorEnv(variables)).oauth.open();
    const before = open({ ORCA_MCP_DATA_DIR: directory });
    mkdirSync(join(directory, "oauth"));
    openOAuthDatabase(join(directory, "oauth", "oauth.sqlite")).close();

    const after = open({ ORCA_MCP_DATA_DIR: directory });
    const unset = open({});

    if ("database" in after) {
      after.database.close();
    }
    rmSync(directory, { recursive: true });
    expect(before).toEqual({ problem: expect.stringContaining("No OAuth database") });
    expect(after).toEqual({ database: expect.anything() });
    expect(unset).toEqual({ problem: expect.stringContaining("ORCA_MCP_DATA_DIR") });
  });
});
