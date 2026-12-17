import { createConnection, Socket } from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import { afterEach, describe, expect, it } from "vitest";
import {
  deadlineOf,
  endingErrorOf,
  endingOf,
  type LocalCall,
  ourCall,
  SCRIPTED_METHOD,
  SCRIPTED_TIMEOUT_MS,
} from "../../../test-support/native/local-calls.js";
import {
  okLine,
  SCRIPTED_AUTH_TOKEN,
  SCRIPTED_RUNTIME_ID,
  type Script,
  ScriptedLocalRuntime,
  type ScriptedRequest,
} from "../../../test-support/native/scripted-local-runtime.js";
import { AnswerBudget, NEVER_REFUSED_CHARACTERS } from "../../_shared/answer-budget.js";
import { ANSWER_TEXT_LIMITS, MAX_ANSWER_BYTES } from "../../_shared/answer-limits.js";
import { AnswerSlots, FREE_ANSWER_BYTES } from "../../_shared/answer-slots.js";
import { AnswerTurns } from "../../_shared/answer-turns.js";
import { AnswerMemoryFullError } from "../native-errors.js";
import {
  INLINE_LINE_BYTES,
  LOCAL_REPLY_LIMITS,
  type LocalReplyLimits,
  localEndpointOf,
  sendLocalRequest,
} from "./local-socket-request.js";

const KIB = 1024;
const MIB = 1024 * KIB;
/** Small limits, so the reply a test sends can pass them. */
const SMALL_LIMITS: LocalReplyLimits = {
  maxLineBytes: MIB,
  freeBytes: 64 * KIB,
  text: { maxTokens: 64, maxDepth: 8, maxTokensWithLineBreaks: 64 },
};
/** Limits whose free bytes a line that arrives in one chunk passes. */
const TINY_FREE_LIMITS: LocalReplyLimits = { ...SMALL_LIMITS, freeBytes: KIB };
/** Past the free bytes of {@link TINY_FREE_LIMITS}, and short enough to arrive in one chunk. */
const ONE_CHUNK_BYTES = 2 * KIB;
/** Between the free bytes and the cap of {@link SMALL_LIMITS}, far from both. */
const NEEDS_A_SLOT_BYTES = 768 * KIB;
/** Several times the cap of {@link SMALL_LIMITS}. */
const OVER_THE_CAP_BYTES = 4 * MIB;
/** What a paused socket may still read past a limit: one chunk and the stream's own buffer. */
const PAUSED_SLACK_BYTES = 256 * KIB;
const SHORT_TIMEOUT_MS = 50;
/** The target the local reader's answers come from, as their key in the slots. */
const LOCAL = "local";
/** Long enough for a held reply to show it is waiting. */
const WAIT_MS = 100;

let runtime: ScriptedLocalRuntime | undefined;
afterEach(async () => {
  await runtime?.close();
  runtime = undefined;
});

/** Starts the scripted runtime for one test; it closes after the test. */
async function runtimeWith(script: Script): Promise<ScriptedLocalRuntime> {
  runtime = await ScriptedLocalRuntime.start(script);
  return runtime;
}

/** A reply whose result is `bytes` long, so its line needs a slot or passes the cap. */
function replyOf(bytes: number): Script {
  return (request: ScriptedRequest) => [{ write: okLine(request, "a".repeat(bytes)) }];
}

/** Opens sockets as the reader would, and keeps them so a test can see they were destroyed. */
function recordingConnect() {
  const sockets: Socket[] = [];
  const connect = (endpoint: string) => {
    const socket = createConnection(endpoint);
    sockets.push(socket);
    return socket;
  };
  return { sockets, connect };
}

describe("LOCAL_REPLY_LIMITS", () => {
  it("are the limits of every other answer path", () => {
    expect(LOCAL_REPLY_LIMITS).toEqual({
      maxLineBytes: MAX_ANSWER_BYTES,
      freeBytes: FREE_ANSWER_BYTES,
      text: ANSWER_TEXT_LIMITS,
    });
  });
});

