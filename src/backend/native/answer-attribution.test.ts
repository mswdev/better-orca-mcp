/**
 * Which call a native frame is charged to at the moment Orca's client parses it, and what the
 * counted parse does with a frame it cannot charge.
 *
 * They run on the real vendored client, this server's socket and counted parse, and `ws`, against
 * a stand-in runtime over `ws:` and `wss:`, and read two ways of charging
 * (`test-support/native/answer-accounts.ts`):
 * - **inherited:** the call's async context, as Node carries it to the parse;
 * - **explicit:** the account the product's socket took when the call built it, set around each of
 *   its messages: the one the counted parse charges.
 *
 * A frame is matched to its call by the request id the stand-in received. The call's answer
 * carries the same id.
 */
import { readFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  connectionContext,
  labelledAccount,
  type ParseRecord,
  recordParses,
  runAs,
} from "../../test-support/native/answer-accounts.js";
import {
  type HeldRequest,
  PairedRuntimeStandIn,
  STAND_IN_RUNTIME_ID,
  type StandInCertificate,
} from "../../test-support/native/paired-runtime-stand-in.js";
import {
  createTestCertificate,
  trustTestCertificate,
} from "../../test-support/native/test-certificate.js";
import { AnswerBudget, NEVER_REFUSED_CHARACTERS } from "../_shared/answer-budget.js";
import { VENDORED_ORCA_CLIENT } from "./orca-client.js";
import type { RuntimeRpcResponse } from "./vendored/orca-client.js";

vi.mock(import("./socket/deferred-web-socket.js"), async (importOriginal) => {
  const { accountedSocketModule } = await import("../../test-support/native/answer-accounts.js");
  return accountedSocketModule(await importOriginal());
});

/** Under the test's own 5 s timeout, so a call that hangs fails with the client's error instead. */
const CALL_TIMEOUT_MS = 3_000;
/** Keepalives each held call gets before its answer, sent turn about across the calls. */
const KEEPALIVES_PER_CALL = 8;
/** A held call's frames: its keepalives and its answer. */
const FRAMES_PER_CALL = KEEPALIVES_PER_CALL + 1;
/** The methods the calls ask for: the stand-in holds both, and the test tells them apart by it. */
const FIRST_METHOD = "worktree.list";
const SECOND_METHOD = "terminal.list";
/** The plain HTTP status of an upgrade the stand-in refuses. */
const NOT_FOUND = 404;
/** The accounts. */
const FIRST = "first-call";
const SECOND = "second-call";
const ELSEWHERE = "another-call";
/** A budget whose half for one target is the never-refused size: a larger answer is refused. */
const SMALL_BUDGET = 2 * NEVER_REFUSED_CHARACTERS;
/**
 * The file Orca's client reads the hosts latched to E2EE v2 from, in its user data directory
 * (`REMOTE_RUNTIME_E2EE_V2_HOSTS_FILENAME` in Orca's
 * `src/shared/remote-runtime/e2ee/node/remote-runtime-e2ee-v2-host-latch.ts`).
 */
const LATCHED_HOSTS_FILE = "remote-runtime-e2ee-v2-hosts.json";

let standIn: PairedRuntimeStandIn;
let recording: ReturnType<typeof recordParses> | undefined;

/** One call on its own socket, in whatever account is current. */
function send(method: string): Promise<RuntimeRpcResponse<unknown>> {
  return VENDORED_ORCA_CLIENT.sendRemoteRuntimeRequestOnSocket(
    standIn.connection(),
    method,
    {},
    CALL_TIMEOUT_MS,
    undefined,
    undefined,
    undefined,
    [],
  );
}

/** One call on its own socket, inside a fresh account labelled with its name. */
function call(method: string, account: string): Promise<RuntimeRpcResponse<unknown>> {
  return runAs(account, labelledAccount(account), () => send(method));
}

/** The stand-in's held requests for these methods, in the order of the methods given. */
async function heldRequests(methods: readonly string[]): Promise<HeldRequest[]> {
  const held: HeldRequest[] = [];
  while (held.length < methods.length) {
    held.push(await standIn.nextRequest());
  }
  return methods.map((method) => {
    const request = held.find((candidate) => candidate.method === method);
    if (request === undefined) {
      throw new Error(`The stand-in holds no ${method} request.`);
    }
    return request;
  });
}

