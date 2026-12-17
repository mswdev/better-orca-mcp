import { describe, expect, it } from "vitest";
import { parseTargetName, type TargetName } from "../../fleet/target.js";
import { WatchedBudget } from "../../test-support/answers/watched-budget.js";
import { FakeOrcaClient, type SentRequest } from "../../test-support/native/fake-orca-client.js";
import {
  FAKE_REPLY_ID,
  failedReply,
  okReply,
  StagedReplyServer,
} from "../../test-support/native/fake-replies.js";
import {
  AnswerBudget,
  MIN_BUDGET_CHARACTERS,
  NEVER_REFUSED_CHARACTERS,
  STAGED_PART_ENVELOPE_ALLOWANCE,
} from "../_shared/answer-budget.js";
import { MAX_ANSWER_BYTES, PAIRED_ANSWER_TEXT_LIMITS } from "../_shared/answer-limits.js";
import { LARGE_ANSWER_SLOTS, LARGE_ANSWERS_PER_TARGET } from "../_shared/answer-slots.js";
import { type AnswerRun, AnswerTurns } from "../_shared/answer-turns.js";
import { ConcurrencyLimiter, QueueWaitAbortedError } from "../_shared/concurrency-limiter.js";
import { CallDeadline } from "./call-deadline.js";
import {
  NATIVE_CLIENT_CAPABILITIES,
  STRUCTURED_SESSION_CAPABILITY,
} from "./client-capabilities.js";
import { AnswerMemoryFullError, ReplyTooLargeError } from "./native-errors.js";
import {
  RemoteRuntimeClientError,
  RUNTIME_RPC_READ_STAGED_REPLY_METHOD,
  type RuntimeRpcResponse,
  type RuntimeRpcSuccess,
  readRuntimeRpcStagedReply,
} from "./orca-client.js";
import {
  LastPartTurn,
  MAX_STAGED_REPLY_ID_LENGTH,
  MAX_STAGED_REPLY_LENGTH,
  PairedRuntimeChannel,
  StagedReplyLimits,
  type StagedReplyReader,
} from "./paired-channel.js";

const TARGET = parseTargetName("harness");
/** A read limit far above every answer these tests stage, unless a test says otherwise. */
const ROOMY_LENGTH = 1_000_000;
const MEBI = 1024 * 1024;
const TIMEOUT_MS = 5_000;
const CONNECTION = {
  endpoint: "wss://orca.example.com:6768",
  hostPublicKeyB64: "fake-host-key",
  credential: { deviceToken: "fake-token" },
};

/** What a test channel shares with others, and which target it sends to. */
interface ChannelSetup {
  readonly target?: TargetName;
  readonly stagedReplies?: StagedReplyLimits;
  readonly limiter?: ConcurrencyLimiter;
  /** The call's run; a run of a queue of its own by default. */
  readonly run?: AnswerRun;
  /** The budget the run's account is in; a roomy one of its own by default. */
  readonly budget?: AnswerBudget;
  /** The staged-reply reader; Orca's own by default. */
  readonly reader?: StagedReplyReader;
}

/** A channel over a fake client, with a dial limit of one and a roomy read limit by default. */
function channelWith(client: FakeOrcaClient, setup: ChannelSetup = {}): PairedRuntimeChannel {
  const run = setup.run ?? new AnswerTurns().open();
  return new PairedRuntimeChannel({
    client,
    limiter: setup.limiter ?? new ConcurrencyLimiter(1),
    target: setup.target ?? TARGET,
    connection: CONNECTION,
    stagedReplies: setup.stagedReplies ?? new StagedReplyLimits(ROOMY_LENGTH),
    run,
    account: (setup.budget ?? new AnswerBudget()).accountFor(run, setup.target ?? TARGET),
    ...(setup.reader === undefined ? {} : { reader: setup.reader }),
  });
}

/**
 * Sends one request on a channel with a run of its own, closing the run once the send settles, as
 * the gate does: the run frees the slots its answer kept.
 */
async function sendInOwnRun(
  client: FakeOrcaClient,
  setup: ChannelSetup,
  request: {
    readonly method: string;
    readonly params: Record<string, unknown> | undefined;
    readonly deadline: CallDeadline;
  },
): Promise<RuntimeRpcResponse<unknown>> {
  const run = new AnswerTurns().open();
  try {
    return await channelWith(client, { ...setup, run }).send(
      request.method,
      request.params,
      request.deadline,
    );
  } finally {
    run.close();
  }
}

/** A whole answer of about `length` characters of JSON. */
function answerOfLength(length: number): ReturnType<typeof okReply> {
  return okReply({ text: "x".repeat(length) });
}

/**
 * A client whose part reads wait until the test lets them go, counting how many wait at once:
 * each staged answer is one part, so that is how many staged answers are being read at once.
 */
class HeldParts {
  readonly client = new FakeOrcaClient();
  private readonly waiting: (() => void)[] = [];
  private inFlight = 0;
  /** The most part reads that were waiting at the same time. */
  most = 0;

  constructor(private readonly staged: StagedReplyServer) {
    this.client.responder = (request) => this.answer(request);
  }

