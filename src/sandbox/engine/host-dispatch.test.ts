import { describe, expect, it } from "vitest";
import { FakeSandboxHost, succeed } from "../../test-support/sandbox/fake-host.js";
import type { HostAnswer, HostCallContext } from "../host.js";
import type { JsonValue } from "../json-data.js";
import { SANDBOX_LIMITS } from "../limits.js";
import type { GuestCallMessage } from "../protocol.js";
import { callHost, deliverAnswer, readGuestCall, toHostCallRequest } from "./host-dispatch.js";

const CONTEXT: HostCallContext = { signal: new AbortController().signal, remainingMs: 1_000 };

function call(args: string | undefined, problem?: "not_data" | "too_large"): GuestCallMessage {
  return {
    kind: "call",
    sequence: 1,
    function: "run",
    ...(args === undefined ? {} : { arguments: args }),
    ...(problem === undefined ? {} : { problem }),
  };
}

describe("toHostCallRequest", () => {
  it.each<[Parameters<typeof toHostCallRequest>[0], JsonValue[], unknown]>([
    ["targets", [], { function: "targets" }],
    ["targets", [null], { function: "targets" }],
    ["search", ["agents"], { function: "search", request: { query: "agents" } }],
    [
      "search",
      ["agents", { limit: 2 }],
      { function: "search", request: { query: "agents", options: { limit: 2 } } },
    ],
    ["search", ["agents", null], { function: "search", request: { query: "agents" } }],
    ["describe", ["cli:x"], { function: "describe", request: { operation: "cli:x" } }],
    [
      "run",
      ["local", "cli:x"],
      { function: "run", request: { target: "local", operation: "cli:x" } },
    ],
    [
      "run",
      ["local", "cli:x", [1]],
      { function: "run", request: { target: "local", operation: "cli:x", args: [1] } },
    ],
  ])("reads %s with %j", (hostFunction, args, request) => {
    expect(toHostCallRequest(hostFunction, args)).toEqual(request);
  });

  it.each<[string, Parameters<typeof toHostCallRequest>[0], JsonValue[]]>([
    ["targets with an argument", "targets", [1]],
    ["search without a query", "search", []],
    ["search with a query that is not text", "search", [1]],
    ["search with options that are a list", "search", ["x", [1]]],
    ["search with options that are text", "search", ["x", "y"]],
    ["search with three arguments", "search", ["x", {}, 1]],
    ["describe with two arguments", "describe", ["x", "y"]],
    ["describe with a number", "describe", [1]],
    ["run with one argument", "run", ["local"]],
    ["run with a target that is not text", "run", [1, "cli:x"]],
    ["run with an operation that is not text", "run", ["local", 1]],
    ["run with four arguments", "run", ["local", "cli:x", {}, 1]],
  ])("refuses %s", (_case, hostFunction, args) => {
    expect(toHostCallRequest(hostFunction, args)).toBeUndefined();
  });
});

describe("readGuestCall", () => {
  it("reads arguments the worker could not copy as refused, without arguments", () => {
    expect(readGuestCall(call(undefined, "too_large"), SANDBOX_LIMITS)).toEqual({
      entry: { sequence: 1, function: "run" },
      refusal: { code: "arguments_too_large", message: expect.any(String) },
    });
    expect(readGuestCall(call(undefined, "not_data"), SANDBOX_LIMITS)).toMatchObject({
      refusal: { code: "invalid_arguments" },
    });
  });

  it("reads a call with neither arguments nor a problem as arguments that are not data", () => {
    expect(readGuestCall(call(undefined), SANDBOX_LIMITS)).toMatchObject({
      refusal: { code: "invalid_arguments" },
    });
  });

  it("counts the size of the arguments in UTF-8 bytes", () => {
    const limits = { ...SANDBOX_LIMITS, argumentBytes: 10 };

    expect(readGuestCall(call('["éééé"]'), limits)).toMatchObject({
      refusal: { code: "arguments_too_large" },
    });
  });

  it("refuses arguments that are not a JSON list, or nest too deep", () => {
    const limits = { ...SANDBOX_LIMITS, valueDepth: 2 };

    expect(readGuestCall(call("{"), limits)).toMatchObject({
      refusal: { code: "invalid_arguments" },
    });
    expect(readGuestCall(call('{"a":1}'), limits)).toMatchObject({
      refusal: { code: "invalid_arguments" },
    });
    expect(readGuestCall(call('["a","b",[[[1]]]]'), limits)).toMatchObject({
      entry: { sequence: 1, function: "run" },
      refusal: { code: "invalid_arguments", message: expect.stringMatching(/deeper/) },
    });
  });

  it("keeps the arguments of a call of the wrong shape in the record", () => {
    expect(readGuestCall(call("[1]"), SANDBOX_LIMITS)).toEqual({
      entry: { sequence: 1, function: "run", arguments: [1] },
      refusal: { code: "invalid_arguments", message: expect.any(String) },
    });
  });

  it("reads a call of the right shape", () => {
    expect(readGuestCall(call('["local","cli:x",{"n":[1,2]}]'), SANDBOX_LIMITS)).toEqual({
      entry: { sequence: 1, function: "run", arguments: ["local", "cli:x", { n: [1, 2] }] },
      request: {
        function: "run",
        request: { target: "local", operation: "cli:x", args: { n: [1, 2] } },
      },
    });
  });
});