/** Sends each keepalive round to every request in turn, then the answers in the opposite order. */
function answerTurnAbout(requests: readonly HeldRequest[]): void {
  for (let round = 0; round < KEEPALIVES_PER_CALL; round += 1) {
    for (const request of requests) request.keepalive();
  }
  for (const request of [...requests].reverse()) request.answer({ answered: request.id });
}

/** A frame's fields this file reads. */
interface Frame {
  readonly id?: unknown;
  readonly ok?: unknown;
  readonly _keepalive?: unknown;
  readonly pad?: unknown;
  readonly _meta?: { readonly runtimeId?: unknown };
}

/** The value as a frame, or undefined when it is not an object. */
function asFrame(value: unknown): Frame | undefined {
  return typeof value === "object" && value !== null ? (value as Frame) : undefined;
}

/** Whether a parsed value is one of a request's frames: a keepalive tagged with its id, or its answer. */
function isFrameOf(value: unknown, id: string): boolean {
  const frame = asFrame(value);
  return (frame?.id === id && "ok" in frame) || (frame?._keepalive === true && frame.pad === id);
}

/** Whether a parsed value is a frame the stand-in runtime sent after authentication. */
function isRuntimeFrame(value: unknown): boolean {
  const frame = asFrame(value);
  return frame?._keepalive === true || frame?._meta?.runtimeId === STAND_IN_RUNTIME_ID;
}

/** The parses this test recorded. */
function parses(): readonly ParseRecord[] {
  return recording?.parses ?? [];
}

/** How many frames were parsed, and the accounts each reading saw at those parses. */
function chargedTo(isMine: (value: unknown) => boolean): {
  frames: number;
  inherited: unknown[];
  explicit: unknown[];
} {
  const frames = parses().filter((record) => isMine(record.value));
  return {
    frames: frames.length,
    inherited: [...new Set(frames.map((record) => record.inherited))],
    explicit: [...new Set(frames.map((record) => record.explicit))],
  };
}

/** {@link chargedTo} for one held request's frames. */
/** Whether a parsed value is the stand-in's answer to `status.get`, which alone has capabilities. */
function isStatusAnswer(value: unknown): boolean {
  const frame = asFrame(value) as { readonly result?: { readonly capabilities?: unknown } };
  return Array.isArray(frame?.result?.capabilities);
}

/**
 * Runs work with Orca's client reading its latched hosts from a directory that latches the
 * stand-in's key, then points it back at no file.
 */
async function withStandInLatched(work: () => Promise<void>): Promise<void> {
  const directory = await mkdtemp(join(tmpdir(), "latched-hosts-"));
  const hosts = { hosts: [standIn.connection().hostPublicKeyB64] };
  await writeFile(join(directory, LATCHED_HOSTS_FILE), JSON.stringify(hosts));
  VENDORED_ORCA_CLIENT.configureRemoteRuntimeE2EEV2HostLatch(directory);
  try {
    await work();
  } finally {
    VENDORED_ORCA_CLIENT.configureRemoteRuntimeE2EEV2HostLatch(null);
    await rm(directory, { recursive: true, force: true });
  }
}

function chargedToRequest(request: HeldRequest): ReturnType<typeof chargedTo> {
  return chargedTo((value) => isFrameOf(value, request.id));
}

/** How many times the call changes along the parses of these requests' frames, in parse order. */
function ownerChanges(requests: readonly HeldRequest[]): number {
  const owners = parses()
    .map((record) => requests.find((request) => isFrameOf(record.value, request.id)))
    .filter((owner) => owner !== undefined);
  return owners.filter((owner, index) => index > 0 && owner !== owners[index - 1]).length;
}

