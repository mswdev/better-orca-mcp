/**
 * Container integration tests for the operator commands, wired as production wires them. They
 * run only inside the harness runner container (see integration/run.sh), which is paired with
 * the harness server as `harness` and has no Orca runtime of its own. No test here removes or
 * replaces that pairing: the `pair add` round trip runs in an Orca store of its own, and serves
 * the new pairing to an MCP client before removing it.
 */
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadOperatorEnv } from "../config/env.js";
import { loadOrcaPin } from "../config/orca-pin.js";
import { pipedInput, TextCollector } from "../test-support/operator-fakes.js";
import { assertInsideRunner, HARNESS_ENVIRONMENT_NAME } from "../test-support/orca-cli.js";
import { readPairingOffer } from "../test-support/pairing-offer.js";
import {
  connectStdioServer,
  freshDataDirectory,
  serverVariables,
} from "../test-support/server/server-process.js";
import { runOperatorCommand } from "./operator-commands.js";
import { EXIT_FAILURE, EXIT_SUCCESS, EXIT_USAGE } from "./operator-context.js";
import { createOperatorDependencies } from "./operator-wiring.js";

/** Written by integration/run.sh at the start of every test run; single use. */
const OPERATOR_OFFER_PATH = "/pairing/operator-offer.json";
/** The name the round trip pairs the harness server under, in its own store. */
const PROBE_NAME = "operator-probe";
/** The server's own entry point, which dispatches operator commands before any transport. */
const OPERATOR_ENTRY = "src/index.ts";

/** What one operator command printed and returned. */
interface OperatorRun {
  exitCode: number | null;
  stdout: string;
  stderr: string;
}

/** How to run one operator command. */
interface OperatorOptions {
  transport?: "stdio" | "http";
  stdin?: string;
  /** An Orca data directory to use instead of the runner's own (`ORCA_USER_DATA_PATH`). */
  store?: string;
}

interface TargetHealthJson {
  target: string;
  reachable: boolean;
  authenticated: boolean;
  orcaVersion?: string;
}

/** The runner's environment with the transport and, when given, the Orca store replaced. */
function operatorVariables(options: OperatorOptions): NodeJS.ProcessEnv {
  return {
    ...process.env,
    MCP_TRANSPORT: options.transport ?? "stdio",
    ...(options.store === undefined ? {} : { ORCA_USER_DATA_PATH: options.store }),
  };
}

/** Runs one operator command in this process. */
async function operator(
  argv: readonly string[],
  options: OperatorOptions = {},
): Promise<OperatorRun> {
  const stdout = new TextCollector();
  const stderr = new TextCollector();
  const dependencies = createOperatorDependencies(loadOperatorEnv(operatorVariables(options)), {
    streams: { stdout, stderr, stdin: pipedInput(options.stdin ?? "") },
  });
  const exitCode = await runOperatorCommand(argv, dependencies);
  return { exitCode, stdout: stdout.text, stderr: stderr.text };
}

/** Runs one operator command in a child process, writing `options.stdin` to its standard input. */
function operatorProcess(argv: readonly string[], options: OperatorOptions): Promise<OperatorRun> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ["--import", "tsx", OPERATOR_ENTRY, ...argv], {
      env: operatorVariables(options),
      stdio: ["pipe", "pipe", "pipe"],
    });
    const output = { stdout: "", stderr: "" };
    child.stdout.on("data", (chunk: Buffer) => {
      output.stdout += chunk.toString("utf8");
    });
    child.stderr.on("data", (chunk: Buffer) => {
      output.stderr += chunk.toString("utf8");
    });
    // Our own error: Node's spawn error carries the argument list.
    child.on("error", () => reject(new Error("the operator command could not be started")));
    child.on("close", (exitCode) => resolve({ exitCode, ...output }));
    child.stdin.end(options.stdin ?? "");
  });
}

/** The target names in `pair list --json` output. */
function namesIn(stdout: string): string[] {
  return (JSON.parse(stdout) as { targets: Array<{ name: string }> }).targets.map(
    (target) => target.name,
  );
}

/** The `doctor --json` entry for one target. */
function healthOf(stdout: string, target: string): TargetHealthJson | undefined {
  const report = JSON.parse(stdout) as { targets: TargetHealthJson[] };
  return report.targets.find((entry) => entry.target === target);
}

beforeAll(() => assertInsideRunner());

