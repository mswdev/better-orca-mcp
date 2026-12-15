/**
 * Container integration tests for the native backend. They run only inside the harness runner
 * container, against the containerised Orca server it is paired with as `harness` (see
 * integration/run.sh). Each test creates what it needs and removes it afterwards, and every wait
 * watches observable state (a terminal line, an event, a socket table) with a deadline.
 */
import { createHash, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadEnv } from "../../../config/env.js";
import { createLocalTarget, createPairedTarget } from "../../../fleet/target.js";
import { waitFor } from "../../../test-support/_shared/wait-for.js";
import { onHarness, resultOf } from "../../../test-support/agents/harness-client.js";
import { HARNESS_PROJECT_PATH } from "../../../test-support/agents/stub-agents.js";
import {
  connectionsOpenedSince,
  establishedConnections,
} from "../../../test-support/native/tcp-connections.js";
import { assertInsideRunner, HARNESS_ENVIRONMENT_NAME } from "../../../test-support/orca-cli.js";
import type {
  BackendResult,
  BackendSubscription,
  BackendSubscriptionEvent,
  OrcaBackend,
} from "../../backend.js";
import { OrcaBackendError } from "../../errors.js";
import { createOrcaAccess } from "../../orca-access.js";
import type { BackendCallOptions, BackendRequest, CliFlags } from "../../request.js";
import { NativeBackend } from "./native-backend.js";

const HARNESS = createPairedTarget({ name: "harness", environmentName: HARNESS_ENVIRONMENT_NAME });
const PROJECT_WORKTREE = `path:${HARNESS_PROJECT_PATH}`;
/** The harness server's 5,000-file fixture (`integration/server/entrypoint.sh`), listed staged. */
const BIG_LISTING_WORKTREE = "path:/home/orca/big-listing";
/**
 * Fixture files for the staged reply. `files.list` lists at most 5,000 files, and each fixture
 * entry is about 1 KB, so 4,990 of them make a listing of about 5 MB that is not truncated.
 */
const FIXTURE_FILE_COUNT = 4_990;
/**
 * The largest reply Orca sends in one frame (`REMOTE_RUNTIME_MAX_OUTBOUND_JSON_BYTES`,
 * src/shared/remote-runtime/remote-runtime-memory-limits.ts:8). A larger reply was staged.
 */
const SINGLE_REPLY_LIMIT_BYTES = 4 * 1024 * 1024;
/** Pages for the staged listing: several of them, so the rejoin is real. */
const LISTING_PAGE_BYTES = 1024 * 1024;
/**
 * An `ORCA_MCP_OUTPUT_LIMIT_BYTES` whose read limit for staged answers (four times it, 8 Mi
 * characters) admits the listing; the runner's default (64 KiB) refuses it.
 */
const STAGED_READING_OUTPUT_LIMIT_BYTES = 2 * LISTING_PAGE_BYTES;
/** Creating or removing thousands of files in the server's terminal takes a while. */
const FIXTURE_TIMEOUT_MS = 120_000;
/** How long `terminal.wait` would block on its own: longer than any call below waits for it. */
const SERVER_WAIT_MS = 60_000;
/** The deadline, or the caller's cancellation, for a call that `terminal.wait` keeps busy. */
const SHORT_CALL_MS = 2_000;
/** Hex digits of the fixture's SHA-256 that the server's terminal prints, to fit on one line. */
const DIGEST_PREFIX_LENGTH = 32;

let native: NativeBackend;
/** The CLI backend as the server builds it: it sends text and runs calls beside the native one. */
let cli: OrcaBackend;
let handle = "";

/**
 * The native backend as the server builds it, from the runner's configuration.
 *
 * @param outputLimitBytes - Replaces `ORCA_MCP_OUTPUT_LIMIT_BYTES` when given.
 */
