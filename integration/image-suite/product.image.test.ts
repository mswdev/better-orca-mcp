/**
 * The image suite's runner side: the product image, built from the repository's Dockerfile and
 * paired with the harness server by its own `pair add`, answers a real MCP client over HTTP with
 * real answers from the harness's stub agents. `run.sh image` starts the containers, writes the
 * tokens and runs this file inside the runner; the host then checks logs, audit and files.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadOrcaPin } from "../../src/config/orca-pin.js";
import { waitFor } from "../../src/test-support/_shared/wait-for.js";
import {
  closeTerminal,
  launchChatStub,
  launchTerminalStub,
  type TerminalStub,
  uniqueName,
  waitForProgramStatus,
} from "../../src/test-support/agents/stub-agents.js";
import { removeCreatedWorktrees } from "../../src/test-support/agents/workspace-cleanup.js";
import { assertInsideRunner, HARNESS_ENVIRONMENT_NAME } from "../../src/test-support/orca-cli.js";
import {
  FULL_PRODUCT,
  OBSERVE_PRODUCT,
  type Product,
  ProductSession,
  productUrl,
} from "./product-client.js";

const PINNED_VERSION = loadOrcaPin().version;
const STATUS_UNAUTHORIZED = 401;
const TOOLS = [
  "orca_targets",
  "orca_worktree_list",
  "orca_fleet_status",
  "orca_agent_list",
  "orca_agent_read",
  "orca_events_since",
  "orca_session_search",
  "orca_agent_send",
  "orca_agent_wait",
  "orca_agent_respond",
  "orca_work_start",
  "orca_search",
  "orca_describe",
  "orca_run_read",
  "orca_run_write",
  "orca_run_page",
  "orca_execute",
];
/** The live resources are listed too: the product is paired with the harness server. */
const RESOURCES = [
  "orca://targets",
  "orca://doctor",
  "orca://catalog/cli",
  "orca://catalog/rpc",
  "orca://agents/status",
  "orca://notifications",
];
/** A read no curated tool calls. */
const LIST_OPERATION = "cli:worktree list";
/** A runtime method the suite runs once; the host checks its one decision and one outcome. */
const METHOD_OPERATION = "rpc:status.get";
const CHAT_PROMPT = "hello image suite";
/** A token no other test's prompt holds, so session search finds this file's terminal alone. */
const SEARCH_TOKEN = uniqueName("wombatquasar").replace("-", "");

/** The stub agents this file reads. */
interface Stubs {
  terminal: TerminalStub;
  chat: string;
}

/** The structured output of a call that must succeed. */
async function call<Output>(
  session: ProductSession,
  name: string,
  args: Record<string, unknown> = {},
): Promise<Output> {
  const result = await session.callTool(name, args);
  expect(result.isError, JSON.stringify(result.content).slice(0, 400)).toBeFalsy();
  return result.structuredContent as Output;
}

/** The HTTP status of an `initialize` POST with the given Authorization header, or none. */
async function initializeStatus(product: Product, authorization?: string): Promise<number> {
  const body = {
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "x", version: "0" },
    },
  };
  const response = await fetch(productUrl(product), {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      ...(authorization === undefined ? {} : { authorization }),
    },
    body: JSON.stringify(body),
  });
  await response.body?.cancel();
  return response.status;
}

/** Starts a terminal stub whose prompt holds the search token, and a chat stub with one turn. */
async function startStubs(): Promise<Stubs> {
  const terminal = await launchTerminalStub({
    name: "image-terminal",
    prompt: `${SEARCH_TOKEN} image terminal`,
  });
  await waitForProgramStatus(terminal.handle, "idle");
  const chat = await launchChatStub({ name: "image-chat", prompt: CHAT_PROMPT });
  return { terminal, chat: chat.sessionId };
}

let stubs: Stubs;

beforeAll(async () => {
  assertInsideRunner();
  stubs = await startStubs();
});

