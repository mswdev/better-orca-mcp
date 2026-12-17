/**
 * Container integration test: which call a native frame is charged to, against the containerised
 * Orca server the harness runner is paired with as `harness` (see integration/run.sh). The unit
 * half (`answer-attribution.test.ts`) drives a stand-in runtime; this half drives the product's
 * own `NativeBackend`, its dial limit and the runtime's own framing, which accepts E2EE v2.
 *
 * Each call runs inside a label, which the backend's budget gives the account it makes for the
 * call (`LabelledBudget`), and the dial limit holds fewer slots than a round has calls, so some
 * sockets are dialled when another call's release grants the slot. A socket's frames are
 * matched to a call by its answer: each method in a round answers a result of its own shape. The
 * test asserts counts only, so a failure never prints the runtime's content.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { loadEnv } from "../../config/env.js";
import { createPairedTarget } from "../../fleet/target.js";
import {
  builtSockets,
  callLabels,
  forgetBuiltSockets,
  LabelledBudget,
  type ParseRecord,
  recordParses,
} from "../../test-support/native/answer-accounts.js";
import { assertInsideRunner, HARNESS_ENVIRONMENT_NAME } from "../../test-support/orca-cli.js";
import type { BackendRequest } from "../request.js";
import { NativeBackend } from "./backend/native-backend.js";

vi.mock(import("./socket/deferred-web-socket.js"), async (importOriginal) => {
  const { accountedSocketModule } = await import("../../test-support/native/answer-accounts.js");
  return accountedSocketModule(await importOriginal());
});

const HARNESS = createPairedTarget({ name: "harness", environmentName: HARNESS_ENVIRONMENT_NAME });
/** Read methods whose results differ in shape, so an answer names the method that asked for it. */
const METHODS = ["status.get", "worktree.list", "terminal.list", "repo.list"] as const;
/** Fewer than a round's calls, so half of each round waits for another call's slot. */
const DIAL_SLOTS = 2;
/** Rounds of one call per method each: a method is never asked twice at once. */
const ROUNDS = 3;

let native: NativeBackend;
/** Each method's result shape, learned before any parse is recorded. */
const shapes = new Map<string, string>();
let recording: ReturnType<typeof recordParses> | undefined;

/** The native backend from the runner's configuration, with {@link DIAL_SLOTS} dial slots. */
function createNativeBackend(): NativeBackend {
  const env = loadEnv({ variables: process.env });
  if (env.ORCA_USER_DATA_PATH === undefined) {
    throw new Error("ORCA_USER_DATA_PATH must be set in the runner container");
  }
  return new NativeBackend({
    orcaUserDataPath: env.ORCA_USER_DATA_PATH,
    defaults: {
      timeoutMs: env.ORCA_MCP_CALL_TIMEOUT_MS,
      outputLimitBytes: env.ORCA_MCP_OUTPUT_LIMIT_BYTES,
    },
    dialConcurrency: DIAL_SLOTS,
    answerBudget: new LabelledBudget(),
  });
}

/** A request for `rpc:<method>` on the harness target. */
function rpc(method: string): BackendRequest {
  return { target: HARNESS, operation: { surface: "rpc", name: method }, args: { kind: "rpc" } };
}

/** The sorted keys of a value's `result`, when the value is a successful answer frame. */
function answerShape(value: unknown): string | undefined {
  if (typeof value !== "object" || value === null || !("ok" in value) || value.ok !== true) {
    return undefined;
  }
  const result = "result" in value ? value.result : undefined;
  return typeof result === "object" && result !== null
    ? Object.keys(result).sort().join(",")
    : typeof result;
}

/** The method whose answer has this shape, or undefined when no method's has. */
function methodOfShape(shape: string): string | undefined {
  return [...shapes].find(([, known]) => known === shape)?.[0];
}

/** Each socket's frames, by the socket's serial. */
function framesBySocket(frames: readonly ParseRecord[]): Map<number | undefined, ParseRecord[]> {
  const bySocket = new Map<number | undefined, ParseRecord[]>();
  for (const frame of frames) {
    bySocket.set(frame.socket, [...(bySocket.get(frame.socket) ?? []), frame]);
  }
  return bySocket;
}

/** The call a socket's answer names, or undefined when it carried no answer a method names. */
function callOfSocket(frames: readonly ParseRecord[]): string | undefined {
  const shape = frames
    .map((frame) => answerShape(frame.value))
    .find((found) => found !== undefined);
  return shape === undefined ? undefined : methodOfShape(shape);
}

/** How many frames each reading charged to a call other than the one the socket's answer names. */
function misattributions(frames: readonly ParseRecord[]): { explicit: number; inherited: number } {
  let explicit = 0;
  let inherited = 0;
  for (const socketFrames of framesBySocket(frames).values()) {
    const owner = callOfSocket(socketFrames);
    explicit += socketFrames.filter((frame) => frame.explicit !== owner).length;
    inherited += socketFrames.filter((frame) => frame.inherited !== owner).length;
  }
  return { explicit, inherited };
}

/**
 * How many frames arrived on a socket after another socket's frame had come since its own last
 * one: zero when each socket's frames came in one unbroken run.
 */
function interleavedFrames(frames: readonly ParseRecord[]): number {
  const seen = new Set<number | undefined>();
  let interleaved = 0;
  frames.forEach((frame, index) => {
    if (seen.has(frame.socket) && frames[index - 1]?.socket !== frame.socket) {
      interleaved += 1;
    }
    seen.add(frame.socket);
  });
  return interleaved;
}

/** One round: every method at once, each labelled with its name, which labels its account. */
async function round(): Promise<void> {
  await Promise.all(
    METHODS.map((method) => callLabels.run(method, () => native.call(rpc(method)))),
  );
}

beforeAll(async () => {
  assertInsideRunner();
  native = createNativeBackend();
  // Unrecorded: passes the protocol check, and learns each method's result shape.
  recording = recordParses();
  for (const method of METHODS) {
    await native.call(rpc(method));
    const shape = recording.parses
      .map((parse) => answerShape(parse.value))
      .filter(Boolean)
      .at(-1);
    shapes.set(method, shape ?? "");
  }
  recording.restore();
  recording = undefined;
});

afterEach(() => {
  recording?.restore();
  recording = undefined;
});

afterAll(async () => {
  await native.closeAll();
});

describe("which call a native frame is charged to, against the paired harness server", () => {
  it("learned a distinct result shape for every method", () => {
    expect(new Set(shapes.values()).size).toBe(METHODS.length);
  });

  it("charges every frame to the call that dialled its socket, through the dial limit", async () => {
    forgetBuiltSockets();
    recording = recordParses();

    for (let index = 0; index < ROUNDS; index += 1) {
      await round();
    }
    const frames = recording.parses.filter((parse) => parse.isFrame);

    const calls = METHODS.length * ROUNDS;
    const sockets = framesBySocket(frames);
    expect({
      socketsBuilt: builtSockets.length,
      socketsWithFrames: sockets.size,
      socketsWithoutACall: [...sockets.values()].filter((each) => callOfSocket(each) === undefined)
        .length,
      misattributed: misattributions(frames),
    }).toEqual({
      socketsBuilt: calls,
      socketsWithFrames: calls,
      socketsWithoutACall: 0,
      misattributed: { explicit: 0, inherited: 0 },
    });
    expect(interleavedFrames(frames)).toBeGreaterThan(0);
  });
});