describe("sendLocalRequest: slots for long lines", () => {
  it("reads a line under the free bytes without a slot", async () => {
    const slots = new AnswerSlots(1);
    const release = await slots.hold(LOCAL);
    const scripted = await runtimeWith(replyOf(KIB));

    const ending = await endingOf(ourCall(scripted, { options: { slots, limits: SMALL_LIMITS } }));

    expect(ending).toMatchObject({ reply: { ok: true } });
    release();
  });

  it("pauses a line past the free bytes until a slot is free, then reads it", async () => {
    const slots = new AnswerSlots(1);
    const release = await slots.hold(LOCAL);
    const scripted = await runtimeWith(replyOf(NEEDS_A_SLOT_BYTES));
    const { sockets, connect } = recordingConnect();
    let isSettled = false;

    const calling = ourCall(scripted, { options: { slots, limits: SMALL_LIMITS, connect } });
    void calling.finally(() => (isSettled = true));
    await delay(WAIT_MS);
    const bytesWhileWaiting = sockets[0]?.bytesRead ?? 0;
    release();

    expect(isSettled).toBe(false);
    expect(bytesWhileWaiting).toBeLessThan(SMALL_LIMITS.freeBytes + PAUSED_SLACK_BYTES);
    await expect(calling).resolves.toMatchObject({ ok: true });
  });

  it("gives its slot back once the line is read", async () => {
    const slots = new AnswerSlots(1);
    const scripted = await runtimeWith(replyOf(NEEDS_A_SLOT_BYTES));

    await ourCall(scripted, { options: { slots, limits: SMALL_LIMITS } });

    const release = await slots.hold(LOCAL, AbortSignal.timeout(WAIT_MS));
    release();
  });

  it("reads a whole line the runtime closed after, once a slot is free", async () => {
    const slots = new AnswerSlots(1);
    const release = await slots.hold(LOCAL);
    const replyThenClose: Script = (request) => [
      { write: okLine(request, "a".repeat(ONE_CHUNK_BYTES)) },
      { close: true },
    ];
    const scripted = await runtimeWith(replyThenClose);

    const calling = ourCall(scripted, { options: { slots, limits: TINY_FREE_LIMITS } });
    await delay(WAIT_MS);
    release();

    await expect(calling).resolves.toMatchObject({ ok: true });
  });

  it("times out waiting for a slot within the call's own timeout, and takes no slot after", async () => {
    const slots = new AnswerSlots(1);
    const release = await slots.hold(LOCAL);
    const scripted = await runtimeWith(replyOf(ONE_CHUNK_BYTES));
    const call = { timeoutMs: SHORT_TIMEOUT_MS, options: { slots, limits: TINY_FREE_LIMITS } };

    const ending = await endingOf(ourCall(scripted, call));
    release();

    expect(ending).toMatchObject({ error: { code: "runtime_timeout", data: undefined } });
    const again = await slots.hold(LOCAL, AbortSignal.timeout(WAIT_MS));
    again();
  });

  it("refuses a line past the cap before reading the rest of it", async () => {
    const scripted = await runtimeWith(replyOf(OVER_THE_CAP_BYTES));
    const { sockets, connect } = recordingConnect();

    const ending = await endingOf(
      ourCall(scripted, { options: { limits: SMALL_LIMITS, connect } }),
    );

    expect(ending).toMatchObject({ error: { code: "reply_too_large" } });
    expect(sockets[0]?.bytesRead).toBeLessThan(SMALL_LIMITS.maxLineBytes + PAUSED_SLACK_BYTES);
  });
});

