import { describe, expect, it } from "vitest";
import { parseTargetName } from "../../fleet/target.js";
import type { GatedOutcome } from "../../policy/access/gated-call.js";
import {
  FakePolicyGate,
  pairedTarget,
  stdioAuth,
  succeeded,
} from "../../test-support/gate/gate-fakes.js";
import { shapingEachTarget, withShapedAnswer } from "./target-shaping.js";

const ALPHA = parseTargetName("alpha");

/** Shapes an answer into its length, with the target that gave it. */
const describeAnswer = (answer: string, target: string) => `${target}:${answer.length}`;

describe("withShapedAnswer", () => {
  it("shapes a succeeded outcome's answer, given the target that gave it", () => {
    const outcome: GatedOutcome<string> = { status: "succeeded", target: ALPHA, answer: "four" };

    const shaped = withShapedAnswer(outcome, describeAnswer);

    expect(shaped).toEqual({ status: "succeeded", target: ALPHA, answer: "alpha:4" });
  });

  it("passes a refused or failed outcome on as it is, shaping nothing", () => {
    const shapedTargets: string[] = [];
    const failedOutcome: GatedOutcome<string> = {
      status: "failed",
      target: ALPHA,
      failure: { code: "target_unreachable", message: "Unreachable.", retryable: true },
    };

    const shaped = withShapedAnswer(failedOutcome, (answer, target) => {
      shapedTargets.push(target);
      return answer;
    });

    expect(shaped).toBe(failedOutcome);
    expect(shapedTargets).toEqual([]);
  });
});

describe("shapingEachTarget", () => {
  it("shapes the task's answer before the task's own promise settles", async () => {
    const task = shapingEachTarget(
      async (_caller, target) => ({ status: "succeeded", target: target.name, answer: "ab" }),
      describeAnswer,
    );
    const gate = new FakePolicyGate((call) => succeeded(call, {}));
    const caller = { gate, auth: stdioAuth(), mode: "stdio", tool: "test_tool" } as const;

    const outcome = await task(caller, pairedTarget("alpha"));

    expect(outcome).toEqual({ status: "succeeded", target: ALPHA, answer: "alpha:2" });
  });
});