describe.each(["ws", "wss"] as const)(
  "which call a native frame is charged to, over %s",
  (scheme) => {
    let certificate: StandInCertificate | undefined;
    let untrust = (): void => undefined;

    beforeAll(async () => {
      if (scheme === "wss") {
        certificate = await createTestCertificate();
        untrust = trustTestCertificate(certificate.cert);
      }
    });

    afterAll(() => untrust());

    beforeEach(async () => {
      standIn = await PairedRuntimeStandIn.start(certificate);
    });

    afterEach(async () => {
      recording?.restore();
      recording = undefined;
      connectionContext.account = undefined;
      await standIn.close();
    });

    it("charges each frame to its own call when two calls' frames arrive turn about", async () => {
      recording = recordParses();
      const answers = Promise.all([call(FIRST_METHOD, FIRST), call(SECOND_METHOD, SECOND)]);
      const [first, second] = await heldRequests([FIRST_METHOD, SECOND_METHOD]);

      answerTurnAbout([first, second]);
      const ids = (await answers).map((answer) => answer.id);

      expect(ids).toEqual([first.id, second.id]);
      expect(chargedToRequest(first)).toEqual({
        frames: FRAMES_PER_CALL,
        inherited: [FIRST],
        explicit: [FIRST],
      });
      expect(chargedToRequest(second)).toEqual({
        frames: FRAMES_PER_CALL,
        inherited: [SECOND],
        explicit: [SECOND],
      });
      expect(ownerChanges([first, second])).toBeGreaterThanOrEqual(2);
    });

    it("keeps a call's frames on it after the client redials a host that refused E2EE v2", async () => {
      recording = recordParses();
      const answer = call(FIRST_METHOD, FIRST);
      const [held] = await heldRequests([FIRST_METHOD]);

      answerTurnAbout([held]);
      await answer;

      expect({ refused: standIn.v2HellosRefused, connections: standIn.connectionsOpened }).toEqual({
        refused: 1,
        connections: 2,
      });
      expect(chargedToRequest(held)).toEqual({
        frames: FRAMES_PER_CALL,
        inherited: [FIRST],
        explicit: [FIRST],
      });
    });

    it("charges the status read of a host latched to E2EE v2 to the call that dials it", async () => {
      recording = recordParses();
      let held: HeldRequest | undefined;

      await withStandInLatched(async () => {
        const answer = call(FIRST_METHOD, FIRST);
        [held] = await heldRequests([FIRST_METHOD]);
        answerTurnAbout([held]);
        await answer;
      });

      expect({ refused: standIn.v2HellosRefused, connections: standIn.connectionsOpened }).toEqual({
        refused: 1,
        connections: 3,
      });
      expect(chargedTo(isStatusAnswer)).toEqual({
        frames: 1,
        inherited: [FIRST],
        explicit: [FIRST],
      });
      expect(held && chargedToRequest(held)).toEqual({
        frames: FRAMES_PER_CALL,
        inherited: [FIRST],
        explicit: [FIRST],
      });
    });

    it("keeps a call's frames on it when it dials after awaiting an earlier call", async () => {
      recording = recordParses();
      const answer = runAs(FIRST, labelledAccount(FIRST), async () => {
        await send("status.get");
        return await send(FIRST_METHOD);
      });
      const [held] = await heldRequests([FIRST_METHOD]);

      answerTurnAbout([held]);
      await answer;

      expect(chargedTo(isRuntimeFrame)).toEqual({
        frames: FRAMES_PER_CALL + 1,
        inherited: [FIRST],
        explicit: [FIRST],
      });
    });

    it("refuses every frame of a call made outside any account, and ends only that call", async () => {
      recording = recordParses();
      const outcomes = Promise.allSettled([call(FIRST_METHOD, FIRST), send(SECOND_METHOD)]);
      const [charged, unaccounted] = await heldRequests([FIRST_METHOD, SECOND_METHOD]);

      answerTurnAbout([charged, unaccounted]);
      const [answer, refusal] = await outcomes;

      expect(answer).toMatchObject({ status: "fulfilled", value: { id: charged.id, ok: true } });
      expect(refusal).toMatchObject({
        status: "rejected",
        reason: { code: "invalid_runtime_response" },
      });
      expect(chargedToRequest(unaccounted)).toEqual({ frames: 0, inherited: [], explicit: [] });
      expect(chargedToRequest(charged)).toEqual({
        frames: FRAMES_PER_CALL,
        inherited: [FIRST],
        explicit: [FIRST],
      });
    });

    it("ends only its own call, and marks its account, when the budget refuses its answer", async () => {
      const small = new AnswerBudget(SMALL_BUDGET);
      const refusedAccount = labelledAccount(SECOND, small);
      recording = recordParses();
      const outcomes = Promise.allSettled([
        call(FIRST_METHOD, FIRST),
        runAs(SECOND, refusedAccount, () => send(SECOND_METHOD)),
      ]);
      const [charged, refused] = await heldRequests([FIRST_METHOD, SECOND_METHOD]);

      for (let round = 0; round < KEEPALIVES_PER_CALL; round += 1) refused.keepalive();
      refused.answer({ answered: refused.id, text: "x".repeat(NEVER_REFUSED_CHARACTERS) });
      answerTurnAbout([charged]);
      const [answer, refusal] = await outcomes;

      expect(answer).toMatchObject({ status: "fulfilled", value: { id: charged.id, ok: true } });
      expect(refusal).toMatchObject({
        status: "rejected",
        reason: { code: "invalid_runtime_response" },
      });
      expect(refusedAccount.isRefused).toBe(true);
      expect(chargedToRequest(refused)).toEqual({
        frames: KEEPALIVES_PER_CALL,
        inherited: [SECOND],
        explicit: [SECOND],
      });
      expect(small.heldCharacters).toBeLessThan(NEVER_REFUSED_CHARACTERS);
    });

    it("parses no frame that arrives after its call's account closed, and takes nothing for it", async () => {
      const budget = new AnswerBudget();
      const account = labelledAccount(FIRST, budget);
      recording = recordParses();
      const outcome = runAs(FIRST, account, () => send(FIRST_METHOD)).catch(
        (error: unknown) => error,
      );
      const [held] = await heldRequests([FIRST_METHOD]);

      account.close();
      answerTurnAbout([held]);

      expect(await outcome).toMatchObject({ code: "invalid_runtime_response" });
      expect(chargedToRequest(held)).toEqual({ frames: 0, inherited: [], explicit: [] });
      expect({ held: budget.heldCharacters, refused: account.isRefused }).toEqual({
        held: 0,
        refused: false,
      });
    });

    it("moves the inherited reading with the socket's connection and keeps the explicit one with the call", async () => {
      recording = recordParses();
      connectionContext.account = ELSEWHERE;
      const answer = call(FIRST_METHOD, FIRST);
      const [held] = await heldRequests([FIRST_METHOD]);

      answerTurnAbout([held]);
      await answer;

      expect(chargedToRequest(held)).toEqual({
        frames: FRAMES_PER_CALL,
        inherited: [ELSEWHERE],
        explicit: [FIRST],
      });
    });

    it("opens a new connection for a later call after an upgrade refused with keep-alive", async () => {
      recording = recordParses();
      standIn.refuseNextUpgrade(NOT_FOUND);
      const refused = await call(FIRST_METHOD, FIRST).catch((error: unknown) => error);
      const answer = call(SECOND_METHOD, SECOND);
      const [held] = await heldRequests([SECOND_METHOD]);

      answerTurnAbout([held]);
      await answer;

      expect(refused).toMatchObject({ code: "remote_runtime_unavailable" });
      expect({
        connections: standIn.connectionsOpened,
        mostUpgrades: standIn.mostUpgradesOnOneConnection,
      }).toEqual({ connections: 3, mostUpgrades: 1 });
      expect(chargedToRequest(held)).toEqual({
        frames: FRAMES_PER_CALL,
        inherited: [SECOND],
        explicit: [SECOND],
      });
    });
  },
);