function createNativeBackend(outputLimitBytes?: number): NativeBackend {
  const env = loadEnv({ variables: process.env });
  // The runner image sets it to the Orca data directory its pairing was saved in.
  if (env.ORCA_USER_DATA_PATH === undefined) {
    throw new Error("ORCA_USER_DATA_PATH must be set in the runner container");
  }
  return new NativeBackend({
    orcaUserDataPath: env.ORCA_USER_DATA_PATH,
    defaults: {
      timeoutMs: env.ORCA_MCP_CALL_TIMEOUT_MS,
      outputLimitBytes: outputLimitBytes ?? env.ORCA_MCP_OUTPUT_LIMIT_BYTES,
    },
    dialConcurrency: env.ORCA_MCP_CLI_CONCURRENCY,
  });
}

/** A request for `rpc:<method>` on the harness target. */
function rpc(method: string, params?: object, options?: BackendCallOptions): BackendRequest {
  return {
    target: HARNESS,
    operation: { surface: "rpc", name: method },
    args:
      params === undefined
        ? { kind: "rpc" }
        : { kind: "rpc", params: params as Record<string, unknown> },
    ...(options === undefined ? {} : { options }),
  };
}

/** A request for `cli:<name>` on the harness target, for the CLI backend. */
function cliRequest(name: string, flags: CliFlags = {}): BackendRequest {
  return {
    target: HARNESS,
    operation: { surface: "cli", name },
    args: { kind: "cli", positionals: [], flags },
  };
}

/** The backend error a call fails with. */
async function failureOf(result: Promise<unknown>): Promise<OrcaBackendError> {
  const error = await result.catch((caught: unknown) => caught);
  if (!(error instanceof OrcaBackendError)) {
    throw new Error("expected the call to fail with an OrcaBackendError");
  }
  return error;
}

/** A shell-unique marker; the shell prints `<marker>-…-42`, which the typed command never shows. */
function newMarker(prefix: string): string {
  return `${prefix}-${randomUUID().slice(0, 8)}`;
}

/**
 * Types a command into the test's harness terminal through the CLI, then waits for the line it
 * prints that starts with `marker` and ends in `-42` (the shell's own `$((40+2))`).
 */
async function runInTerminal(command: string, marker: string): Promise<string> {
  await resultOf(["terminal", "send", `--terminal=${handle}`, `--text=${command}`, "--enter"]);
  return waitFor(
    async () => {
      const read = await resultOf<{ terminal: { tail: string[] } }>([
        "terminal",
        "read",
        `--terminal=${handle}`,
      ]);
      const lines = read.terminal.tail.map((line) => line.trim());
      return lines.find((line) => line.startsWith(`${marker}-`) && line.endsWith("-42"));
    },
    { waitingFor: `the harness terminal to print ${marker}`, timeoutMs: FIXTURE_TIMEOUT_MS },
  );
}

beforeAll(async () => {
  assertInsideRunner();
  native = createNativeBackend();
  cli = createOrcaAccess(loadEnv({ variables: process.env })).backend;
  const created = await resultOf<{ terminal: { handle: string } }>([
    "terminal",
    "create",
    `--worktree=${PROJECT_WORKTREE}`,
  ]);
  handle = created.terminal.handle;
});

afterAll(async () => {
  await native.closeAll();
  await onHarness(["terminal", "close", `--terminal=${handle}`]);
});

