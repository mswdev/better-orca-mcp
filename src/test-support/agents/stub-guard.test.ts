import { spawn } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

/** The stubs, which must refuse to run anywhere but the harness server container. */
const AGENTS_DIRECTORY = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../../../integration/agents",
);
/** The status and line every stub refuses with (`integration/agents/`). */
const REFUSED_EXIT_CODE = 3;
const REFUSAL_LINE = "stub agent: refusing to run outside the integration harness server container";
const FAKE_HOOK_TOKEN = "fake-hook-token-for-tests";
/** Kills a child that neither refuses nor exits, so a broken guard fails instead of hanging. */
const CHILD_TIMEOUT_MS = 10_000;

/** A TCP listener standing in for Orca's hook endpoint; it only counts connections. */
interface HookListener {
  port: number;
  connections: () => number;
  close: () => Promise<void>;
}

/** What a child run produced. */
interface ChildRun {
  exitCode: number | null;
  stderr: string;
}

/** Starts a listener on a free loopback port. */
async function listenForHooks(): Promise<HookListener> {
  let count = 0;
  const server = createServer((socket) => {
    count += 1;
    socket.destroy();
  });
  await new Promise<void>((resolveListen) => server.listen(0, "127.0.0.1", resolveListen));
  const address = server.address();
  const port = typeof address === "object" && address !== null ? address.port : 0;
  return {
    port,
    connections: () => count,
    close: () => new Promise((resolveClose) => server.close(() => resolveClose())),
  };
}

/**
 * The child's whole environment, built here: nothing is copied from this process, so the hook
 * variables of the surrounding shell can never reach a stub.
 */
function stubEnvironment(port: number, home: string, sentinel?: string): NodeJS.ProcessEnv {
  const environment: NodeJS.ProcessEnv = {
    HOME: home,
    PATH: "/usr/bin:/bin",
    ORCA_AGENT_HOOK_PORT: String(port),
    ORCA_AGENT_HOOK_TOKEN: FAKE_HOOK_TOKEN,
  };
  if (sentinel !== undefined) {
    environment.BETTER_ORCA_MCP_HARNESS_SERVER = sentinel;
  }
  return environment;
}

/** Runs a child to exit and lets any connection it opened reach the listener first. */
function runChild(command: string, args: string[], env: NodeJS.ProcessEnv): Promise<ChildRun> {
  return new Promise((resolveRun) => {
    const child = spawn(command, args, { env, stdio: ["ignore", "ignore", "pipe"] });
    let stderr = "";
    const timer = setTimeout(() => child.kill("SIGKILL"), CHILD_TIMEOUT_MS);
    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf8");
    });
    child.on("close", (exitCode) => {
      clearTimeout(timer);
      setImmediate(() => resolveRun({ exitCode, stderr }));
    });
  });
}

describe("stub agents outside the harness server container", () => {
  const cleanups: Array<() => Promise<void> | void> = [];

  /** A listener and an empty home directory, both removed after the test. */
  async function arrange(): Promise<{ hooks: HookListener; home: string }> {
    const hooks = await listenForHooks();
    const home = mkdtempSync(join(tmpdir(), "stub-guard-"));
    cleanups.push(hooks.close, () => rmSync(home, { recursive: true, force: true }));
    return { hooks, home };
  }

  afterEach(async () => {
    for (const cleanup of cleanups.splice(0)) {
      await cleanup();
    }
  });

  it.each([
    { stub: "terminal-agent.ts", sentinel: undefined },
    { stub: "terminal-agent.ts", sentinel: "1" },
    { stub: "chat-agent.ts", sentinel: undefined },
    { stub: "chat-agent.ts", sentinel: "1" },
  ])("$stub refuses with sentinel variable $sentinel and no sentinel file", async (scenario) => {
    const { hooks, home } = await arrange();
    const env = stubEnvironment(hooks.port, home, scenario.sentinel);

    const run = await runChild(process.execPath, [join(AGENTS_DIRECTORY, scenario.stub)], env);

    expect(run.exitCode).toBe(REFUSED_EXIT_CODE);
    expect(run.stderr).toContain(REFUSAL_LINE);
    expect(hooks.connections()).toBe(0);
    expect(readdirSync(home)).toEqual([]);
  });

  it.each([["--version"], ["--", "a prompt"]])(
    "the claude launcher refuses %s",
    async (...args) => {
      const { hooks, home } = await arrange();
      const env = stubEnvironment(hooks.port, home);

      const run = await runChild("/bin/sh", [join(AGENTS_DIRECTORY, "claude"), ...args], env);

      expect(run.exitCode).toBe(REFUSED_EXIT_CODE);
      expect(run.stderr.trim()).toBe(REFUSAL_LINE);
      expect(hooks.connections()).toBe(0);
    },
  );

  it("counts a connection when a child does connect, so a zero above means none", async () => {
    const { hooks, home } = await arrange();
    const connect = `require("node:net").connect(${hooks.port}, "127.0.0.1").on("connect", () => process.exit(0));`;

    const run = await runChild(process.execPath, ["-e", connect], { HOME: home });

    expect(run.exitCode).toBe(0);
    expect(hooks.connections()).toBe(1);
  });
});