  /** Lets every waiting part read go, until the sends are all settled. */
  async releaseUntilSettled(sends: Promise<unknown>[]): Promise<void> {
    let isSettled = false;
    void Promise.allSettled(sends).then(() => {
      isSettled = true;
    });
    while (!isSettled) {
      await new Promise((resolve) => setImmediate(resolve));
      for (const release of this.waiting.splice(0)) {
        release();
      }
    }
  }

  private async answer(request: SentRequest): Promise<RuntimeRpcResponse<unknown>> {
    const part = this.staged.answerPart(request.method, request.params);
    if (part === undefined) {
      return this.staged.stagedAnswer();
    }
    this.inFlight += 1;
    this.most = Math.max(this.most, this.inFlight);
    await new Promise<void>((resolve) => this.waiting.push(resolve));
    this.inFlight -= 1;
    return part;
  }
}

describe("PairedRuntimeChannel", () => {
  it("sends on the saved connection with the declared capabilities and no envelope", async () => {
    const client = new FakeOrcaClient();
    const deadline = new CallDeadline(TIMEOUT_MS);

    const reply = await channelWith(client).send("worktree.list", { limit: 1 }, deadline);

    deadline.dispose();
    expect(reply).toEqual(okReply({ method: "worktree.list" }));
    expect(client.requests[0]).toMatchObject({
      connection: CONNECTION,
      method: "worktree.list",
      params: { limit: 1 },
      envelope: undefined,
      validateStatus: undefined,
      signal: deadline.signal,
      clientCapabilities: NATIVE_CLIENT_CAPABILITIES,
    });
    expect(client.requests[0]?.timeoutMs).toBeLessThanOrEqual(TIMEOUT_MS);
  });

  it("declares the structured-session capability on a chat method's socket only", async () => {
    const client = new FakeOrcaClient();
    const deadline = new CallDeadline(TIMEOUT_MS);
    await sendInOwnRun(
      client,
      {},
      { method: "agentSession.history", params: { sessionId: "s" }, deadline },
    );
    await sendInOwnRun(client, {}, { method: "status.get", params: undefined, deadline });

    deadline.dispose();
    expect(client.requests.map((request) => request.clientCapabilities)).toEqual([
      [...NATIVE_CLIENT_CAPABILITIES, STRUCTURED_SESSION_CAPABILITY],
      NATIVE_CLIENT_CAPABILITIES,
    ]);
  });

  it("reassembles a staged reply from its parts, each on its own socket", async () => {
    const client = new FakeOrcaClient();
    const whole = okReply({ files: Array.from({ length: 50 }, (_, index) => `file-${index}`) });
    const staged = new StagedReplyServer(whole, 3);
    client.responder = (request) =>
      staged.answerPart(request.method, request.params) ?? staged.stagedAnswer();
    const deadline = new CallDeadline(TIMEOUT_MS);

    const reply = await channelWith(client).send("files.list", undefined, deadline);

    deadline.dispose();
    expect(reply).toEqual(whole);
    expect(staged.partsRead.sort((a, b) => a - b)).toHaveLength(3);
    expect(client.requests.map((request) => request.method)).toEqual([
      "files.list",
      "rpc.readStagedReply",
      "rpc.readStagedReply",
      "rpc.readStagedReply",
    ]);
  });

  it("rejects with the abort reason when the deadline fires", async () => {
    const client = new FakeOrcaClient();
    client.responder = () => new Promise(() => undefined);
    const caller = new AbortController();
    const deadline = new CallDeadline(TIMEOUT_MS, caller.signal);

    const sending = channelWith(client).send("status.get", undefined, deadline);
    caller.abort();

    await expect(sending).rejects.toBeDefined();
    deadline.dispose();
  });
});