afterAll(async () => {
  if (stubs !== undefined) await closeTerminal(stubs.terminal.handle);
  await removeCreatedWorktrees();
});

describe("the product image at its default tier", () => {
  let session: ProductSession;

  beforeAll(async () => {
    session = await ProductSession.connect(FULL_PRODUCT);
  });

  afterAll(async () => {
    await session?.close();
  });

  it("refuses a request without the bearer token, and with a wrong one", async () => {
    const statuses = [
      await initializeStatus(FULL_PRODUCT),
      await initializeStatus(FULL_PRODUCT, `Bearer ${"0".repeat(64)}`),
    ];

    expect(statuses).toEqual([STATUS_UNAUTHORIZED, STATUS_UNAUTHORIZED]);
  });

  it("lists every tool and every resource", async () => {
    const { tools } = await session.client.listTools();
    const { resources } = await session.client.listResources();

    expect(tools.map((tool) => tool.name)).toEqual(TOOLS);
    expect(resources.map((resource) => resource.uri)).toEqual(RESOURCES);
  });

  it("finds, describes and runs a command no curated tool calls", async () => {
    const found = await call<{ commands: unknown[] }>(session, "orca_search", {
      query: "list worktrees",
      limit: 50,
    });
    const described = await call(session, "orca_describe", { operation: LIST_OPERATION });
    const ran = await call<{ untrusted: unknown }>(session, "orca_run_read", {
      target: HARNESS_ENVIRONMENT_NAME,
      operation: LIST_OPERATION,
    });

    expect(found.commands).toContainEqual(
      expect.objectContaining({ operation: LIST_OPERATION, operationClass: "read" }),
    );
    expect(described).toMatchObject({ operationClass: "read", curated: false });
    expect(JSON.stringify(ran.untrusted).includes(stubs.terminal.worktreeId)).toBe(true);
  });

  it("lists, describes and runs a runtime method, served by the native backend", async () => {
    const listed = (await session.readResource("orca://catalog/rpc")) as {
      methodsByClass: Record<string, string[]>;
    };
    const found = await call<{ commands: { operation: string }[] }>(session, "orca_search", {
      query: "status",
      surface: "rpc",
      limit: 50,
    });
    const described = await call(session, "orca_describe", { operation: METHOD_OPERATION });
    const ran = await call<{ backend: string; operationClass: string; untrusted: unknown }>(
      session,
      "orca_run_read",
      { target: HARNESS_ENVIRONMENT_NAME, operation: METHOD_OPERATION },
    );

    // Every name fits the default output limit, so the listing reaches this method.
    expect(Object.values(listed.methodsByClass).flat()).toContain(
      METHOD_OPERATION.slice("rpc:".length),
    );
    expect(found.commands.length).toBeGreaterThan(0);
    expect(found.commands.every((command) => command.operation.startsWith("rpc:"))).toBe(true);
    expect(described).toMatchObject({ operation: METHOD_OPERATION, operationClass: "read" });
    expect(ran).toMatchObject({ backend: "native", operationClass: "read" });
    expect(typeof ran.untrusted).toBe("object");
  });

  it("runs a script that lists the targets, searches, describes and runs that read on each one", async () => {
    const script = `
      const targets = await orca.targets();
      const [found] = await orca.search("list worktrees", { limit: 1 });
      const described = await orca.describe(found.operation);
      const answers = await Promise.all(targets.map(async (target) => {
        const answer = await orca.run(target.name, described.address);
        return { target: target.name, worktrees: answer.worktrees.map((worktree) => worktree.id) };
      }));
      return { operation: described.address, operationClass: described.operationClass, answers };`;

    const ran = await call<{
      status: string;
      untrusted: { result: { answers: { target: string; worktrees: string[] }[] } };
      calls: { function: string; status: string; decision?: string }[];
    }>(session, "orca_execute", { script });

    expect(ran.status).toBe("completed");
    expect(ran.untrusted.result).toMatchObject({
      operation: LIST_OPERATION,
      operationClass: "read",
      answers: [{ target: HARNESS_ENVIRONMENT_NAME }],
    });
    expect(ran.untrusted.result.answers[0]?.worktrees).toContain(stubs.terminal.worktreeId);
    expect(ran.calls.map((each) => [each.function, each.status, each.decision])).toEqual([
      ["targets", "succeeded", undefined],
      ["search", "succeeded", undefined],
      ["describe", "succeeded", undefined],
      ["run", "succeeded", "allowed"],
    ]);
  });

  it("changes a worktree's comment with orca_run_write, and orca_run_read shows it", async () => {
    const worktree = `id:${stubs.terminal.worktreeId}`;
    const comment = uniqueName("image-comment");

    const written = await call(session, "orca_run_write", {
      target: HARNESS_ENVIRONMENT_NAME,
      operation: "cli:worktree set",
      flags: { worktree, comment },
    });
    const shown = await call<{ untrusted: unknown }>(session, "orca_run_read", {
      target: HARNESS_ENVIRONMENT_NAME,
      operation: "cli:worktree show",
      flags: { worktree },
    });

    expect(written).toMatchObject({ operationClass: "write", confirmedByHuman: false });
    expect(shown.untrusted).toMatchObject({ worktree: { comment } });
  });

  it("reports the harness, its only target, healthy at the pinned release", async () => {
    // Over HTTP the server offers its paired targets only: the container runs no Orca of its own.
    const { targets } = await call<{ targets: Record<string, unknown>[] }>(session, "orca_targets");

    expect(targets).toEqual([
      expect.objectContaining({
        name: HARNESS_ENVIRONMENT_NAME,
        kind: "paired",
        health: expect.objectContaining({ healthy: true, orcaVersion: PINNED_VERSION }),
      }),
    ]);
  });

  it("shows the harness in the fleet status with its agents counted", async () => {
    const { machines } = await call<{ machines: Record<string, unknown>[] }>(
      session,
      "orca_fleet_status",
    );

    expect(machines).toContainEqual(
      expect.objectContaining({
        target: HARNESS_ENVIRONMENT_NAME,
        reachable: true,
        agentCounts: expect.any(Object),
      }),
    );
  });

  it("lists the stub agents", async () => {
    const references = [`s.${stubs.chat}`, `s.${stubs.terminal.orcaSessionId}`];

    const agents = await waitFor(
      async () => {
        const listed = await call<{ agents: { agent?: string; kind: string }[] }>(
          session,
          "orca_agent_list",
          { target: HARNESS_ENVIRONMENT_NAME, limit: 100 },
        );
        const found = new Set(listed.agents.map((agent) => agent.agent));
        return references.every((reference) => found.has(reference)) ? listed.agents : undefined;
      },
      { waitingFor: "orca_agent_list to list the image suite's stubs" },
    );

    const kinds = new Map(agents.map((agent) => [agent.agent, agent.kind]));
    expect(references.map((reference) => kinds.get(reference))).toEqual(["chat", "terminal"]);
  });

  it("reads the chat stub's conversation", async () => {
    const read = await call<{ conversation?: { entries: Record<string, unknown>[] } }>(
      session,
      "orca_agent_read",
      { target: HARNESS_ENVIRONMENT_NAME, agent: `s.${stubs.chat}` },
    );

    expect(read.conversation?.entries.at(0)).toMatchObject({
      kind: "message",
      role: "user",
      untrusted: { text: CHAT_PROMPT },
    });
    expect(read.conversation?.entries.at(-1)).toMatchObject({ kind: "message", role: "assistant" });
  });

  it("reads the terminal stub's screen", async () => {
    const read = await call<{
      mode: string;
      screen?: { available: boolean; untrusted: { lines: string[] } };
    }>(session, "orca_agent_read", {
      target: HARNESS_ENVIRONMENT_NAME,
      agent: `s.${stubs.terminal.orcaSessionId}`,
      mode: "screen",
    });

    expect(read.mode).toBe("screen");
    expect(read.screen?.available).toBe(true);
    expect(read.screen?.untrusted.lines.length).toBeGreaterThan(0);
  });

  it("finds the terminal stub's session by a word of its prompt", async () => {
    const output = await waitFor(
      async () => {
        const answer = await call<{ hits: { untrusted: { title: string } }[] }>(
          session,
          "orca_session_search",
          { target: HARNESS_ENVIRONMENT_NAME, query: SEARCH_TOKEN },
        );
        return answer.hits.length > 0 ? answer : undefined;
      },
      { waitingFor: "orca_session_search to find the image suite's terminal" },
    );

    expect(output.hits.map((hit) => hit.untrusted.title)).toEqual([
      `${SEARCH_TOKEN} image terminal`,
    ]);
  });

  it("lists the stubs' worktrees", async () => {
    const { worktrees } = await call<{ worktrees: { untrusted: { worktreeId?: string } }[] }>(
      session,
      "orca_worktree_list",
      { target: HARNESS_ENVIRONMENT_NAME, limit: 100 },
    );

    const ids = worktrees.map((worktree) => worktree.untrusted.worktreeId);
    expect(ids).toContain(stubs.terminal.worktreeId);
  });

  it("reports itself healthy in the doctor resource: HTTP, full, the pinned CLI and a private /data", async () => {
    const doctor = await session.readResource("orca://doctor");

    expect(doctor).toMatchObject({
      server: { transport: "http", serverTier: "full", callerTier: "full" },
      orcaCli: { found: true, version: PINNED_VERSION, comparedWithPin: "same" },
      dataDirectory: { configured: true, ok: true },
      targets: expect.arrayContaining([
        expect.objectContaining({ name: HARNESS_ENVIRONMENT_NAME, healthy: true }),
      ]),
    });
  });
});