describe("NativeBackend calls against the paired harness server", () => {
  it("answers status.get from the same runtime the CLI backend reaches", async () => {
    const status = await native.call(rpc("status.get"));
    const cliStatus = await cli.call(cliRequest("status"));

    expect(status.meta).toMatchObject({ backend: "native", target: "harness", truncated: false });
    expect(status.meta.runtimeId).toEqual(expect.any(String));
    expect(status.meta.runtimeId).toBe(cliStatus.meta.runtimeId);
  });

  it("reports an unknown method as not supported", async () => {
    const error = await failureOf(native.call(rpc("noSuch.method")));

    expect(error.code).toBe("not_supported");
    expect(error.orcaCode).toEqual(expect.any(String));
  });

  it("reports parameters Orca refuses as invalid arguments", async () => {
    const error = await failureOf(
      native.call(rpc("terminal.wait", { terminal: handle, for: "never" })),
    );

    expect(error.code).toBe("invalid_arguments");
    expect(error.orcaCode).toEqual(expect.any(String));
  });

  it("pins the local target to the local runtime, which is offline here, never the paired one", async () => {
    const error = await failureOf(
      native.call({ ...rpc("status.get"), target: createLocalTarget() }),
    );

    expect(error.code).toBe("target_unreachable");
  });
});

describe("a call Orca keeps busy", () => {
  /** Waits on the server until the terminal exits, which it does not while the test runs. */
  const busyCall = (options: BackendCallOptions) =>
    native.call(
      rpc("terminal.wait", { terminal: handle, for: "exit", timeoutMs: SERVER_WAIT_MS }, options),
    );

  it("times out at its deadline and closes its socket", async () => {
    const before = establishedConnections();

    const error = await failureOf(busyCall({ timeoutMs: SHORT_CALL_MS }));

    expect(error).toMatchObject({ code: "timeout", target: "harness" });
    await waitFor(async () => (connectionsOpenedSince(before).size === 0 ? true : undefined), {
      waitingFor: "the timed-out call's socket to close",
    });
  });

  it("is cancelled by the caller's signal and closes its socket", async () => {
    const before = establishedConnections();

    const error = await failureOf(busyCall({ signal: AbortSignal.timeout(SHORT_CALL_MS) }));

    expect(error.code).toBe("cancelled");
    await waitFor(async () => (connectionsOpenedSince(before).size === 0 ? true : undefined), {
      waitingFor: "the cancelled call's socket to close",
    });
  });
});

describe("a reply too large for one frame", () => {
  const fixture = newMarker("native-stage");

  beforeAll(async () => {
    const made = newMarker("made");
    const create = [
      `cd ${HARNESS_PROJECT_PATH}`,
      'A=$(printf "a%.0s" $(seq 1 200)); B=$(printf "b%.0s" $(seq 1 200)); C=$(printf "c%.0s" $(seq 1 200)); X=$(printf "x%.0s" $(seq 1 180))',
      `D="${fixture}/$A/$B/$C"; mkdir -p "$D"`,
      `for i in $(seq -w 1 ${FIXTURE_FILE_COUNT}); do : > "$D/f-$i-$X.txt"; done`,
      `echo "${made}-$(find ${fixture} -type f | wc -l)-$((40+2))"`,
    ].join("; ");

    const line = await runInTerminal(create, made);

    expect(line).toBe(`${made}-${FIXTURE_FILE_COUNT}-42`);
  }, FIXTURE_TIMEOUT_MS);

  afterAll(async () => {
    const removed = newMarker("removed");
    await runInTerminal(
      `rm -rf ${HARNESS_PROJECT_PATH}/${fixture}; echo "${removed}-$((40+2))"`,
      removed,
    );
  }, FIXTURE_TIMEOUT_MS);

  /** Every page of a paged call on a backend, following its cursors. */
  async function allPages(
    backend: NativeBackend,
    request: BackendRequest,
  ): Promise<BackendResult[]> {
    const pages = [await backend.call(request)];
    let cursor = pages[0]?.meta.nextCursor;
    while (cursor !== undefined) {
      const page = await backend.call({ ...request, options: { ...request.options, cursor } });
      pages.push(page);
      cursor = page.meta.nextCursor;
    }
    return pages;
  }

  /** The leading hex digits of the fixture's file list digest, computed by the server's shell. */
  async function serverDigest(): Promise<string> {
    const marker = newMarker("digest");
    const digest = `$(find ${fixture} -type f | LC_ALL=C sort | sha256sum | cut -c1-${DIGEST_PREFIX_LENGTH})`;
    const line = await runInTerminal(
      `cd ${HARNESS_PROJECT_PATH}; echo "${marker}-${digest}-$((40+2))"`,
      marker,
    );
    return line.slice(marker.length + 1, marker.length + 1 + DIGEST_PREFIX_LENGTH);
  }

  it("arrives whole through Orca's staged reply, and its pages rejoin to it", async () => {
    const expectedDigest = await serverDigest();

    const reading = createNativeBackend(STAGED_READING_OUTPUT_LIMIT_BYTES);

    const pages = await allPages(
      reading,
      rpc("files.list", { worktree: PROJECT_WORKTREE }, { outputLimitBytes: LISTING_PAGE_BYTES }),
    );

    const text = pages.map((page) => page.data as string).join("");
    const listing = JSON.parse(text) as { files: { relativePath: string }[]; truncated: boolean };
    const fixturePaths = listing.files
      .map((file) => file.relativePath)
      .filter((path) => path.startsWith(`${fixture}/`));
    const digest = createHash("sha256")
      .update(
        fixturePaths
          .sort()
          .map((path) => `${path}\n`)
          .join(""),
      )
      .digest("hex");
    expect(Buffer.byteLength(text, "utf8")).toBeGreaterThan(SINGLE_REPLY_LIMIT_BYTES);
    expect(pages.length).toBeGreaterThan(1);
    expect(listing.truncated).toBe(false);
    expect(fixturePaths).toHaveLength(FIXTURE_FILE_COUNT);
    expect(digest.slice(0, DIGEST_PREFIX_LENGTH)).toBe(expectedDigest);
    // Only the first page called Orca; the rest came from the page store, as with the CLI backend.
    expect(pages[0]?.meta.runtimeId).toEqual(expect.any(String));
    expect(pages.slice(1).every((page) => page.meta.runtimeId === undefined)).toBe(true);
  });
});