describe("PairedRuntimeChannel: staged answers too long to read", () => {
  it("refuses one over the read limit before it requests any part", async () => {
    const client = new FakeOrcaClient();
    const staged = new StagedReplyServer(answerOfLength(2_000), 3);
    client.responder = (request) =>
      staged.answerPart(request.method, request.params) ?? staged.stagedAnswer();
    const stagedReplies = new StagedReplyLimits(1_000);
    const deadline = new CallDeadline(TIMEOUT_MS);

    const sending = channelWith(client, { stagedReplies }).send("files.list", undefined, deadline);

    await expect(sending).rejects.toEqual(new ReplyTooLargeError());
    deadline.dispose();
    expect(client.requests.map((request) => request.method)).toEqual(["files.list"]);
    expect(staged.partsRead).toEqual([]);
  });

  it("refuses one over 20 Mi characters at once, though every staged-read slot is taken", async () => {
    const client = new FakeOrcaClient();
    client.responder = () =>
      failedReply("reply_staged", "staged", {
        replyId: "staged-1",
        length: MAX_STAGED_REPLY_LENGTH + 1,
      });
    const stagedReplies = new StagedReplyLimits();
    const holder = new AbortController();
    void stagedReplies.hold(TARGET, holder.signal);
    void stagedReplies.hold(parseTargetName("other"), holder.signal);
    const deadline = new CallDeadline(TIMEOUT_MS);

    const sending = channelWith(client, { stagedReplies }).send("git.diff", {}, deadline);

    await expect(sending).rejects.toEqual(new ReplyTooLargeError());
    deadline.dispose();
    expect(client.requests.map((request) => request.method)).toEqual(["git.diff"]);
  });

  it.each([
    ["no object", "not a handle"],
    ["null", null],
    ["no numeric length", { replyId: "staged-1", length: "huge" }],
  ])("leaves a handle with %s to Orca's reader, which refuses it as invalid", async (_, data) => {
    const client = new FakeOrcaClient();
    client.responder = () => failedReply("reply_staged", "staged", data);
    const deadline = new CallDeadline(TIMEOUT_MS);

    const sending = channelWith(client).send("files.list", undefined, deadline);

    await expect(sending).rejects.toMatchObject({ code: "invalid_runtime_response" });
    deadline.dispose();
    expect(client.requests).toHaveLength(1);
  });

  it("reads one exactly at the read limit", async () => {
    const client = new FakeOrcaClient();
    const whole = answerOfLength(500);
    const staged = new StagedReplyServer(whole, 2);
    client.responder = (request) =>
      staged.answerPart(request.method, request.params) ?? staged.stagedAnswer();
    const length = JSON.stringify(whole).length;
    const deadline = new CallDeadline(TIMEOUT_MS);

    const stagedReplies = new StagedReplyLimits(length);
    const reply = await channelWith(client, { stagedReplies }).send("files.list", {}, deadline);

    deadline.dispose();
    expect(reply).toEqual(whole);
  });

  it("returns Orca's own too-large answer to a part as it is", async () => {
    const client = new FakeOrcaClient();
    const staged = new StagedReplyServer(answerOfLength(500), 2);
    const refusal = failedReply("reply_too_large", "The part is too large.");
    client.responder = (request) =>
      staged.answerPart(request.method, request.params) === undefined
        ? staged.stagedAnswer()
        : refusal;
    const deadline = new CallDeadline(TIMEOUT_MS);

    const reply = await channelWith(client).send("files.list", undefined, deadline);

    deadline.dispose();
    expect(reply).toEqual(refusal);
  });

  it("returns an answer that is not staged without taking a staged-read slot", async () => {
    const client = new FakeOrcaClient();
    const refusal = failedReply("reply_too_large", "The result is too large to carry.");
    client.responder = () => refusal;
    const stagedReplies = new StagedReplyLimits(ROOMY_LENGTH);
    const held = stagedReplies.hold(TARGET, new AbortController().signal);
    const deadline = new CallDeadline(TIMEOUT_MS);

    const reply = await channelWith(client, { stagedReplies }).send("files.list", {}, deadline);

    deadline.dispose();
    void held;
    expect(reply).toEqual(refusal);
  });
});

/** A `reply_staged` handle, as Orca's types give it. */
type HandleReply = Extract<RuntimeRpcResponse<unknown>, { ok: false }>;

/** Orca's own staged-reply reader, recording each handle it is handed. */
class RecordingReader {
  /** The handles the reader was handed, in order. */
  readonly handles: unknown[] = [];

  readonly read: StagedReplyReader = <TResult>(
    response: RuntimeRpcResponse<TResult>,
    readPart: (params: unknown) => Promise<RuntimeRpcResponse<unknown>>,
    options: Parameters<StagedReplyReader>[2],
  ) => {
    this.handles.push(response);
    return readRuntimeRpcStagedReply(response, readPart, options);
  };
}