/** Every way an exchange can end, with the call that ends it that way. */
const WAYS_OUT: readonly {
  readonly name: string;
  readonly script: Script;
  readonly call?: LocalCall;
}[] = [
  { name: "a reply", script: (request) => [{ write: okLine(request, 1) }] },
  {
    name: "a line over the cap",
    script: replyOf(OVER_THE_CAP_BYTES),
    call: { options: { limits: SMALL_LIMITS } },
  },
  {
    name: "a line over the text limits",
    script: (request) => [{ write: okLine(request, Array<number>(100).fill(0)) }],
    call: { options: { limits: SMALL_LIMITS } },
  },
  { name: "a bad frame", script: () => [{ write: "not json\n" }] },
  { name: "the runtime closing", script: () => [{ close: true }] },
  { name: "the timeout", script: () => [], call: { timeoutMs: SHORT_TIMEOUT_MS } },
  {
    name: "a cancelled call",
    script: () => [],
    call: { signal: AbortSignal.timeout(SHORT_TIMEOUT_MS) },
  },
];

describe("sendLocalRequest: every way out", () => {
  it.each(WAYS_OUT)(
    "destroys the socket after $name, and leaves the runtime no connection",
    async ({ script, call }) => {
      const scripted = await runtimeWith(script);
      const { sockets, connect } = recordingConnect();

      const ending = await endingOf(
        ourCall(scripted, { ...call, options: { ...call?.options, connect } }),
      );

      expect(sockets).toHaveLength(1);
      expect(sockets[0]?.destroyed).toBe(true);
      await scripted.waitForNoConnections();
      expect(JSON.stringify(ending)).not.toContain(SCRIPTED_AUTH_TOKEN);
    },
  );

  it("ends with the caller's reason when the call is cancelled while it waits", async () => {
    const scripted = await runtimeWith(() => []);
    const caller = new AbortController();
    const reason = new Error("cancelled by the caller");

    const calling = ourCall(scripted, { signal: caller.signal });
    await delay(SHORT_TIMEOUT_MS);
    caller.abort(reason);

    await expect(calling).rejects.toBe(reason);
  });

  it("says the request was not sent when the socket never connects before the timeout", async () => {
    const scripted = await runtimeWith(() => []);
    const unconnected = new Socket();
    const call = { timeoutMs: SHORT_TIMEOUT_MS, options: { connect: () => unconnected } };

    const ending = await endingOf(ourCall(scripted, call));

    expect(ending).toMatchObject({
      error: { code: "runtime_timeout", data: { requestSent: false } },
    });
    expect(unconnected.destroyed).toBe(true);
  });

  it("gives Orca's access-denied error when the socket is refused by permissions", async () => {
    const scripted = await runtimeWith(() => []);
    const denied = Object.assign(new Error("connect EACCES"), { code: "EACCES" });
    const failing = () => new Socket().destroy(denied);

    const ending = await endingOf(ourCall(scripted, { options: { connect: failing } }));

    expect(ending).toMatchObject({ error: { code: "runtime_access_denied" } });
    expect(JSON.stringify(ending)).not.toContain(SCRIPTED_AUTH_TOKEN);
  });

  it("puts the runtime's token in the request line only", async () => {
    const scripted = await runtimeWith((request) => [{ write: okLine(request, 1) }]);

    const reply = await ourCall(scripted);

    expect(JSON.stringify(reply)).not.toContain(SCRIPTED_AUTH_TOKEN);
    expect(scripted.requestLines.join("")).toContain(SCRIPTED_AUTH_TOKEN);
  });
});

