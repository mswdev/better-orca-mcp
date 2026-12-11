import { describe, expect, it } from "vitest";
import { createLocalTarget, createPairedTarget } from "../../../fleet/target.js";
import { FakeCommandRunner } from "../../../test-support/cli-fakes.js";
import { MAX_TIMEOUT_MS, MIN_PAGE_BYTES } from "../../_shared/call-limits.js";
import { OutputPageStore } from "../../_shared/output-pages.js";
import { OrcaBackendError } from "../../errors.js";
import type { BackendRequest } from "../../request.js";
import { CliBackend } from "./cli-backend.js";

const PAIRED = createPairedTarget({ name: "harness", environmentName: "harness" });
const DEFAULTS = { timeoutMs: 30_000, outputLimitBytes: 64 };

/** A backend over a fake runner; `environment list` acts on this machine. */
function backendWith(runner: FakeCommandRunner, pages?: OutputPageStore): CliBackend {
  return new CliBackend({
    runner,
    actsOnThisMachine: (operation) => operation.name.startsWith("environment"),
    defaults: DEFAULTS,
    ...(pages === undefined ? {} : { pages }),
  });
}

/** A `cli:` request. */
function request(overrides: Partial<BackendRequest> = {}): BackendRequest {
  return {
    target: PAIRED,
    operation: { surface: "cli", name: "terminal read" },
    args: { kind: "cli", positionals: [], flags: { terminal: "term_1" } },
    ...overrides,
  };
}

/** The error a call throws. */
async function failureOf(backend: CliBackend, sent: BackendRequest): Promise<OrcaBackendError> {
  const error = await backend.call(sent).catch((caught: unknown) => caught);
  if (!(error instanceof OrcaBackendError)) {
    throw new Error("expected an OrcaBackendError");
  }
  return error;
}

describe("CliBackend", () => {
  it("is the cli backend and has no subscribe", () => {
    const backend = backendWith(new FakeCommandRunner());

    expect(backend.kind).toBe("cli");
    expect("subscribe" in backend).toBe(false);
  });

  it("runs the planned argv with the default limits and returns a whole small result", async () => {
    const runner = new FakeCommandRunner().answer({ result: { ok: 1 }, runtimeId: "runtime-1" });

    const result = await backendWith(runner).call(request());

    expect(runner.invocations[0]).toMatchObject({
      argv: ["terminal", "read", "--terminal=term_1", "--json", "--environment=harness"],
      queueKey: "harness",
      timeoutMs: DEFAULTS.timeoutMs,
    });
    expect(result.data).toEqual({ ok: 1 });
    expect(result.meta).toMatchObject({
      target: "harness",
      operation: { surface: "cli", name: "terminal read" },
      backend: "cli",
      runtimeId: "runtime-1",
      truncated: false,
    });
    expect(result.meta.durationMs).toBeGreaterThanOrEqual(0);
    expect(result.meta).not.toHaveProperty("nextCursor");
  });

  it("passes the request's timeout and signal", async () => {
    const runner = new FakeCommandRunner();
    const signal = new AbortController().signal;

    await backendWith(runner).call(request({ options: { timeoutMs: 1234, signal } }));

    expect(runner.invocations[0]).toMatchObject({ timeoutMs: 1234, signal });
  });

  it("omits the runtime id when Orca named none", async () => {
    const result = await backendWith(new FakeCommandRunner()).call(request());

    expect(result.meta).not.toHaveProperty("runtimeId");
  });

  it("cuts a long result into pages and serves the rest by cursor without running the CLI", async () => {
    const tail = Array.from({ length: 20 }, (_, index) => `line ${index}`);
    const runner = new FakeCommandRunner().answer({ result: { tail }, runtimeId: "runtime-1" });
    const backend = backendWith(runner);

    const first = await backend.call(request());
    const pages = [first.data as string];
    let cursor = first.meta.nextCursor;
    while (cursor !== undefined) {
      const next = await backend.call(request({ options: { cursor } }));
      pages.push(next.data as string);
      cursor = next.meta.nextCursor;
    }

    expect(first.meta).toMatchObject({ truncated: true, runtimeId: "runtime-1" });
    expect(Buffer.byteLength(pages[0] ?? "")).toBeLessThanOrEqual(DEFAULTS.outputLimitBytes);
    expect(JSON.parse(pages.join(""))).toEqual({ tail });
    expect(runner.invocations).toHaveLength(1);
  });

  it("honours a request's output limit", async () => {
    const runner = new FakeCommandRunner().answer({ result: "x".repeat(100) });

    const result = await backendWith(runner).call(request({ options: { outputLimitBytes: 1000 } }));

    expect(result.meta.truncated).toBe(false);
  });

  it("refuses an unknown cursor and a cursor from another operation", async () => {
    const runner = new FakeCommandRunner().answer({ result: "x".repeat(200) });
    const backend = backendWith(runner, new OutputPageStore());
    const first = await backend.call(request());
    const otherOperation = request({
      operation: { surface: "cli", name: "terminal list" },
      options: { cursor: first.meta.nextCursor ?? "" },
    });

    const unknown = await failureOf(backend, request({ options: { cursor: "forged" } }));
    const misused = await failureOf(backend, otherOperation);

    expect(unknown.code).toBe("invalid_arguments");
    expect(misused.code).toBe("invalid_arguments");
    expect(runner.invocations).toHaveLength(1);
  });

  it.each([
    { outputLimitBytes: 3 },
    { outputLimitBytes: 0 },
    { outputLimitBytes: 10.5 },
    { timeoutMs: 0 },
    { timeoutMs: -1 },
    { timeoutMs: 1.5 },
    { timeoutMs: 2 ** 31 },
  ])("refuses the unusable limit %j before running", async (options) => {
    const runner = new FakeCommandRunner();

    const error = await failureOf(backendWith(runner), request({ options }));

    expect(error.code).toBe("invalid_arguments");
    expect(runner.invocations).toHaveLength(0);
  });

  it("accepts the smallest page and the longest timeout", async () => {
    const runner = new FakeCommandRunner();
    const options = { outputLimitBytes: MIN_PAGE_BYTES, timeoutMs: MAX_TIMEOUT_MS };

    await backendWith(runner).call(request({ options }));

    expect(runner.invocations[0]?.timeoutMs).toBe(MAX_TIMEOUT_MS);
  });

  it("refuses rpc arguments", async () => {
    const sent = request({ args: { kind: "rpc" } });

    expect((await failureOf(backendWith(new FakeCommandRunner()), sent)).code).toBe(
      "invalid_arguments",
    );
  });

  it("refuses the environment family for a paired target before running", async () => {
    const runner = new FakeCommandRunner();
    const sent = request({ operation: { surface: "cli", name: "environment list" } });

    const error = await failureOf(backendWith(runner), sent);

    expect(error.code).toBe("not_supported");
    expect(runner.invocations).toHaveLength(0);
  });

  it("runs environment list on the local target without a routing flag", async () => {
    const runner = new FakeCommandRunner();
    const sent = request({
      target: createLocalTarget(),
      operation: { surface: "cli", name: "environment list" },
      args: { kind: "cli", positionals: [], flags: {} },
    });

    await backendWith(runner).call(sent);

    expect(runner.invocations[0]?.argv).toEqual(["environment", "list", "--json"]);
  });

  it("passes on the runner's errors", async () => {
    const runner = new FakeCommandRunner().answer(new OrcaBackendError({ code: "timeout" }));

    expect((await failureOf(backendWith(runner), request())).code).toBe("timeout");
  });
});