describe("PairedRuntimeChannel: the handle Orca's reader is handed", () => {
  /** How long each padding a misbehaving runtime adds to a handle is. */
  const PADDING = 100_000;
  /** One more part offset than Orca's handle schema takes (`runtime-rpc-staged-reply.ts:37`). */
  const PART_OFFSETS_PAST_ORCA_LIMIT = 67;

  /**
   * A client that stages an answer in parts, answering the call with the handle `handleFor`
   * makes of the honest one.
   */
  function clientWithHandle(
    staged: StagedReplyServer,
    handleFor: (honest: HandleReply) => RuntimeRpcResponse<unknown>,
  ): FakeOrcaClient {
    const client = new FakeOrcaClient();
    const handle = handleFor(staged.stagedAnswer() as HandleReply);
    client.responder = (request) => staged.answerPart(request.method, request.params) ?? handle;
    return client;
  }

  /** The handle with its data's fields replaced or added. */
  function withData(honest: HandleReply, fields: Record<string, unknown>): HandleReply {
    const data = honest.error.data as Record<string, unknown>;
    return { ...honest, error: { ...honest.error, data: { ...data, ...fields } } };
  }

  /** Sends one call with a recording reader: what it gave or threw, and what the reader got. */
  async function sendRecorded(client: FakeOrcaClient) {
    const reader = new RecordingReader();
    const deadline = new CallDeadline(TIMEOUT_MS);
    const outcome = await channelWith(client, { reader: reader.read })
      .send("files.list", {}, deadline)
      .catch((error: unknown) => error);
    deadline.dispose();
    return { outcome, handles: reader.handles };
  }

  /** The minimal handle Orca's reader is handed for these data. */
  function minimalHandle(data?: Record<string, unknown>): HandleReply {
    return {
      id: FAKE_REPLY_ID,
      ok: false,
      error: { code: "reply_staged", message: "", ...(data === undefined ? {} : { data }) },
    };
  }

  it("hands Orca's reader none of a padded handle's padding, and reads the answer as before", async () => {
    const whole = answerOfLength(3_000);
    const staged = new StagedReplyServer(whole, 2);
    const honest = staged.stagedAnswer() as HandleReply;
    const padding = "x".repeat(PADDING);
    const paddedData = withData(honest, { padding, nested: { more: padding } });
    const padded = {
      ...paddedData,
      error: { ...paddedData.error, message: padding },
      _meta: { runtimeId: padding, extra: padding },
    };

    const { outcome, handles } = await sendRecorded(clientWithHandle(staged, () => padded));

    expect(outcome).toEqual(whole);
    expect(handles).toEqual([minimalHandle(honest.error.data as Record<string, unknown>)]);
  });

  it("hands Orca's reader the fields it reads of an honest handle, end to end", async () => {
    const whole = okReply({ files: Array.from({ length: 50 }, (_, index) => `file-${index}`) });
    const staged = new StagedReplyServer(whole, 3);
    const honest = staged.stagedAnswer() as HandleReply;

    const { outcome, handles } = await sendRecorded(clientWithHandle(staged, () => honest));

    expect(outcome).toEqual(whole);
    expect(handles).toEqual([minimalHandle(honest.error.data as Record<string, unknown>)]);
    expect(staged.partsRead).toHaveLength(3);
  });

  it("keeps a reply id of the longest length the copy takes, code unit for code unit", async () => {
    const whole = answerOfLength(500);
    const staged = new StagedReplyServer(whole, 2);
    const replyId = `\uD800\uD83D\uDE00${"r".repeat(MAX_STAGED_REPLY_ID_LENGTH - 3)}`;
    const client = clientWithHandle(staged, (honest) => withData(honest, { replyId }));

    const { outcome } = await sendRecorded(client);

    expect(outcome).toEqual(whole);
    const partReplyIds = client.requests
      .filter((request) => request.method === RUNTIME_RPC_READ_STAGED_REPLY_METHOD)
      .map((request) => (request.params as { readonly replyId: string }).replyId);
    expect(partReplyIds).toEqual([replyId, replyId]);
    expect(replyId).toHaveLength(MAX_STAGED_REPLY_ID_LENGTH);
  });

  it.each<[string, Record<string, unknown>]>([
    ["no reply id", { replyId: undefined }],
    ["an empty reply id", { replyId: "" }],
    [
      "a reply id one character over the copy's limit",
      { replyId: "r".repeat(MAX_STAGED_REPLY_ID_LENGTH + 1) },
    ],
    ["a reply id that is not text", { replyId: 7 }],
    ["part offsets that are not a list", { partOffsets: "0,10" }],
    ["part offsets of null", { partOffsets: null }],
    [
      "one part offset more than Orca's schema takes",
      { partOffsets: Array.from({ length: PART_OFFSETS_PAST_ORCA_LIMIT }, (_, index) => index) },
    ],
    ["a negative part offset", { partOffsets: [0, -1] }],
    ["a fractional part offset", { partOffsets: [0, 1.5] }],
  ])(
    "ends a handle with %s as Orca's invalid staged reply, handing its reader no data",
    async (_name, fields) => {
      const staged = new StagedReplyServer(answerOfLength(500), 2);
      const client = clientWithHandle(staged, (honest) => withData(honest, fields));

      const { outcome, handles } = await sendRecorded(client);

      expect(outcome).toBeInstanceOf(RemoteRuntimeClientError);
      expect(outcome).toMatchObject({ code: "invalid_runtime_response" });
      expect(handles).toEqual([minimalHandle()]);
      expect(staged.partsRead).toEqual([]);
    },
  );

  it("refuses a handle over the read limit as too large, though it has no reply id", async () => {
    const client = new FakeOrcaClient();
    client.responder = () => failedReply("reply_staged", "staged", { length: ROOMY_LENGTH + 1 });

    const { outcome, handles } = await sendRecorded(client);

    expect(outcome).toEqual(new ReplyTooLargeError());
    expect(handles).toEqual([]);
  });
});