describe("the client's sockets", () => {
  /** The stand-in a test here started, closed after it. */
  let started: PairedRuntimeStandIn | undefined;

  afterEach(async () => {
    recording?.restore();
    recording = undefined;
    await started?.close();
    started = undefined;
  });

  // Orca's one-link registry (`remote-runtime-one-link.ts`) is read in the bundle and never
  // filled, so every request dials a socket of its own, at one site, inside the call; and the
  // request router reads frames from that socket's `message` listener only. The subscription
  // socket is the other pinned site (`checks/socket-sites.ts`): streams are not answers.
  it("build every request socket at one site, in the call, and never share one across calls", () => {
    const bundle = readFileSync(
      fileURLToPath(new URL("./vendored/orca-client.js", import.meta.url)),
      "utf8",
    );

    const registryUses = bundle.match(/\blinks\.\w+\(/g);
    const requestSockets = bundle.match(/\bws = new WebSocket\(/g);
    const routers = bundle.match(/new RemoteRuntimeRequestResponseRouter\(/g);
    const routedFrames = bundle.match(/\brouter\.handleFrame\(/g);

    expect(registryUses).toEqual(["links.get("]);
    expect([requestSockets, routers, routedFrames].map((sites) => sites?.length)).toEqual([
      1, 1, 1,
    ]);
  });

  it("parse each frame inside its socket's message event, under that socket's account", async () => {
    standIn = await PairedRuntimeStandIn.start();
    started = standIn;
    recording = recordParses();
    const answer = call(FIRST_METHOD, FIRST);
    const [held] = await heldRequests([FIRST_METHOD]);

    answerTurnAbout([held]);
    await answer;

    const frames = parses().filter((record) => isFrameOf(record.value, held.id));
    expect(frames.map((record) => record.isFrame)).toEqual(Array(FRAMES_PER_CALL).fill(true));
  });
});
