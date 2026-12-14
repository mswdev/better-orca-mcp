import { describe, expect, it } from "vitest";
import { parseTargetName } from "../../fleet/target.js";
import { FakeOrcaClient } from "../../test-support/native/fake-orca-client.js";
import { okReply, StagedReplyServer } from "../../test-support/native/fake-replies.js";
import { ConcurrencyLimiter } from "../_shared/concurrency-limiter.js";
import { CallDeadline } from "./call-deadline.js";
import {
  NATIVE_CLIENT_CAPABILITIES,
  STRUCTURED_SESSION_CAPABILITY,
} from "./client-capabilities.js";
import { PairedRuntimeChannel } from "./paired-channel.js";

const TARGET = parseTargetName("harness");
const TIMEOUT_MS = 5_000;
const CONNECTION = {
  endpoint: "wss://orca.example.com:6768",
  hostPublicKeyB64: "fake-host-key",
  credential: { deviceToken: "fake-token" },
};

/** A channel over a fake client, with a dial limit of one. */
function channelWith(client: FakeOrcaClient): PairedRuntimeChannel {
  return new PairedRuntimeChannel({
    client,
    limiter: new ConcurrencyLimiter(1),
    target: TARGET,
    connection: CONNECTION,
  });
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
    const channel = channelWith(client);

    await channel.send("agentSession.history", { sessionId: "s" }, deadline);
    await channel.send("status.get", undefined, deadline);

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