describe("PairedRuntimeChannel: staged answers read at once", () => {
  it(`reads at most ${LARGE_ANSWERS_PER_TARGET} staged answer at once for one target`, async () => {
    const held = new HeldParts(new StagedReplyServer(answerOfLength(100), 1));
    const setup = {
      stagedReplies: new StagedReplyLimits(ROOMY_LENGTH),
      limiter: new ConcurrencyLimiter(8),
    };
    const deadline = new CallDeadline(TIMEOUT_MS);
    const sends = [1, 2, 3].map(() =>
      sendInOwnRun(held.client, setup, { method: "files.list", params: undefined, deadline }),
    );
    await held.releaseUntilSettled(sends);

    deadline.dispose();
    expect(held.most).toBe(LARGE_ANSWERS_PER_TARGET);
    await expect(Promise.all(sends)).resolves.toHaveLength(3);
  });

  it(`reads at most ${LARGE_ANSWER_SLOTS} staged answers at once across targets`, async () => {
    const held = new HeldParts(new StagedReplyServer(answerOfLength(100), 1));
    const stagedReplies = new StagedReplyLimits(ROOMY_LENGTH);
    const limiter = new ConcurrencyLimiter(8);
    const deadline = new CallDeadline(TIMEOUT_MS);
    const targets = ["one", "two", "three", "four"].map((name) => parseTargetName(name));

    const sends = targets.map((target) =>
      sendInOwnRun(
        held.client,
        { target, stagedReplies, limiter },
        { method: "files.list", params: {}, deadline },
      ),
    );
    await held.releaseUntilSettled(sends);

    deadline.dispose();
    expect(held.most).toBe(LARGE_ANSWER_SLOTS);
  });
});

describe("PairedRuntimeChannel counting a staged answer before it parses it", () => {
  /** Sends one call whose answer is staged in two parts. */
  async function sendStaged(whole: RuntimeRpcSuccess<unknown>): Promise<unknown> {
    const client = new FakeOrcaClient();
    const staged = new StagedReplyServer(whole, 2);
    client.responder = (request) =>
      staged.answerPart(request.method, request.params) ?? staged.stagedAnswer();
    const deadline = new CallDeadline(TIMEOUT_MS);
    try {
      return await channelWith(client).send("files.list", {}, deadline);
    } finally {
      deadline.dispose();
    }
  }

  it.each([
    [
      "more tokens than Orca's clients parse",
      Array.from({ length: PAIRED_ANSWER_TEXT_LIMITS.maxTokens }, () => 0),
    ],
    [
      "a deeper nesting than Orca's clients parse",
      nestedArrays(PAIRED_ANSWER_TEXT_LIMITS.maxDepth),
    ],
    [
      "more line breaks than this server reads",
      "\n".repeat(PAIRED_ANSWER_TEXT_LIMITS.maxTokensWithLineBreaks),
    ],
  ])("refuses an answer with %s as too large", async (_label, result) => {
    const sending = sendStaged(okReply(result));

    await expect(sending).rejects.toEqual(new ReplyTooLargeError());
  });

  it("keeps Orca's own error for a staged answer that is not JSON", async () => {
    const client = new FakeOrcaClient();
    client.responder = (request) =>
      request.method === RUNTIME_RPC_READ_STAGED_REPLY_METHOD
        ? okReply({ text: "not json" })
        : failedReply("reply_staged", "staged", { replyId: "staged-1", length: 8 });
    const deadline = new CallDeadline(TIMEOUT_MS);

    const sending = channelWith(client).send("files.list", {}, deadline);

    await expect(sending).rejects.toMatchObject({ code: "invalid_runtime_response" });
    deadline.dispose();
  });
});

/** Arrays nested `depth` deep. */
function nestedArrays(depth: number): unknown {
  let value: unknown = [];
  for (let level = 1; level < depth; level += 1) {
    value = [value];
  }
  return value;
}

describe("StagedReplyLimits", () => {
  it("gives up waiting for a slot when the signal aborts", async () => {
    const limits = new StagedReplyLimits(ROOMY_LENGTH);
    const signal = new AbortController().signal;
    void limits.hold(TARGET, signal);
    const caller = new AbortController();

    const waiting = limits.hold(TARGET, caller.signal);
    caller.abort();

    await expect(waiting).rejects.toBeInstanceOf(QueueWaitAbortedError);
  });
});

describe("MAX_STAGED_REPLY_LENGTH", () => {
  it("is 16 Mi characters, the limit a backend's staged reads keep to", () => {
    expect(MAX_STAGED_REPLY_LENGTH).toBe(16 * MEBI);
    expect(MAX_STAGED_REPLY_LENGTH).toBe(MAX_ANSWER_BYTES);
    expect(new StagedReplyLimits().maxLength).toBe(MAX_STAGED_REPLY_LENGTH);
  });
});

/** A part read the test settles. */
class HeldPart {
  readonly reading: Promise<RuntimeRpcResponse<unknown>>;
  private settle: (part: RuntimeRpcResponse<unknown>) => void = () => undefined;

  /** @param text - The part's text. */
  constructor(private readonly text: string) {
    this.reading = new Promise((resolve) => {
      this.settle = resolve;
    });
  }

  /** Hands the part back. */
  resolve(): void {
    this.settle(okReply({ text: this.text }));
  }
}

/** Lets every queued microtask run. */
async function flushMicrotasks(): Promise<void> {
  for (let index = 0; index < 20; index += 1) {
    await Promise.resolve();
  }
}

