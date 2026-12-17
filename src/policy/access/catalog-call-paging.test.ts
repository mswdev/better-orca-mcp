import { describe, expect, it } from "vitest";
import { parseOperationAddress } from "../../catalog/operation.js";
import { createLocalTarget } from "../../fleet/target.js";
import { FakePolicyGate, succeeded } from "../../test-support/gate/gate-fakes.js";
import type { RemainderKeeper } from "../gate.js";
import {
  type AnswerPaging,
  type CatalogCallRequest,
  callCatalogOperation,
} from "./catalog-call.js";
import type { GatedCaller } from "./gated-call.js";

/**
 * How the shared run call cuts a long answer into a first page and hands the rest to the gate's
 * keeper, over a fake gate.
 */

const DATA = { rows: ["one", "two", "three"] };
const TEXT = JSON.stringify(DATA);

/** A gate whose every call answers DATA, with a keeper when one is given. */
function gateWith(keepRemainder?: RemainderKeeper): FakePolicyGate {
  return new FakePolicyGate((call) => ({
    ...succeeded(call, DATA),
    ...(keepRemainder === undefined ? {} : { keepRemainder }),
  }));
}

/** A caller of the fake gate. */
function callerOf(gate: FakePolicyGate): GatedCaller {
  return {
    gate,
    auth: { scheme: "stdio", clientId: "stdio", tier: "full" },
    mode: "stdio",
    tool: "orca_run_read",
  };
}

/** A paging that fits `fitted` characters of the answer's text, or shows it whole. */
function pagingOf(fitted: number | undefined): AnswerPaging {
  return {
    cutFirstPage: (answer) =>
      fitted === undefined ? undefined : { text: JSON.stringify(answer.data), fitted },
  };
}

/** A read of worktrees, paged by `fitted`. */
function requestOf(fitted: number | undefined): CatalogCallRequest {
  return {
    target: createLocalTarget(),
    operation: parseOperationAddress("cli:worktree list"),
    paging: pagingOf(fitted),
  };
}

describe("callCatalogOperation, paging an answer", () => {
  it("returns an answer that fits whole, as it is", async () => {
    const outcome = await callCatalogOperation(callerOf(gateWith()), requestOf(undefined));

    expect(outcome).toMatchObject({ status: "succeeded", data: DATA });
    expect(outcome).not.toHaveProperty("truncated");
  });

  it("returns the first page, marked, and the cursor the keeper gave for the rest", async () => {
    const kept: string[] = [];
    const gate = gateWith((rest) => {
      kept.push(rest);
      return "cursor-1";
    });

    const outcome = await callCatalogOperation(callerOf(gate), requestOf(10));

    expect(outcome).toMatchObject({
      status: "succeeded",
      data: TEXT.slice(0, 10),
      truncated: true,
      nextCursor: "cursor-1",
    });
    expect(kept).toEqual([TEXT.slice(10)]);
  });

  it.each<[string, RemainderKeeper | undefined]>([
    ["the keeper kept nothing", () => undefined],
    ["the gate gave no keeper", undefined],
  ])("marks the first page with no cursor when %s", async (_label, keeper) => {
    const outcome = await callCatalogOperation(callerOf(gateWith(keeper)), requestOf(10));

    expect(outcome).toMatchObject({ status: "succeeded", truncated: true });
    expect(outcome).not.toHaveProperty("nextCursor");
  });

  it("returns the text whole, unmarked, when the page holds all of it", async () => {
    const keeper = () => "never";

    const outcome = await callCatalogOperation(callerOf(gateWith(keeper)), requestOf(TEXT.length));

    expect(outcome).toEqual(expect.objectContaining({ status: "succeeded", data: TEXT }));
    expect(outcome).not.toHaveProperty("truncated");
  });

  it("fails as cancelled when the call's run was dropped before the rest was kept", async () => {
    const keeper = () => {
      throw new Error("dropped");
    };

    const outcome = await callCatalogOperation(callerOf(gateWith(keeper)), requestOf(10));

    expect(outcome).toMatchObject({
      status: "failed",
      operationClass: "read",
      failure: { code: "cancelled", retryable: false },
    });
    expect(outcome).not.toHaveProperty("data");
  });
});
