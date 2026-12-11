/**
 * Container integration tests for the operator commands, wired as production wires them. They
 * run only inside the harness runner container (see integration/run.sh), which is paired with
 * the harness server as `harness` and has no Orca runtime of its own.
 */
import { spawn } from "node:child_process";
import { beforeAll, describe, expect, it } from "vitest";
import { loadEnv } from "../config/env.js";
import { loadOrcaPin } from "../config/orca-pin.js";
import { pipedInput, TextCollector } from "../test-support/operator-fakes.js";
import { assertInsideRunner, HARNESS_ENVIRONMENT_NAME } from "../test-support/orca-cli.js";
import { readPairingOffer } from "../test-support/pairing-offer.js";
import { runOperatorCommand } from "./operator-commands.js";
import { EXIT_FAILURE, EXIT_SUCCESS, EXIT_USAGE } from "./operator-context.js";
import { createOperatorDependencies } from "./operator-wiring.js";

/** Written by integration/run.sh; single use. */
const OPERATOR_OFFER_PATH = "/pairing/operator-offer.json";
/** The child-process entry that runs one operator command with real standard streams. */
const OPERATOR_ENTRY = "integration/runner/operator.ts";

interface TargetHealthJson {
  target: string;
  reachable: boolean;
  authenticated: boolean;
  orcaVersion?: string;
}

/** Runs one operator command with the given transport and standard input. */
async function operator(
  argv: readonly string[],
  options: { transport?: "stdio" | "http"; stdin?: string } = {},
): Promise<{ exitCode: number; stdout: string; stderr: string }> {
  const stdout = new TextCollector();
  const stderr = new TextCollector();
  const variables = {
    ...process.env,
    MCP_TRANSPORT: options.transport ?? "stdio",
    MCP_HTTP_ALLOW_UNAUTHENTICATED: "true",
  };
  const dependencies = createOperatorDependencies(loadEnv({ variables }), {
    streams: { stdout, stderr, stdin: pipedInput(options.stdin ?? "") },
  });
  const exitCode = await runOperatorCommand(argv, dependencies);
  return { exitCode, stdout: stdout.text, stderr: stderr.text };
}

/** Runs one operator command in a child process, writing `stdin` to its standard input. */
function operatorProcess(
  argv: readonly string[],
  stdin: string,
): Promise<{ exitCode: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ["--import", "tsx", OPERATOR_ENTRY, ...argv], {
      env: process.env,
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
    child.stdin.end(stdin);
  });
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

  // Orca refuses a second pairing with a server already paired under another name, so this
  // re-pairs the harness itself. It runs last: later test files need the harness pairing back.
  it("re-pairs the harness from a code piped to the command's standard input", async () => {
    const offer = readPairingOffer(OPERATOR_OFFER_PATH);

    const removed = await operator(["pair", "remove", "--name", HARNESS_ENVIRONMENT_NAME]);
    const added = await operatorProcess(
      ["pair", "add", "--name", HARNESS_ENVIRONMENT_NAME],
      `${offer.pairingUrl}\n`,
    );
    const report = await operator(["doctor"], { transport: "http" });

    // Booleans only: a failed string assertion would print the pairing link.
    const printed = [removed, added, report].map((run) => run.stdout + run.stderr);
    expect(printed.some((text) => offer.secrets.some((secret) => text.includes(secret)))).toBe(
      false,
    );
    expect(removed).toMatchObject({ exitCode: EXIT_SUCCESS, stdout: "Removed harness.\n" });
    // The product redacts its own errors, so showing stderr is safe.
    expect(added).toEqual({ exitCode: EXIT_SUCCESS, stdout: "Paired harness.\n", stderr: "" });
    expect(report.stdout).toContain(`harness: healthy, Orca ${loadOrcaPin().version}`);
  });
});