describe("LastPartTurn", () => {
  it.each([
    ["the part that completes the answer resolves first", [0, 1]],
    ["the part that completes the answer resolves last", [1, 0]],
  ])("takes the turn on the read that resolves last: %s", async (_label, order) => {
    const turns: string[] = [];
    const run = { turn: async (step: string) => void turns.push(step) } as unknown as AnswerRun;
    const parts = [new HeldPart("abc"), new HeldPart("de")];
    const tracker = new LastPartTurn(5, run);
    const reads = parts.map((part) => tracker.read(() => part.reading));
    const seen: number[] = [];
    reads.forEach((read, index) => void read.then(() => seen.push(index)));

    parts[order[0] as number]?.resolve();
    await flushMicrotasks();
    expect(turns).toEqual([]);
    parts[order[1] as number]?.resolve();
    await flushMicrotasks();

    expect(turns).toEqual(["count-and-parse"]);
    expect(seen).toEqual(order);
  });

  it("takes no turn while the parts read so far fall short of the answer", async () => {
    const turns: string[] = [];
    const run = { turn: async (step: string) => void turns.push(step) } as unknown as AnswerRun;
    const tracker = new LastPartTurn(10, run);

    await tracker.read(async () => okReply({ text: "abc" }));
    await tracker.read(async () => failedReply("bad_part", "no"));
    await tracker.read(async () => okReply({ other: true }));

    expect(turns).toEqual([]);
    expect(tracker.isParseTurnGranted).toBe(false);
  });

  it("says the parse turn has come only once it is granted for the whole answer", async () => {
    let grant = () => {};
    const turn = () =>
      new Promise<void>((resolve) => {
        grant = resolve;
      });
    const tracker = new LastPartTurn(3, { turn } as unknown as AnswerRun);

    const reading = tracker.read(async () => okReply({ text: "abc" }));
    await flushMicrotasks();
    const wasGrantedBefore = tracker.isParseTurnGranted;
    grant();
    await reading;

    expect(wasGrantedBefore).toBe(false);
    expect(tracker.isParseTurnGranted).toBe(true);
  });
});

describe("PairedRuntimeChannel: a staged answer read in a call's run", () => {
  it("keeps its slot until the run closes, and parses in the run's turn", async () => {
    const whole = answerOfLength(3_000);
    const staged = new StagedReplyServer(whole, 3);
    const client = new FakeOrcaClient();
    client.responder = (request) =>
      staged.answerPart(request.method, request.params) ?? staged.stagedAnswer();
    const turns = new AnswerTurns();
    const steps: string[] = [];
    turns.watch((record) => record.kind === "grant" && steps.push(record.step));
    const stagedReplies = new StagedReplyLimits(ROOMY_LENGTH);
    const run = turns.open();
    const channel = channelWith(client, { stagedReplies, run });

    const reply = await channel.send("files.list", {}, new CallDeadline(TIMEOUT_MS));
    const held = stagedReplies.hold(TARGET, new AbortController().signal);
    let isHeld = true;
    void held.then(() => {
      isHeld = false;
    });
    await flushMicrotasks();

    expect(reply).toEqual(whole);
    expect(steps).toEqual(["count-and-parse"]);
    expect(run.isHeavy).toBe(true);
    expect(isHeld).toBe(true);
    run.close();
    await (await held)();
    expect(isHeld).toBe(false);
  });
});