describe("localEndpointOf", () => {
  const unix = {
    runtimeId: SCRIPTED_RUNTIME_ID,
    transports: [{ kind: "unix", endpoint: "/path/to/rt.sock" }],
  };
  const pipe = {
    runtimeId: SCRIPTED_RUNTIME_ID,
    transports: [{ kind: "named-pipe", endpoint: "/path/to/rt.sock" }],
  };

  it("gives a unix socket whose directory is trusted", () => {
    expect(localEndpointOf(unix as never, () => true)).toBe("/path/to/rt.sock");
  });

  it("refuses a unix socket whose directory is not private, with Orca's words", () => {
    const refusing = () => localEndpointOf(unix as never, () => false);

    expect(() => refusing()).toThrow("Orca runtime socket directory is not private to this user.");
    expect(endingErrorOf(captured(refusing)).code).toBe("runtime_unavailable");
  });

  it("gives a named pipe without the directory check, as Orca's client does", () => {
    let isChecked = false;
    const check = () => {
      isChecked = true;
      return false;
    };

    expect(localEndpointOf(pipe as never, check)).toBe("/path/to/rt.sock");
    expect(isChecked).toBe(false);
  });
});

describe("sendLocalRequest: what it checks before connecting", () => {
  it("refuses a timeout that is not a whole number, without connecting", async () => {
    const scripted = await runtimeWith(() => []);
    const { sockets, connect } = recordingConnect();
    const request = {
      metadata: scripted.metadata() as never,
      method: SCRIPTED_METHOD,
      params: undefined,
    };

    const run = new AnswerTurns().open();
    const calling = sendLocalRequest(request, deadlineOf(1.5), {
      slots: new AnswerSlots(),
      target: LOCAL,
      connect,
      run,
      account: new AnswerBudget().accountFor(run, LOCAL),
    });

    await expect(calling).rejects.toMatchObject({ code: "invalid_argument" });
    expect(sockets).toEqual([]);
  });
});

/** The error a function throws. */
function captured(run: () => unknown): unknown {
  try {
    run();
  } catch (error) {
    return error;
  }
  throw new Error("expected a throw");
}

/** A reply line longer than the lines parsed where they arrive. */
const LONG_ANSWER = "a".repeat(INLINE_LINE_BYTES * 2);

/** A queue of answer steps whose hops the test runs, and the hops scheduled so far. */
function heldTurns(): { turns: AnswerTurns; hops: (() => void)[]; runHops: () => Promise<void> } {
  const hops: (() => void)[] = [];
  const turns = new AnswerTurns({ hop: (callback) => hops.push(callback) });
  const runHops = async () => {
    for (let hop = hops.shift(); hop !== undefined; hop = hops.shift()) {
      hop();
      await delay(1);
    }
  };
  return { turns, hops, runHops };
}

describe("sendLocalRequest: a reply read in a call's run", () => {
  it("parses the reply in the run's turn, and does not fail for time while it waits", async () => {
    const scripted = await runtimeWith((request) => [{ write: okLine(request, LONG_ANSWER) }]);
    const { turns, hops, runHops } = heldTurns();
    const run = turns.open();
    const call = { timeoutMs: SHORT_TIMEOUT_MS, options: { limits: SMALL_LIMITS, run } };

    const calling = endingOf(ourCall(scripted, call));
    await delay(SHORT_TIMEOUT_MS * 3);
    expect(hops).toHaveLength(1);
    await runHops();

    expect(await calling).toMatchObject({ reply: { ok: true, result: LONG_ANSWER } });
  });

  it("restarts its clock after a keepalive line, and reads the reply after it in a turn", async () => {
    const scripted = await runtimeWith((request) => [
      { write: '{"_keepalive":true}\n' },
      { write: okLine(request, "answer") },
    ]);
    const run = new AnswerTurns().open();

    const ending = await endingOf(ourCall(scripted, { options: { limits: SMALL_LIMITS, run } }));

    expect(ending).toMatchObject({ reply: { ok: true, result: "answer" } });
  });

  it("keeps a long line's slot until the run closes, and marks the answer heavy", async () => {
    const slots = new AnswerSlots(1);
    const scripted = await runtimeWith(replyOf(ONE_CHUNK_BYTES));
    const run = new AnswerTurns().open();
    const options = { slots, limits: TINY_FREE_LIMITS, run };

    await ourCall(scripted, { options });
    const blocked = await slots.hold(LOCAL, AbortSignal.timeout(WAIT_MS)).catch(() => "still held");

    expect(blocked).toBe("still held");
    expect(run.isHeavy).toBe(true);
    run.close();
    const release = await slots.hold(LOCAL, AbortSignal.timeout(WAIT_MS));
    release();
  });

  it("gives the run's cancellation error when the caller cancels while the line waits for its turn", async () => {
    const scripted = await runtimeWith((request) => [{ write: okLine(request, LONG_ANSWER) }]);
    const { turns } = heldTurns();
    const controller = new AbortController();
    const run = turns.open(controller.signal);
    run.bind({ operation: { surface: "rpc", name: SCRIPTED_METHOD } });

    const calling = ourCall(scripted, { options: { limits: SMALL_LIMITS, run } });
    await delay(WAIT_MS);
    controller.abort();

    await expect(calling).rejects.toMatchObject({ code: "cancelled", retryable: false });
  });

  it("ends a call cancelled while only keep-alives have arrived with the cancellation's own reason", async () => {
    const script: Script = () => [
      { write: '{"_keepalive":true}\n' },
      { write: '{"_keepalive":true}\n' },
    ];
    const scripted = await runtimeWith(script);
    const controller = new AbortController();
    const reason = new Error("The caller cancelled.");
    const options = { limits: SMALL_LIMITS, run: new AnswerTurns().open() };

    const calling = ourCall(scripted, { options, signal: controller.signal });
    await delay(WAIT_MS);
    controller.abort(reason);

    await expect(calling).rejects.toBe(reason);
  });
});