describe("a staged answer over the read limit", () => {
  it("is refused at the runner's output limit before any part is read", async () => {
    const calling = native.call(rpc("files.list", { worktree: BIG_LISTING_WORKTREE }));

    await expect(calling).rejects.toMatchObject({
      code: "internal",
      orcaCode: "reply_too_large",
      retryable: false,
    });
  });
});

describe("terminal.subscribe on the harness server", () => {
  /** A subscriber's events, and the terminal text its data events carried. */
  function subscriber(): {
    events: BackendSubscriptionEvent[];
    text: () => string;
    onEvent: (event: BackendSubscriptionEvent) => void;
  } {
    const events: BackendSubscriptionEvent[] = [];
    const text = () =>
      events
        .map((event) =>
          event.type === "data" ? (event.data as { chunk?: unknown }).chunk : undefined,
        )
        .filter((chunk): chunk is string => typeof chunk === "string")
        .join("");
    return { events, text, onEvent: (event) => events.push(event) };
  }

  /** Waits until a subscriber has seen `expected` in the terminal's output. */
  function waitForText(
    watcher: ReturnType<typeof subscriber>,
    expected: string,
    who: string,
  ): Promise<true> {
    return waitFor(async () => (watcher.text().includes(expected) ? true : undefined), {
      waitingFor: `${who} to receive ${expected}`,
    });
  }

  /** Sends `echo <marker>-$((40+2))` to the terminal through the CLI backend. */
  async function echoThroughCliBackend(marker: string): Promise<void> {
    const text = `echo ${marker}-$((40+2))`;
    await cli.call(cliRequest("terminal send", { terminal: handle, text, enter: true }));
  }

  /** Opens a native subscription to the test's terminal for one watcher. */
  function subscribeToTerminal(
    watcher: ReturnType<typeof subscriber>,
  ): Promise<BackendSubscription> {
    return native.subscribe(rpc("terminal.subscribe", { terminal: handle }), watcher.onEvent);
  }

  /** Waits for connections opened since `before` to appear, and returns them. */
  function socketsOpenedSince(before: ReadonlySet<string>, what: string): Promise<Set<string>> {
    return waitFor(
      async () => {
        const opened = connectionsOpenedSince(before);
        return opened.size > 0 ? opened : undefined;
      },
      { waitingFor: what },
    );
  }

  /** Waits until none of `sockets` is established any more. */
  function socketsGone(sockets: ReadonlySet<string>, what: string): Promise<true> {
    return waitFor(
      async () => {
        const open = establishedConnections();
        return [...sockets].every((socket) => !open.has(socket)) ? true : undefined;
      },
      { waitingFor: what },
    );
  }

  it("delivers text sent through the CLI backend to two subscriptions on one terminal; a closed one gets nothing more and its socket goes", async () => {
    const [first, second] = [subscriber(), subscriber()];
    const before = establishedConnections();
    const firstSubscription = await subscribeToTerminal(first);
    const firstSockets = await socketsOpenedSince(before, "the first subscription's socket");
    const secondSubscription = await subscribeToTerminal(second);
    const [shared, afterClose] = [newMarker("both"), newMarker("second-only")];

    await echoThroughCliBackend(shared);
    await waitForText(first, `${shared}-42`, "the first subscription");
    await waitForText(second, `${shared}-42`, "the second subscription");
    await firstSubscription.close();
    const eventsAtClose = first.events.length;
    await echoThroughCliBackend(afterClose);
    await waitForText(second, `${afterClose}-42`, "the second subscription");

    expect(first.events).toHaveLength(eventsAtClose);
    expect(first.text()).not.toContain(afterClose);
    await socketsGone(firstSockets, "the closed subscription's socket to go");
    await secondSubscription.close();
  });

  it("lets a CLI backend call succeed on the same pairing while a subscription is open", async () => {
    const watcher = subscriber();
    const subscription = await subscribeToTerminal(watcher);
    const marker = newMarker("during-cli");

    const listed = await cli.call(cliRequest("worktree list"));
    await echoThroughCliBackend(marker);
    await waitForText(watcher, `${marker}-42`, "the subscription");

    expect(listed.meta).toMatchObject({ backend: "cli", target: "harness" });
    expect(listed.meta.runtimeId).toEqual(expect.any(String));
    const failures = watcher.events.filter(
      (event) => event.type === "error" || event.type === "end",
    );
    expect(failures).toEqual([]);
    await subscription.close();
  });
});

