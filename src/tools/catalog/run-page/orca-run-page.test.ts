import { describe, expect, it } from "vitest";
import { OrcaBackendError } from "../../../backend/errors.js";
import { parseOperationAddress } from "../../../catalog/operation.js";
import { parseTargetName } from "../../../fleet/target.js";
import type { PagedCall, PageReadResult } from "../../../policy/gate.js";
import { FakePolicyGate, FakeTargetRegistry } from "../../../test-support/gate/gate-fakes.js";
import { callToolOnce, errorOf } from "../../../test-support/gate/tool-client.js";
import { ORCA_RUN_PAGE_TOOL } from "./orca-run-page.js";

/** `orca_run_page` over a fake gate: what it asks the gate, and how it shows each answer. */

const CURSOR = "ab".repeat(16);
const PAGE_ARGS = { target: "harness", operation: "cli:worktree list", cursor: CURSOR };
const CALL: PagedCall = {
  target: parseTargetName("harness"),
  operation: parseOperationAddress("cli:worktree list"),
  operationClass: "read",
  confirmedByHuman: false,
  backend: "cli",
};

/** Calls the tool once over a gate that answers every read with `result`. */
async function readPage(result: PageReadResult, args: Record<string, unknown> = PAGE_ARGS) {
  const gate = new FakePolicyGate(() => {
    throw new Error("a page read runs no call");
  });
  gate.answerPage = () => result;
  const setup = { tools: [ORCA_RUN_PAGE_TOOL], gate, targets: new FakeTargetRegistry([]) };
  return { result: await callToolOnce(setup, "orca_run_page", args), gate };
}

describe("orca_run_page", () => {
  it("asks the gate for the cursor's page, as the caller, for the target and operation", async () => {
    const { gate } = await readPage({ status: "unknown" });

    expect(gate.calls).toEqual([]);
    expect(gate.pageReads).toEqual([
      expect.objectContaining({
        tool: "orca_run_page",
        target: "harness",
        operation: CALL.operation,
        cursor: CURSOR,
        auth: expect.objectContaining({ scheme: "stdio" }),
      }),
    ]);
  });

  it("shows a page that more follows, marked, with its cursor", async () => {
    const page = { ...CALL, text: '{"rows":[', hasMore: true, nextCursor: "cd".repeat(16) };

    const { result } = await readPage({ status: "read", page });

    expect(result.structuredContent).toEqual({
      target: "harness",
      operation: "cli:worktree list",
      operationClass: "read",
      confirmedByHuman: false,
      backend: "cli",
      untrusted: '{"rows":[…[truncated]',
      truncated: true,
      nextCursor: "cd".repeat(16),
    });
  });

  it("shows the last page unmarked, with no cursor", async () => {
    const { result } = await readPage({
      status: "read",
      page: { ...CALL, text: "]}", hasMore: false },
    });

    expect(result.structuredContent).toMatchObject({ untrusted: "]}" });
    expect(result.structuredContent).not.toHaveProperty("truncated");
  });

  it("shows an unclassified call's class as null", async () => {
    const page = { ...CALL, operationClass: undefined, text: "[]", hasMore: false };

    const { result } = await readPage({ status: "read", page });

    expect(result.structuredContent).toMatchObject({ operationClass: null });
  });

  it("gives every unknown cursor the same error, with no cursor in it", async () => {
    const { result } = await readPage({ status: "unknown" });

    expect(errorOf(result)).toEqual({
      code: "invalid_arguments",
      message: "The cursor is unknown or has expired.",
      retryable: false,
    });
    expect(JSON.stringify(result)).not.toContain(CURSOR);
  });

  it("gives a refused read the gate's usual error", async () => {
    const decision = { allowed: false, reason: "tier", message: "Not at this tier." } as const;

    const { result } = await readPage({ status: "denied", call: CALL, decision });

    expect(errorOf(result)).toMatchObject({
      code: "policy_denied",
      reason: "tier",
      target: "harness",
      operation: "cli:worktree list",
    });
  });

  it("gives a failed read the backend's usual error", async () => {
    const error = new OrcaBackendError({ code: "cancelled", target: CALL.target, retryable: true });

    const { result } = await readPage({ status: "failed", call: CALL, error });

    expect(errorOf(result)).toMatchObject({ code: "cancelled", retryable: true });
  });

  it.each([
    ["a cursor this server could not have given", { ...PAGE_ARGS, cursor: "not-a-cursor" }],
    ["arguments for a command", { ...PAGE_ARGS, flags: { json: true } }],
  ])("refuses %s before asking the gate", async (_label, args) => {
    const { result, gate } = await readPage({ status: "unknown" }, args);

    expect(result.isError).toBe(true);
    expect(gate.pageReads).toEqual([]);
  });
});