describe("PairedRuntimeChannel: the server's budget for answer text", () => {
  /** A budget whose half for one target is the never-refused size: a larger answer is refused. */
  const SMALL_BUDGET = 2 * NEVER_REFUSED_CHARACTERS;
  /** Parts a staged answer is cut into. */
  const PARTS = 3;
  /** A misbehaving runtime's padding of a handle's message: far past a small answer's reservation. */
  const PADDING = 100_000;

  /**
   * An answer of backslashes: its JSON (about 200,000 characters) and the allowance fit the
   * never-refused size, and one part holding all of it, every backslash escaped again, is a frame
   * of about twice that, past the reservation and past the small budget's half for one target.
   */
  function backslashAnswer(): RuntimeRpcSuccess<unknown> {
    return okReply({ text: "\\".repeat(100_000) });
  }

  /** A client that stages this answer in parts. */
  /** A `reply_staged` handle whose message a misbehaving runtime padded to this length. */
  function paddedHandle(staged: StagedReplyServer, padding: number): RuntimeRpcResponse<unknown> {
    const handle = staged.stagedAnswer() as Extract<RuntimeRpcResponse<unknown>, { ok: false }>;
    return { ...handle, error: { ...handle.error, message: "x".repeat(padding) } };
  }

  /** A client that stages the whole answer in one part, behind a padded handle. */
  function paddedHandleClient(whole: RuntimeRpcSuccess<unknown>, padding: number): FakeOrcaClient {
    const client = new FakeOrcaClient();
    const staged = new StagedReplyServer(whole, 1);
    client.responder = (request) =>
      staged.answerPart(request.method, request.params) ?? paddedHandle(staged, padding);
    return client;
  }

  function stagingClient(whole: RuntimeRpcSuccess<unknown>, parts = PARTS): FakeOrcaClient {
    const client = new FakeOrcaClient();
    const staged = new StagedReplyServer(whole, parts);
    client.responder = (request) =>
      staged.answerPart(request.method, request.params) ?? staged.stagedAnswer();
    return client;
  }

  /**
   * Sends one call in a run the test closes, and what the budget held before the run closed. A
   * run frees what it kept one hop after it closes.
   */
  async function sendHeld(client: FakeOrcaClient, setup: ChannelSetup & { budget: AnswerBudget }) {
    const run = new AnswerTurns().open();
    const deadline = new CallDeadline(TIMEOUT_MS);
    try {
      const reply = await channelWith(client, { ...setup, run }).send("files.list", {}, deadline);
      return { reply, heldInRun: setup.budget.heldCharacters };
    } finally {
      run.close();
      deadline.dispose();
      await new Promise((resolve) => setImmediate(resolve));
    }
  }

  /** Sends one call whose deadline the caller cancels once it failed, and what it failed with. */
  async function failureAfterCancel(client: FakeOrcaClient, setup: ChannelSetup) {
    const caller = new AbortController();
    const deadline = new CallDeadline(TIMEOUT_MS, caller.signal);
    const error = await channelWith(client, setup)
      .send("files.list", {}, deadline)
      .catch((thrown: unknown) => thrown);
    caller.abort();
    deadline.dispose();
    return { error, endedByDeadline: deadline.hasEnded(error) };
  }

  it("dials each request in its run's account, and gives the charge back when the run closes", async () => {
    const budget = new AnswerBudget();
    const client = new FakeOrcaClient();
    const reply = answerOfLength(100);
    client.responder = () => reply;

    const { heldInRun } = await sendHeld(client, { budget });

    expect(client.requests[0]?.account).toBeDefined();
    expect({ heldInRun, after: budget.heldCharacters }).toEqual({
      heldInRun: JSON.stringify(reply).length,
      after: 0,
    });
  });

  it("fails a call whose answer the budget refused as dropped, an answer's own failure", async () => {
    const client = new FakeOrcaClient();
    client.responder = () => answerOfLength(NEVER_REFUSED_CHARACTERS);

    const outcome = await failureAfterCancel(client, { budget: new AnswerBudget(SMALL_BUDGET) });

    expect(outcome.error).toBeInstanceOf(AnswerMemoryFullError);
    expect(outcome.endedByDeadline).toBe(false);
  });

  it("keeps Orca's own invalid answer, unmarked, when the budget refused nothing", async () => {
    const client = new FakeOrcaClient();
    const invalid = new RemoteRuntimeClientError("invalid_runtime_response", "invalid");
    client.responder = () => {
      throw invalid;
    };

    const outcome = await failureAfterCancel(client, {});

    expect(outcome).toEqual({ error: invalid, endedByDeadline: true });
  });

  it("holds a staged answer's length and the allowance, not its honest handle besides it", async () => {
    const budget = new WatchedBudget();
    const whole = answerOfLength(3_000);
    const reservation = JSON.stringify(whole).length + STAGED_PART_ENVELOPE_ALLOWANCE;

    const { reply, heldInRun } = await sendHeld(stagingClient(whole), { budget });

    expect(reply).toEqual(whole);
    expect({ heldInRun, peak: budget.peak, after: budget.heldCharacters }).toEqual({
      heldInRun: reservation,
      peak: reservation,
      after: 0,
    });
  });

  it("holds the reservation alone while it reads two parts at once", async () => {
    const budget = new WatchedBudget();
    const whole = answerOfLength(4_000);
    const held = new HeldParts(new StagedReplyServer(whole, 5));
    const limiter = new ConcurrencyLimiter(2);

    const sending = sendHeld(held.client, { budget, limiter });
    await held.releaseUntilSettled([sending]);
    const { reply } = await sending;

    expect(reply).toEqual(whole);
    expect(held.most).toBe(2);
    expect(budget.peak).toBe(JSON.stringify(whole).length + STAGED_PART_ENVELOPE_ALLOWANCE);
    expect({ after: budget.heldCharacters, lowest: budget.lowest }).toEqual({
      after: 0,
      lowest: 0,
    });
  });

  it("keeps a padded handle's charge through the read while it is larger than the reservation", async () => {
    const budget = new WatchedBudget();
    const whole = answerOfLength(100);
    const client = paddedHandleClient(whole, PADDING);
    const handleFrame = JSON.stringify(
      paddedHandle(new StagedReplyServer(whole, 1), PADDING),
    ).length;

    const { reply, heldInRun } = await sendHeld(client, { budget });

    expect(reply).toEqual(whole);
    expect(handleFrame).toBeGreaterThan(
      JSON.stringify(whole).length + STAGED_PART_ENVELOPE_ALLOWANCE,
    );
    expect({
      heldInRun,
      peak: budget.peak,
      after: budget.heldCharacters,
      lowest: budget.lowest,
    }).toEqual({
      heldInRun: handleFrame,
      peak: handleFrame,
      after: 0,
      lowest: 0,
    });
  });

  it("charges a part's frame past the reservation at its length while the budget has room", async () => {
    const budget = new WatchedBudget();
    const whole = backslashAnswer();
    const partFrame = JSON.stringify(okReply({ text: JSON.stringify(whole) })).length;

    const { reply, heldInRun } = await sendHeld(stagingClient(whole, 1), { budget });

    expect(reply).toEqual(whole);
    expect(partFrame).toBeGreaterThan(
      JSON.stringify(whole).length + STAGED_PART_ENVELOPE_ALLOWANCE,
    );
    expect({ heldInRun, after: budget.heldCharacters, lowest: budget.lowest }).toEqual({
      heldInRun: partFrame,
      after: 0,
      lowest: 0,
    });
  });

  it("fails as dropped when a part's frame past the reservation finds the budget full", async () => {
    const budget = new WatchedBudget(SMALL_BUDGET);
    budget.accountFor({ keep: () => undefined }, "filler").charge(budget.targetCapacity);
    const client = stagingClient(backslashAnswer(), 1);

    const outcome = await failureAfterCancel(client, { budget });

    expect(outcome.error).toBeInstanceOf(AnswerMemoryFullError);
    expect(outcome.endedByDeadline).toBe(false);
    expect(client.requests.map((request) => request.method)).toEqual([
      "files.list",
      RUNTIME_RPC_READ_STAGED_REPLY_METHOD,
    ]);
    expect(budget.lowest).toBe(0);
  });

  it.each([
    ["a negative length", -MEBI],
    ["a length of zero", 0],
    ["a fractional length", 1.5],
  ])(
    "holds only the handle's charge for a staged handle with %s, and keeps Orca's refusal of it",
    async (_name, length) => {
      const budget = new AnswerBudget();
      const client = new FakeOrcaClient();
      const handle = failedReply("reply_staged", "staged", {
        replyId: "staged-1",
        length,
        partOffsets: [0],
      });
      client.responder = () => handle;
      const run = new AnswerTurns().open();
      const deadline = new CallDeadline(TIMEOUT_MS);

      const error = await channelWith(client, { budget, run })
        .send("files.list", {}, deadline)
        .catch((thrown: unknown) => thrown);
      const heldInRun = budget.heldCharacters;
      run.close();
      deadline.dispose();
      await new Promise((resolve) => setImmediate(resolve));

      expect(error).toMatchObject({ code: "invalid_runtime_response" });
      expect(error).not.toBeInstanceOf(AnswerMemoryFullError);
      expect({ heldInRun, after: budget.heldCharacters }).toEqual({
        heldInRun: JSON.stringify(handle).length,
        after: 0,
      });
    },
  );

  it("reserves what the handle names when its reply id is over the copy's limit, and keeps Orca's refusal", async () => {
    const budget = new AnswerBudget();
    const whole = answerOfLength(3_000);
    const honest = new StagedReplyServer(whole, PARTS).stagedAnswer() as Extract<
      RuntimeRpcResponse<unknown>,
      { ok: false }
    >;
    const data = honest.error.data as Record<string, unknown>;
    const replyId = "r".repeat(MAX_STAGED_REPLY_ID_LENGTH + 1);
    const client = new FakeOrcaClient();
    client.responder = () => ({
      ...honest,
      error: { ...honest.error, data: { ...data, replyId } },
    });
    const run = new AnswerTurns().open();
    const deadline = new CallDeadline(TIMEOUT_MS);

    const error = await channelWith(client, { budget, run })
      .send("files.list", {}, deadline)
      .catch((thrown: unknown) => thrown);
    const heldInRun = budget.heldCharacters;
    run.close();
    deadline.dispose();
    await new Promise((resolve) => setImmediate(resolve));

    expect(error).toMatchObject({ code: "invalid_runtime_response" });
    expect({ heldInRun, after: budget.heldCharacters }).toEqual({
      heldInRun: JSON.stringify(whole).length + STAGED_PART_ENVELOPE_ALLOWANCE,
      after: 0,
    });
    expect(client.requests).toHaveLength(1);
  });

  it("refuses a staged answer its target's half cannot hold before it reads any part", async () => {
    const client = stagingClient(answerOfLength(NEVER_REFUSED_CHARACTERS));

    const outcome = await failureAfterCancel(client, { budget: new AnswerBudget(SMALL_BUDGET) });

    expect(outcome).toMatchObject({ endedByDeadline: false });
    expect(outcome.error).toBeInstanceOf(AnswerMemoryFullError);
    expect(client.requests.map((request) => request.method)).toEqual(["files.list"]);
  });

  it("reads the largest staged answer on an idle server at the smallest budget", async () => {
    const budget = new AnswerBudget(MIN_BUDGET_CHARACTERS);
    const overhead = JSON.stringify(answerOfLength(0)).length;
    const whole = answerOfLength(MAX_STAGED_REPLY_LENGTH - overhead);
    const stagedReplies = new StagedReplyLimits();

    const { reply, heldInRun } = await sendHeld(
      stagingClient(whole, MAX_STAGED_REPLY_LENGTH / MEBI),
      {
        budget,
        stagedReplies,
      },
    );

    expect(reply).toEqual(whole);
    expect(heldInRun).toBe(MAX_STAGED_REPLY_LENGTH + STAGED_PART_ENVELOPE_ALLOWANCE);
  });
});