describe("operator commands against the harness", () => {
  it("lists the harness pairing and the local target in stdio mode", async () => {
    const listed = await operator(["pair", "list", "--json"]);

    const targets = (JSON.parse(listed.stdout) as { targets: Array<{ name: string }> }).targets;
    expect(listed.exitCode).toBe(EXIT_SUCCESS);
    expect(targets.map((target) => target.name)).toEqual(
      expect.arrayContaining(["local", "harness"]),
    );
  });

  it("reports the harness healthy and the offline local runtime unhealthy", async () => {
    const report = await operator(["doctor", "--json"]);

    expect(report.exitCode).toBe(EXIT_FAILURE);
    expect(healthOf(report.stdout, "harness")).toMatchObject({
      reachable: true,
      authenticated: true,
      orcaVersion: loadOrcaPin().version,
    });
    expect(healthOf(report.stdout, "local")).toMatchObject({ reachable: false });
  });

  it("exits zero over HTTP, where only paired targets are checked", async () => {
    const report = await operator(["doctor"], { transport: "http" });

    expect(report.stdout).toContain(`harness: healthy, Orca ${loadOrcaPin().version}`);
    expect(report.exitCode).toBe(EXIT_SUCCESS);
  });

  it("refuses to pair a name that is already taken, before reading any code", async () => {
    const refused = await operator(["pair", "add", "--name", HARNESS_ENVIRONMENT_NAME], {
      stdin: "orca://pair?code=fake-code-never-read",
    });

    expect(refused.exitCode).toBe(EXIT_USAGE);
    expect(refused.stderr).toContain("already exists");
  });
});

// Orca refuses a second pairing with a server only within one client store
// (`findEnvironmentWithHostKey` in runtime-environment-store-operations.ts, pinned release), so a
// fresh store pairs the harness server under a new name and the runner's pairing stays as it is.
describe("a pairing round trip in an Orca store of its own", () => {
  const outputs: OperatorRun[] = [];
  let store = "";

  /** Runs in the fresh store over HTTP, so the runner's offline local runtime is not a target. */
  async function inStore(argv: readonly string[]): Promise<OperatorRun> {
    const run = await operator(argv, { transport: "http", store });
    outputs.push(run);
    return run;
  }

  beforeAll(() => {
    store = mkdtempSync(join(tmpdir(), "operator-store-"));
  });

  // The store holds the new pairing's credentials; it goes whatever the outcome.
  afterAll(() => rmSync(store, { recursive: true, force: true }));

  it("pairs from a code piped to the real entry point's standard input", async () => {
    const offer = readPairingOffer(OPERATOR_OFFER_PATH);

    const added = await operatorProcess(["pair", "add", "--name", PROBE_NAME], {
      transport: "http",
      store,
      stdin: `${offer.pairingUrl}\n`,
    });
    outputs.push(added);

    // The product redacts its own errors, so showing stderr is safe.
    expect(added).toEqual({
      exitCode: EXIT_SUCCESS,
      stdout: `Paired ${PROBE_NAME}.\n`,
      stderr: "",
    });
  });

  it("lists the new pairing and reports it healthy", async () => {
    const listed = await inStore(["pair", "list", "--json"]);
    const report = await inStore(["doctor", "--json"]);

    expect(namesIn(listed.stdout)).toEqual([PROBE_NAME]);
    expect(report.exitCode).toBe(EXIT_SUCCESS);
    expect(healthOf(report.stdout, PROBE_NAME)).toMatchObject({
      reachable: true,
      authenticated: true,
      orcaVersion: loadOrcaPin().version,
    });
  });

  it("serves the new pairing to an MCP client from the real entry point", async () => {
    const data = freshDataDirectory();
    const server = await connectStdioServer(
      serverVariables(data.path, { ORCA_USER_DATA_PATH: store, ORCA_MCP_TARGETS: PROBE_NAME }),
    );
    try {
      const result = await server.client.callTool({ name: "orca_targets", arguments: {} });
      outputs.push({ exitCode: EXIT_SUCCESS, stdout: JSON.stringify(result), stderr: "" });

      expect(result.structuredContent).toMatchObject({
        targets: [
          {
            name: PROBE_NAME,
            kind: "paired",
            health: { healthy: true, orcaVersion: loadOrcaPin().version },
          },
        ],
      });
    } finally {
      await server.close();
      data.remove();
    }
  });

  it("removes it, leaving the store empty", async () => {
    const removed = await inStore(["pair", "remove", "--name", PROBE_NAME]);
    const listed = await inStore(["pair", "list", "--json"]);

    expect(removed).toMatchObject({ exitCode: EXIT_SUCCESS, stdout: `Removed ${PROBE_NAME}.\n` });
    expect(JSON.parse(listed.stdout)).toEqual({ targets: [], skipped: [] });
  });

  it("never printed the code, and left the runner's harness pairing in place", async () => {
    const offer = readPairingOffer(OPERATOR_OFFER_PATH);
    const runnerList = await operator(["pair", "list", "--json"], { transport: "http" });

    // Booleans only: a failed string assertion would print the pairing link.
    const printed = outputs.map((run) => run.stdout + run.stderr);
    expect(printed.some((text) => offer.secrets.some((secret) => text.includes(secret)))).toBe(
      false,
    );
    expect(outputs).toHaveLength(6);
    expect(namesIn(runnerList.stdout)).toEqual([HARNESS_ENVIRONMENT_NAME]);
  });
});