describe("callHost", () => {
  it("asks the host method the call names", async () => {
    const host = new FakeSandboxHost();

    await callHost(host, { function: "targets" }, CONTEXT);
    await callHost(host, { function: "search", request: { query: "q" } }, CONTEXT);
    await callHost(host, { function: "describe", request: { operation: "o" } }, CONTEXT);
    await callHost(host, { function: "run", request: { target: "t", operation: "o" } }, CONTEXT);

    expect(host.calls.map((made) => [made.function, made.request, made.context])).toEqual([
      ["targets", undefined, CONTEXT],
      ["search", { query: "q" }, CONTEXT],
      ["describe", { operation: "o" }, CONTEXT],
      ["run", { target: "t", operation: "o" }, CONTEXT],
    ]);
  });

  it("passes a success through", async () => {
    const host = new FakeSandboxHost(() => ({ ...succeed([1]), note: { class: "read" } }));

    expect(await callHost(host, { function: "targets" }, CONTEXT)).toEqual({
      status: "succeeded",
      value: [1],
      note: { class: "read" },
    });
  });

  it("redacts and bounds a refusal's words", async () => {
    const message = `Denied for Bearer abc.def.ghi ${"x".repeat(2_000)}`;
    const host = new FakeSandboxHost(() => ({ status: "refused", code: "policy_denied", message }));

    const answer = await callHost(host, { function: "targets" }, CONTEXT);

    expect(answer).toMatchObject({ status: "refused", code: "policy_denied" });
    expect(answer.status !== "succeeded" && answer.message).not.toContain("abc.def.ghi");
    expect(answer.status !== "succeeded" && answer.message.length).toBeLessThanOrEqual(512);
  });

  it.each<[string, () => Promise<HostAnswer> | HostAnswer]>([
    [
      "throws, with a path in its message",
      () => {
        throw new Error("ENOENT: /path/to/data/secret.json");
      },
    ],
    ["rejects", () => Promise.reject(new Error("at /path/to/data"))],
    [
      "answers something that is not an answer",
      () => ({ status: "done" }) as unknown as HostAnswer,
    ],
    [
      "answers with a code that is not a code",
      () => ({ status: "failed", code: "Bad Code", message: "m" }),
    ],
    [
      "adds a note with too many facts",
      () => ({
        ...succeed(1),
        note: Object.fromEntries(Array.from({ length: 17 }, (_v, index) => [`k${index}`, 1])),
      }),
    ],
    [
      "adds a note that is not flat",
      () => ({ ...succeed(1), note: { nested: {} } }) as unknown as HostAnswer,
    ],
  ])("gives fixed words when the host %s", async (_case, respond) => {
    const host = new FakeSandboxHost(respond);

    expect(await callHost(host, { function: "targets" }, CONTEXT)).toEqual({
      status: "failed",
      code: "internal",
      message: "The server could not complete this call.",
    });
  });
});

describe("deliverAnswer", () => {
  it("writes a value as JSON for the script", () => {
    expect(
      deliverAnswer({ ...succeed({ a: 1 }), note: { class: "read" } }, SANDBOX_LIMITS),
    ).toEqual({
      end: { status: "succeeded", note: { class: "read" } },
      reply: { ok: true, value: '{"a":1}' },
    });
  });

  it("hands a refusal or failure to the script as an error", () => {
    expect(
      deliverAnswer({ status: "refused", code: "policy_denied", message: "No." }, SANDBOX_LIMITS),
    ).toEqual({
      end: { status: "refused", error: { code: "policy_denied", message: "No." } },
      reply: { ok: false, code: "policy_denied", message: "No." },
    });
  });

  it("records a value too large or too deep as finished, and hands the script an error", () => {
    const tooLarge = deliverAnswer(succeed("x".repeat(100)), {
      ...SANDBOX_LIMITS,
      hostValueBytes: 10,
    });
    const tooDeep = deliverAnswer(succeed([[[1]]]), { ...SANDBOX_LIMITS, valueDepth: 2 });

    expect(tooLarge).toMatchObject({
      end: { status: "succeeded", error: { code: "value_too_large" } },
      reply: { ok: false, code: "value_too_large" },
    });
    expect(tooDeep).toMatchObject({
      end: { status: "succeeded", error: { code: "value_too_deep" } },
      reply: { ok: false, code: "value_too_deep" },
    });
  });

  it("records a value that is not data as a server failure", () => {
    expect(deliverAnswer(succeed(BigInt(1)), SANDBOX_LIMITS)).toMatchObject({
      end: { status: "succeeded", error: { code: "internal" } },
      reply: { ok: false, code: "internal" },
    });
  });
});
