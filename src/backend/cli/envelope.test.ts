import { describe, expect, it } from "vitest";
import { loadCliFixture } from "../../test-support/cli-fakes.js";
import { parseCliEnvelope } from "./envelope.js";

describe("parseCliEnvelope", () => {
  it("reads a standard success envelope with the runtime id", () => {
    const fixture = loadCliFixture("status-paired");

    const envelope = parseCliEnvelope(fixture);

    expect(envelope).toMatchObject({
      kind: "success",
      runtimeId: "00000000-0000-4000-8000-000000000002",
      result: { runtime: { reachable: true, appVersion: "1.4.302" } },
    });
  });

  it("omits placeholder runtime ids", () => {
    const local = parseCliEnvelope(loadCliFixture("environment-list"));
    const offline = parseCliEnvelope(loadCliFixture("status-local-offline"));

    expect(local).not.toHaveProperty("runtimeId");
    expect(offline).not.toHaveProperty("runtimeId");
  });

  it("reads a standard failure envelope", () => {
    const fixture = loadCliFixture("unknown-flag");

    const envelope = parseCliEnvelope(fixture);

    expect(envelope).toMatchObject({
      kind: "failure",
      code: "invalid_argument",
      message: "Unknown flag --bogus for command: worktree list",
      data: { suggestions: [] },
    });
  });

  it("reads a failure without data", () => {
    const envelope = parseCliEnvelope(loadCliFixture("terminal-read-stale-handle"));

    expect(envelope).toEqual({
      kind: "failure",
      code: "terminal_handle_stale",
      message: "terminal_handle_stale",
    });
  });

  it("reads the reduced orchestration failure with an error object", () => {
    const envelope = parseCliEnvelope(loadCliFixture("orchestration-send-reduced-failure"));

    expect(envelope).toMatchObject({ kind: "failure", code: "no_active_sender_terminal" });
  });

  it("reads the reduced orchestration success", () => {
    const envelope = parseCliEnvelope(loadCliFixture("orchestration-inbox-reduced"));

    expect(envelope).toMatchObject({ kind: "success", result: { messages: [{ type: "status" }] } });
  });

  it("takes the code of a reduced failure without an error object from stderr", () => {
    const output = {
      stdout: '{"ok":false,"result":{"status":"failed"}}',
      stderr: "error: worker_failed: The worker stopped.\n",
    };

    const envelope = parseCliEnvelope(output);

    expect(envelope).toEqual({
      kind: "failure",
      code: "worker_failed",
      data: { status: "failed" },
    });
  });

  it("reads a bare failure with neither error nor stderr code", () => {
    const envelope = parseCliEnvelope({ stdout: '{"ok":false}', stderr: "" });

    expect(envelope).toEqual({ kind: "failure" });
  });

  it("treats a success without result as null", () => {
    const envelope = parseCliEnvelope({ stdout: '{"ok":true,"_meta":"x"}', stderr: "" });

    expect(envelope).toEqual({ kind: "success", result: null });
  });

  it("decides by ok, not by exit code", () => {
    const output = { stdout: '{"ok":true,"result":{"send":{"accepted":false}}}', stderr: "" };

    const envelope = parseCliEnvelope(output);

    expect(envelope.kind).toBe("success");
  });

  it.each([
    ["no output", ""],
    ["text", "orca mcp connect: couldn't start --json"],
    ["an array", "[1,2]"],
    ["null", "null"],
    ["an object without ok", '{"result":{}}'],
    ["a non-boolean ok", '{"ok":"true"}'],
  ])("reports %s as malformed", (_label, stdout) => {
    expect(parseCliEnvelope({ stdout, stderr: "" })).toEqual({ kind: "malformed" });
  });

  it("reports a pre-parser command's output as malformed", () => {
    const output = { stdout: "", stderr: "orca mcp connect: couldn't start --json\n" };

    expect(parseCliEnvelope(output)).toEqual({ kind: "malformed" });
  });
});