describe("the product image at the observe tier", () => {
  let session: ProductSession;

  beforeAll(async () => {
    session = await ProductSession.connect(OBSERVE_PRODUCT);
  });

  afterAll(async () => {
    await session?.close();
  });

  it("refuses a request without its bearer token", async () => {
    expect(await initializeStatus(OBSERVE_PRODUCT)).toBe(STATUS_UNAUTHORIZED);
  });

  it("refuses a message to an agent: the tier allows reads only, and nothing is sent", async () => {
    const result = await session.callTool("orca_agent_send", {
      target: HARNESS_ENVIRONMENT_NAME,
      agent: `s.${stubs.chat}`,
      message: "never sent from the observe tier",
    });

    expect(result.isError).toBe(true);
    const [block] = result.content as { text: string }[];
    expect(JSON.parse(block?.text ?? "{}").error).toMatchObject({
      code: "policy_denied",
      reason: "tier",
      effect: "none",
    });
  });

  it("refuses a write with orca_run_write: the tier allows reads only, and nothing runs", async () => {
    const result = await session.callTool("orca_run_write", {
      target: HARNESS_ENVIRONMENT_NAME,
      operation: "cli:worktree set",
      flags: { worktree: `id:${stubs.terminal.worktreeId}`, comment: "never set at observe" },
    });

    expect(result.isError).toBe(true);
    const [block] = result.content as { text: string }[];
    expect(JSON.parse(block?.text ?? "{}").error).toMatchObject({
      code: "policy_denied",
      reason: "tier",
    });
  });

  it("reads at observe: the harness is healthy, and the doctor resource names the tier", async () => {
    const { targets } = await call<{ targets: { name: string; health?: { healthy: boolean } }[] }>(
      session,
      "orca_targets",
    );
    const doctor = await session.readResource("orca://doctor");

    expect(
      targets.find((target) => target.name === HARNESS_ENVIRONMENT_NAME)?.health?.healthy,
    ).toBe(true);
    expect(doctor).toMatchObject({ server: { serverTier: "observe", callerTier: "observe" } });
  });
});
