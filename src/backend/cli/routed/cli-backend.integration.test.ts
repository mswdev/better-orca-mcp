/**
 * Container integration tests for the CLI backend. They run only inside the harness runner
 * container, against the containerised Orca server it is paired with as `harness` (see
 * integration/run.sh). The runner has no Orca runtime of its own, so the local target is offline.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { isSelfOperation } from "../../../catalog/classification-lookup.js";
import { loadEnv } from "../../../config/env.js";
import { createLocalTarget, createPairedTarget, type Target } from "../../../fleet/target.js";
import {
  rememberWorktree,
  removeCreatedWorktrees,
} from "../../../test-support/agents/workspace-cleanup.js";
import { EVERY_RUNTIME_SERVED } from "../../../test-support/cli-fakes.js";
import {
  assertInsideRunner,
  HARNESS_ENVIRONMENT_NAME,
  runOrcaJson,
} from "../../../test-support/orca-cli.js";
import type { BackendResult } from "../../backend.js";
import { OrcaBackendError } from "../../errors.js";
import type { BackendRequest, CliFlags } from "../../request.js";
import { createCliInvoker } from "../cli-invocation.js";
import { CliBackend } from "./cli-backend.js";
import { ORCHESTRATION_SENDER_LABEL } from "./command-pinning.js";

const HARNESS = createPairedTarget({ name: "harness", environmentName: HARNESS_ENVIRONMENT_NAME });
const PROJECT_REPO = "path:/home/orca/project";
const PROJECT_WORKTREE = "path:/home/orca/project";
const READ_ATTEMPTS = 30;
const READ_INTERVAL_MS = 500;
/** A small page, so a terminal read is cut into pages. */
const SMALL_PAGE_BYTES = 256;

/** The CLI backend as production builds it, from the runner's configuration. */
function createBackend(): CliBackend {
  const env = loadEnv({ variables: process.env });
  return new CliBackend({
    runner: createCliInvoker({
      concurrency: env.ORCA_MCP_CLI_CONCURRENCY,
      ...(env.ORCA_CLI_PATH === undefined ? {} : { cliPath: env.ORCA_CLI_PATH }),
      ...(env.ORCA_USER_DATA_PATH === undefined
        ? {}
        : { orcaUserDataPath: env.ORCA_USER_DATA_PATH }),
    }),
    actsOnThisMachine: isSelfOperation,
    defaults: {
      timeoutMs: env.ORCA_MCP_CALL_TIMEOUT_MS,
      outputLimitBytes: env.ORCA_MCP_OUTPUT_LIMIT_BYTES,
    },
    served: EVERY_RUNTIME_SERVED,
  });
}

let backend: CliBackend;

/** A request for `cli:<name>` on a target. */
function request(target: Target, name: string, flags: CliFlags = {}): BackendRequest {
  return {
    target,
    operation: { surface: "cli", name },
    args: { kind: "cli", positionals: [], flags },
  };
}

/** Calls `cli:<name>` on a target with the default limits. */
function call(target: Target, name: string, flags: CliFlags = {}): Promise<BackendResult> {
  return backend.call(request(target, name, flags));
}

/** Reads a terminal in small pages, starting at `cursor` when given. */
function readPage(handle: string, cursor?: string): Promise<BackendResult> {
  const options = {
    outputLimitBytes: SMALL_PAGE_BYTES,
    ...(cursor === undefined ? {} : { cursor }),
  };
  return backend.call({ ...request(HARNESS, "terminal read", { terminal: handle }), options });
}

/** The backend error a call fails with. */
async function failureOf(result: Promise<BackendResult>): Promise<OrcaBackendError> {
  const error = await result.catch((caught: unknown) => caught);
  if (!(error instanceof OrcaBackendError)) {
    throw new Error("expected the call to fail with an OrcaBackendError");
  }
  return error;
}

/** Reads a terminal until a line contains `expected`, or gives up after a bounded number of tries. */
async function waitForLine(handle: string, expected: string): Promise<string[]> {
  let tail: string[] = [];
  for (let attempt = 0; attempt < READ_ATTEMPTS; attempt += 1) {
    const read = await call(HARNESS, "terminal read", { terminal: handle });
    tail = (read.data as { terminal: { tail: string[] } }).terminal.tail;
    if (tail.some((line) => line.includes(expected))) {
      return tail;
    }
    await new Promise((resolve) => setTimeout(resolve, READ_INTERVAL_MS));
  }
  return tail;
}

beforeAll(() => {
  assertInsideRunner();
  backend = createBackend();
});