describe("sendLocalRequest: the server's budget for answer text", () => {
  /** A budget whose half for one target is the never-refused size: a longer line is refused. */
  const SMALL_BUDGET = 2 * NEVER_REFUSED_CHARACTERS;

  /** A deadline that notes each error marked as the answer's own. */
  function notingDeadline() {
    const noted: unknown[] = [];
    const deadline = {
      ...deadlineOf(SCRIPTED_TIMEOUT_MS),
      answerFailed: (error: unknown) => {
        noted.push(error);
        return error;
      },
    };
    return { noted, deadline };
  }

  it("charges each whole line before it is parsed, in place of the line before it", async () => {
    const written: string[] = [];
    const scripted = await runtimeWith((request) => {
      written.push(okLine(request, "answer"));
      return [{ write: '{"_keepalive":true}\n' }, { write: written[0] ?? "" }];
    });
    const budget = new AnswerBudget();
    const run = new AnswerTurns().open();
    const account = budget.accountFor(run, LOCAL);

    await ourCall(scripted, { options: { limits: SMALL_LIMITS, run, account } });
    const heldInRun = budget.heldCharacters;
    run.close();
    await new Promise((resolve) => setImmediate(resolve));

    expect({ heldInRun, after: budget.heldCharacters }).toEqual({
      heldInRun: (written[0] ?? "").trimEnd().length,
      after: 0,
    });
  });

  it("drops a long line the budget refuses before its turn, as the answer's own failure", async () => {
    const scripted = await runtimeWith(replyOf(NEVER_REFUSED_CHARACTERS));
    const run = new AnswerTurns().open();
    const account = new AnswerBudget(SMALL_BUDGET).accountFor(run, LOCAL);
    const { noted, deadline } = notingDeadline();
    const request = {
      metadata: scripted.metadata() as never,
      method: SCRIPTED_METHOD,
      params: undefined,
    };

    const error = await sendLocalRequest(request, deadline, {
      slots: new AnswerSlots(),
      target: LOCAL,
      limits: SMALL_LIMITS,
      run,
      account,
    }).catch((thrown: unknown) => thrown);
    run.close();

    expect(error).toBeInstanceOf(AnswerMemoryFullError);
    expect({ noted: noted.length, refused: account.isRefused }).toEqual({
      noted: 1,
      refused: true,
    });
    expect(noted[0]).toBe(error);
  });
});
