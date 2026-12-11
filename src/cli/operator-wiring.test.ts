import { describe, expect, it } from "vitest";
import { MachineCli } from "../backend/cli/machine/machine-cli.js";
import { CliBackend } from "../backend/cli/routed/cli-backend.js";
import { loadEnv } from "../config/env.js";
import { loadOrcaPin } from "../config/orca-pin.js";
import { SavedTargetRegistry } from "../fleet/saved-target-registry.js";
import { pipedInput, TextCollector } from "../test-support/operator-fakes.js";
import { createOperatorDependencies } from "./operator-wiring.js";

describe("createOperatorDependencies", () => {
  it("wires the machine path, the registry and the CLI backend from configuration", () => {
    const env = loadEnv({
      variables: {
        ORCA_CLI_PATH: "/path/to/orca",
        ORCA_USER_DATA_PATH: "/path/to/data/orca",
        ORCA_MCP_TARGET_TIMEOUT_MS: "5000",
      },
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

  it("lists targets through the configured CLI", async () => {
    // Node stands in for the CLI: it prints no envelope, which shows the call went through it.
    const env = loadEnv({ variables: { ORCA_CLI_PATH: process.execPath } });

    const listing = createOperatorDependencies(env).registry.inventory();

    await expect(listing).rejects.toMatchObject({ code: "internal" });
  });

  it("includes the local target only in stdio mode", async () => {
    const stdio = createOperatorDependencies(loadEnv({ variables: {} }));
    const http = createOperatorDependencies(
      loadEnv({ variables: { MCP_TRANSPORT: "http", MCP_HTTP_ALLOW_UNAUTHENTICATED: "true" } }),
    );
    const includes = (registry: unknown) => Reflect.get(registry as object, "sources").includeLocal;

    expect(includes(stdio.registry)).toBe(true);
    expect(includes(http.registry)).toBe(false);
    expect(stdio.stdout).toBe(process.stdout);
    expect(stdio.stdin).toBe(process.stdin);
  });
});