describe("CliBackend against the paired harness server", () => {
  it("answers status through --environment", async () => {
    const status = await call(HARNESS, "status");

    expect(status.data).toMatchObject({
      target: { kind: "environment", environment: HARNESS_ENVIRONMENT_NAME },
      runtime: { state: "ready", reachable: true },
    });
    expect(status.meta).toMatchObject({ target: "harness", backend: "cli", truncated: false });
  });

  it("lists worktrees", async () => {
    const listed = await call(HARNESS, "worktree list");

    expect(Array.isArray((listed.data as { worktrees: unknown }).worktrees)).toBe(true);
    expect(listed.meta.runtimeId).toEqual(expect.any(String));
  });

  it("refuses an environment that was never paired, without listing the saved ones", async () => {
    const neverPaired = createPairedTarget({
      name: "never-paired",
      environmentName: "never-paired",
    });

    const error = await failureOf(call(neverPaired, "status"));

    expect(error.code).toBe("target_unauthenticated");
    expect(error.orcaData).toBeUndefined();
  });

  it("reports an unknown command as not supported", async () => {
    const error = await failureOf(call(HARNESS, "no-such-command"));

    expect(error.code).toBe("not_supported");
  });

  it("refuses the machine-scoped environment family for a paired target", async () => {
    const error = await failureOf(call(HARNESS, "environment list"));

    expect(error.code).toBe("not_supported");
  });

  it("runs environment list on the local target, which needs no runtime", async () => {
    const listed = await call(createLocalTarget(), "environment list");

    const names = (listed.data as { environments: Array<{ name: string }> }).environments;
    expect(names.map((entry) => entry.name)).toContain(HARNESS_ENVIRONMENT_NAME);
  });

  it("pins the local target to the local runtime, which is offline here, never the paired one", async () => {
    const error = await failureOf(call(createLocalTarget(), "worktree list"));

    expect(error.code).toBe("target_unreachable");
  });
});

describe("terminals on the harness server through the CLI backend", () => {
  let handle = "";

  beforeAll(async () => {
    const created = await call(HARNESS, "terminal create", { worktree: PROJECT_WORKTREE });
    handle = (created.data as { terminal: { handle: string } }).terminal.handle;
  });

  afterAll(async () => {
    await call(HARNESS, "terminal close", { terminal: handle }).catch(() => undefined);
  });

  it("creates a terminal, sends a command and reads its output back", async () => {
    const marker = `backend-${randomUUID().slice(0, 8)}`;

    const sent = await call(HARNESS, "terminal send", {
      terminal: handle,
      text: `echo ${marker}-$((40+2))`,
      enter: true,
    });

    expect(handle).toMatch(/^term_/);
    expect((sent.data as { send: { accepted: boolean } }).send.accepted).toBe(true);
    expect(await waitForLine(handle, `${marker}-42`)).toContainEqual(`${marker}-42`);
  });

  it("types text that starts with --environment literally, on the chosen target", async () => {
    const text = `--environment=never-paired-${randomUUID().slice(0, 8)}`;

    const sent = await call(HARNESS, "terminal send", { terminal: handle, text, enter: true });

    expect(sent.meta.target).toBe("harness");
    expect((sent.data as { send: { accepted: boolean } }).send.accepted).toBe(true);
    expect((await waitForLine(handle, text)).some((line) => line.includes(text))).toBe(true);
  });

  it("pages a long result by cursor without running the CLI again", async () => {
    const first = await readPage(handle);
    const pages = [first.data as string];
    let cursor = first.meta.nextCursor;
    while (cursor !== undefined) {
      const next = await readPage(handle, cursor);
      pages.push(next.data as string);
      cursor = next.meta.nextCursor;
    }

    expect(first.meta.truncated).toBe(true);
    expect(JSON.parse(pages.join(""))).toMatchObject({ terminal: { handle } });
  });

  it("sends an orchestration message as the server and finds it in the inbox", async () => {
    const subject = `label-${randomUUID().slice(0, 8)}`;

    const sent = await call(HARNESS, "orchestration send", {
      to: handle,
      subject,
      body: "hello from the CLI backend",
    });
    const inbox = await call(HARNESS, "orchestration inbox", { terminal: handle });

    expect((sent.data as { message: { from_handle: string } }).message.from_handle).toBe(
      ORCHESTRATION_SENDER_LABEL,
    );
    const messages = (inbox.data as { messages: Array<{ subject: string; from_handle: string }> })
      .messages;
    expect(messages.find((message) => message.subject === subject)?.from_handle).toBe(
      ORCHESTRATION_SENDER_LABEL,
    );
  });

  it("refuses a caller's own --from on an orchestration send", async () => {
    const flags = { to: handle, from: handle, subject: "as another", body: "x" };

    const error = await failureOf(call(HARNESS, "orchestration send", flags));

    expect(error.code).toBe("invalid_arguments");
  });
});

describe("worktree create on the harness server", () => {
  // Removes the worktrees and their branches, so repeated runs on one server leave nothing.
  afterAll(async () => {
    await removeCreatedWorktrees();
  });

  /** The created worktree's id and parent; the worktree is removed after this block. */
  function createdWorktree(data: unknown): { id: string; parentWorktreeId: string | null } {
    const worktree = (data as { worktree: { id: string; parentWorktreeId: string | null } })
      .worktree;
    rememberWorktree(worktree.id);
    return worktree;
  }

  it("creates a worktree with the --no-parent the backend adds", async () => {
    const name = `backend-${randomUUID().slice(0, 8)}`;

    const result = await call(HARNESS, "worktree create", {
      name,
      repo: PROJECT_REPO,
      setup: "skip",
    });

    const worktree = createdWorktree(result.data);
    expect(worktree.parentWorktreeId).toBeNull();
  });

  it("records that without --no-parent a paired target also gets no inferred parent", async () => {
    const name = `raw-${randomUUID().slice(0, 8)}`;

    const raw = await runOrcaJson([
      "worktree",
      "create",
      `--name=${name}`,
      `--repo=${PROJECT_REPO}`,
      "--setup=skip",
      `--environment=${HARNESS_ENVIRONMENT_NAME}`,
    ]);

    expect(raw.ok).toBe(true);
    const worktree = createdWorktree(raw.result);
    expect(worktree.parentWorktreeId).toBeNull();
  });
});