describe("chat methods on the paired harness server", () => {
  /** What `agentSession.agents` answers: the chat agents this client may open. */
  interface AgentsAnswer {
    readonly agents: readonly { readonly agent: string }[];
  }

  it("answers a read-class chat call, which needs the structured-session capability", async () => {
    // Orca refuses this to a paired client that does not declare `agent-session.structured.v1`
    // (`requireStructuredCapability`), with `structured_agent_session_unsupported`.
    const listed = await native.call(rpc("agentSession.agents", {}));

    const agents = (listed.data as AgentsAnswer).agents.map((entry) => entry.agent);
    expect(listed.meta).toMatchObject({ backend: "native", target: "harness" });
    expect(agents).toContain("claude");
  });

  it("opens a chat stream, which needs the same capability, and receives its first frame", async () => {
    const events: BackendSubscriptionEvent[] = [];

    const subscription = await native.subscribe(
      rpc("agentSession.subscribeAvailability", {}),
      (event) => events.push(event),
    );
    const frame = await waitFor(
      async () => events.find((event) => event.type !== "data" || isAvailability(event.data)),
      { waitingFor: "the availability stream's first frame" },
    );

    expect(frame.type).toBe("data");
    await subscription.close();
  });
});

/** True for an `agentSession.subscribeAvailability` frame. */
function isAvailability(data: unknown): boolean {
  return (
    typeof data === "object" && data !== null && "type" in data && data.type === "availability"
  );
}
