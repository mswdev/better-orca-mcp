import { describe, expect, it } from "vitest";
import { parseTargetName } from "../../fleet/target.js";
import {
  compatibleStatus,
  failedReply,
  okReply,
  tooOldStatus,
} from "../../test-support/native/fake-replies.js";
import { AnswerTurns } from "../_shared/answer-turns.js";
import { DEFAULT_ORCA_BACKEND_ERROR_MESSAGES } from "../errors.js";
import { CallDeadline } from "./call-deadline.js";
import type { RuntimeRpcResponse } from "./orca-client.js";
import type { RuntimeChannel } from "./runtime-channel.js";
import {
  COMPAT_VERDICT_TTL_MS,
  RuntimeCompatCheck,
  STATUS_METHOD,
} from "./runtime-compat-check.js";

const TARGET = parseTargetName("harness");
const CONTEXT = { target: TARGET, operation: { surface: "rpc" as const, name: "worktree.list" } };
const DEADLINE = new CallDeadline(1_000);
DEADLINE.dispose();

/** A channel that answers `status.get` from a list, recording each call. */
class StatusChannel implements RuntimeChannel {
  readonly methods: string[] = [];
  /** A run of a queue of its own, granted through `setImmediate`. */
  readonly run = new AnswerTurns().open();

  constructor(private readonly replies: RuntimeRpcResponse<unknown>[]) {}

  async send(method: string): Promise<RuntimeRpcResponse<unknown>> {
    this.methods.push(method);
    const reply = this.replies.shift();
    if (reply === undefined) {
      throw new Error("no more replies");
    }
    return reply;
  }
}

/** A check with a clock the test moves. */
function checkWithClock(): { check: RuntimeCompatCheck; clock: { now: number } } {
  const clock = { now: 0 };
  return { check: new RuntimeCompatCheck(() => clock.now), clock };
}

describe("RuntimeCompatCheck", () => {
  it("checks status.get once and returns the runtime id, then trusts the verdict", async () => {
    const { check } = checkWithClock();
    const channel = new StatusChannel([okReply(compatibleStatus(), "runtime-a")]);

    const first = await check.ensureCompatible(channel, DEADLINE, CONTEXT);
    const second = await check.ensureCompatible(channel, DEADLINE, CONTEXT);

    expect([first, second]).toEqual(["runtime-a", "runtime-a"]);
    expect(channel.methods).toEqual([STATUS_METHOD]);
  });

  it("checks again once the verdict expires", async () => {
    const { check, clock } = checkWithClock();
    const channel = new StatusChannel([okReply(compatibleStatus()), okReply(compatibleStatus())]);

    await check.ensureCompatible(channel, DEADLINE, CONTEXT);
    clock.now = COMPAT_VERDICT_TTL_MS;
    await check.ensureCompatible(channel, DEADLINE, CONTEXT);

    expect(channel.methods).toHaveLength(2);
  });

  it("checks again after another runtime answers, or after forget", async () => {
    const { check } = checkWithClock();
    const replies = [
      okReply(compatibleStatus(), "runtime-a"),
      okReply(compatibleStatus(), "runtime-b"),
    ];
    const channel = new StatusChannel([...replies, okReply(compatibleStatus(), "runtime-b")]);

    await check.ensureCompatible(channel, DEADLINE, CONTEXT);
    check.noteRuntimeId(TARGET, "runtime-a");
    check.noteRuntimeId(TARGET, "runtime-b");
    await check.ensureCompatible(channel, DEADLINE, CONTEXT);
    check.forget(TARGET);
    await check.ensureCompatible(channel, DEADLINE, CONTEXT);

    expect(channel.methods).toHaveLength(3);
  });

  it("blocks an incompatible server with Orca's explanation and sends nothing more", async () => {
    const { check } = checkWithClock();
    const channel = new StatusChannel([okReply(tooOldStatus())]);

    const checking = check.ensureCompatible(channel, DEADLINE, CONTEXT);

    await expect(checking).rejects.toMatchObject({
      code: "incompatible_protocol",
      target: "harness",
      message: DEFAULT_ORCA_BACKEND_ERROR_MESSAGES.incompatible_protocol,
      orcaMessage: expect.stringMatching(/too old/),
    });
    expect(channel.methods).toEqual([STATUS_METHOD]);
  });

  it("blocks a status that publishes no protocol versions", async () => {
    const { check } = checkWithClock();
    const channel = new StatusChannel([okReply("not an object")]);

    const checking = check.ensureCompatible(channel, DEADLINE, CONTEXT);

    await expect(checking).rejects.toMatchObject({ code: "incompatible_protocol" });
  });

  it("maps a failed status.get", async () => {
    const { check } = checkWithClock();
    const channel = new StatusChannel([failedReply("unauthorized")]);

    await expect(check.ensureCompatible(channel, DEADLINE, CONTEXT)).rejects.toMatchObject({
      code: "target_unauthenticated",
    });
  });
});
