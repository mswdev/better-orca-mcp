import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { afterEach, describe, expect, it } from "vitest";
import { parseTargetName } from "../../../fleet/target.js";
import type { SavedEnvironment } from "../../../fleet/target-naming.js";
import { clearSecretValues, REDACTED, redactText } from "../../../redaction.js";
import { FakeCommandRunner, loadCliFixture } from "../../../test-support/cli-fakes.js";
import { AnswerTurns, type TurnRecord } from "../../_shared/answer-turns.js";
import { OrcaBackendError } from "../../errors.js";
import {
  type CliCommandRunner,
  type CliInvocation,
  type CliInvocationResult,
  createCliInvoker,
} from "../cli-invocation.js";
import { parseCliEnvelope } from "../envelope.js";
import { KILL_GRACE_PERIOD_MS, PIPE_DRAIN_MS } from "../process-runner.js";
import { MACHINE_COMMANDS, MACHINE_QUEUE_KEY, MachineCli } from "./machine-cli.js";

const TIMEOUT_MS = 30_000;
const FAKE_CODE = "orca://pair?code=fake-pairing-code-for-tests";

/** The `result` of a recorded successful run. */
function recordedResult(fixture: "environment-list" | "environment-add"): unknown {
  const envelope = parseCliEnvelope(loadCliFixture(fixture));
  return envelope.kind === "success" ? envelope.result : undefined;
}

/** A runner that answers the next run with the recorded `environment add` result. */
function addingRunner(): FakeCommandRunner {
  return new FakeCommandRunner().answer({ result: recordedResult("environment-add") });
}

afterEach(() => clearSecretValues());

describe("MachineCli", () => {
  it("runs only its closed list of environment commands", () => {
    expect(MACHINE_COMMANDS).toEqual(["environment list", "environment add", "environment rm"]);
  });

  it("lists saved environments from the recorded output, with no routing flag", async () => {
    const runner = new FakeCommandRunner().answer({ result: recordedResult("environment-list") });

    const environments = await new MachineCli(runner, TIMEOUT_MS).listEnvironments();

    expect(environments).toEqual([{ id: "00000000-0000-4000-8000-000000000003", name: "harness" }]);
    expect(runner.invocations[0]).toEqual({
      context: { operation: { surface: "cli", name: "environment list" } },
      argv: ["environment", "list", "--json"],
      queueKey: MACHINE_QUEUE_KEY,
      isMachineCommand: true,
      timeoutMs: TIMEOUT_MS,
    });
  });

  it("refuses an environment list in an unexpected form", async () => {
    const runner = new FakeCommandRunner().answer({ result: { environments: [{ id: 1 }] } });

    const failure = new MachineCli(runner, TIMEOUT_MS).listEnvironments();

    await expect(failure).rejects.toMatchObject({ code: "internal" });
  });

  it("adds a pairing with the code as one argument, and registers it as a secret", async () => {
    const runner = addingRunner();
    const bareCode = "fake-bare-pairing-code-for-tests";

    await new MachineCli(runner, TIMEOUT_MS).addEnvironment({
      name: "build-server",
      pairingCode: bareCode,
    });

    expect(runner.invocations[0]?.argv).toEqual([
      "environment",
      "add",
      "--name=build-server",
      `--pairing-code=${bareCode}`,
      "--json",
    ]);
    expect(runner.invocations[0]?.context.target).toBe("build-server");
    expect(redactText(`echoed ${bareCode}`)).toBe(`echoed ${REDACTED}`);
  });

  it("registers a pairing link's inner code too, so an echo of either form is redacted", async () => {
    const runner = addingRunner();

    await new MachineCli(runner, TIMEOUT_MS).addEnvironment({
      name: "build-server",
      pairingCode: FAKE_CODE,
    });

    expect(runner.invocations[0]?.argv).toContain(`--pairing-code=${FAKE_CODE}`);
    expect(redactText(`echoed ${FAKE_CODE} and fake-pairing-code-for-tests`)).toBe(
      `echoed ${REDACTED} and ${REDACTED}`,
    );
  });

  it("reports what Orca saved, from the recorded answer", async () => {
    const saved = await new MachineCli(addingRunner(), TIMEOUT_MS).addEnvironment({
      name: "fixture-probe",
      pairingCode: FAKE_CODE,
    });

    expect(saved).toEqual({
      environment: { id: "00000000-0000-4000-8000-000000000001", name: "fixture-probe" },
      updatedExisting: false,
    });
  });

  it("reads updatedExisting when Orca reports a refreshed pairing", async () => {
    const answer = { environment: { id: "id-1", name: "older-name" }, updatedExisting: true };
    const runner = new FakeCommandRunner().answer({ result: answer });

    const saved = await new MachineCli(runner, TIMEOUT_MS).addEnvironment({
      name: "build-server",
      pairingCode: FAKE_CODE,
    });

    expect(saved).toEqual(answer);
  });

  it.each([null, { environment: { id: "id-1" } }, { environment: {}, updatedExisting: "yes" }])(
    "refuses the add answer %j",
    async (result) => {
      const runner = new FakeCommandRunner().answer({ result });

      const failure = new MachineCli(runner, TIMEOUT_MS).addEnvironment({
        name: "build-server",
        pairingCode: FAKE_CODE,
      });

      await expect(failure).rejects.toMatchObject({ code: "internal" });
    },
  );

  it("refuses an invalid name or a NUL in the code before running", async () => {
    const runner = new FakeCommandRunner();
    const machine = new MachineCli(runner, TIMEOUT_MS);

    await expect(
      machine.addEnvironment({ name: "Bad Name", pairingCode: FAKE_CODE }),
    ).rejects.toThrow(/Invalid target name/);
    await expect(machine.addEnvironment({ name: "local", pairingCode: FAKE_CODE })).rejects.toThrow(
      /reserved/,
    );
    await expect(
      machine.addEnvironment({ name: "ok", pairingCode: "a\u0000b" }),
    ).rejects.toBeInstanceOf(OrcaBackendError);
    expect(runner.invocations).toHaveLength(0);
  });

  it("refuses a pairing code too short to register as a secret, before Orca sees it", async () => {
    const runner = new FakeCommandRunner();
    const machine = new MachineCli(runner, TIMEOUT_MS);
    const short = "fake-short";

    const failure = machine.addEnvironment({ name: "ok", pairingCode: short });

    await expect(failure).rejects.toMatchObject({ code: "invalid_arguments" });
    await expect(failure).rejects.toThrow(/too short/);
    await expect(failure).rejects.not.toThrow(short);
    expect(runner.invocations).toHaveLength(0);
  });

  it("removes a paired target's environment by its saved name", async () => {
    const runner = new FakeCommandRunner();

    await new MachineCli(runner, TIMEOUT_MS).removeEnvironment({
      name: parseTargetName("build-server"),
      environmentName: "Build Server",
    });

    expect(runner.invocations[0]?.argv).toEqual([
      "environment",
      "rm",
      "--environment=Build Server",
      "--json",
    ]);
  });

  it("passes on Orca's refusal", async () => {
    const refused = new OrcaBackendError({ code: "target_unauthenticated" });
    const runner = new FakeCommandRunner().answer(refused);

    const failure = new MachineCli(runner, TIMEOUT_MS).addEnvironment({
      name: "build-server",
      pairingCode: FAKE_CODE,
    });

    await expect(failure).rejects.toBe(refused);
  });
});

/**
 * A runner standing in for Orca's store: `environment list` reads the saved names when it starts
 * and answers when the test releases it; `environment rm` and `environment add` change the store
 * at once.
 */
class StoreRunner implements CliCommandRunner {
  /** Every invocation received, in order. */
  readonly invocations: CliInvocation[] = [];
  private readonly releases: Array<(outcome: CliInvocationResult | Error) => void> = [];

  /** @param saved - The names saved now; the runner changes this set as Orca would. */
  constructor(private readonly saved: Set<string>) {}

  /** The listings started so far. */
  get listings(): number {
    return this.invocations.filter((invocation) => invocation.argv[1] === "list").length;
  }

  /** {@inheritDoc CliCommandRunner.invoke} */
  async invoke(invocation: CliInvocation): Promise<CliInvocationResult> {
    this.invocations.push(invocation);
    if (invocation.argv[1] !== "list") {
      return this.change(invocation.argv);
    }
    const environments = [...this.saved].map((name) => ({ id: `id-${name}`, name }));
    const outcome = await new Promise<CliInvocationResult | Error>((release) => {
      this.releases.push(release);
    });
    if (outcome instanceof Error) {
      throw outcome;
    }
    return { result: { environments } };
  }

  /**
   * Lets listing `index` answer with what it read, or fail.
   *
   * @param index - Which listing, counted from 0.
   * @param failure - The error to fail it with instead.
   */
  release(index: number, failure?: Error): void {
    this.releases[index]?.(failure ?? { result: null });
  }

  /** Saves or removes the environment the command names. */
  private change(argv: readonly string[]): CliInvocationResult {
    const name = (argv.find((token) => token.startsWith("--")) ?? "").split("=")[1] ?? "";
    if (argv[1] === "rm") {
      this.saved.delete(name);
      return { result: null };
    }
    this.saved.add(name);
    return { result: { environment: { id: `id-${name}`, name } } };
  }
}

/** Lets the event loop take two turns, so a listing that just ended lets the next one start. */
function nextTurn(): Promise<void> {
  return new Promise((resolve) => setImmediate(() => setImmediate(resolve)));
}

/** The names a listing answered with. */
async function namesOf(listing: Promise<readonly SavedEnvironment[]>): Promise<string[]> {
  return (await listing).map((environment) => environment.name);
}

describe("MachineCli's listing of saved environments", () => {
  it("starts one listing for callers that ask together, and one more for those that ask while it runs", async () => {
    const runner = new StoreRunner(new Set(["harness"]));
    const cli = new MachineCli(runner, TIMEOUT_MS);
    const together = [cli.listEnvironments(), cli.listEnvironments(), cli.listEnvironments()];
    await nextTurn();

    const whileItRuns = [cli.listEnvironments(), cli.listEnvironments()];
    await nextTurn();
    const listingsWhileTheFirstRuns = runner.listings;
    runner.release(0);
    await nextTurn();
    runner.release(1);

    expect(listingsWhileTheFirstRuns).toBe(1);
    await Promise.all([...together, ...whileItRuns]);
    expect(runner.listings).toBe(2);
  });

  it("never lists a pairing to a caller that asked after its removal ended", async () => {
    const runner = new StoreRunner(new Set(["harness", "build-server"]));
    const cli = new MachineCli(runner, TIMEOUT_MS);
    const before = namesOf(cli.listEnvironments());
    await nextTurn();

    await cli.removeEnvironment({
      name: parseTargetName("build-server"),
      environmentName: "build-server",
    });
    const after = namesOf(cli.listEnvironments());
    runner.release(0);
    await nextTurn();
    runner.release(1);

    await expect(before).resolves.toEqual(["harness", "build-server"]);
    await expect(after).resolves.toEqual(["harness"]);
  });

  it("lists a pairing to every caller that asked after its addition ended", async () => {
    const runner = new StoreRunner(new Set(["harness"]));
    const cli = new MachineCli(runner, TIMEOUT_MS);
    const before = namesOf(cli.listEnvironments());
    await nextTurn();

    await cli.addEnvironment({ name: "build-server", pairingCode: FAKE_CODE });
    const after = namesOf(cli.listEnvironments());
    runner.release(0);
    await nextTurn();
    runner.release(1);

    await expect(before).resolves.toEqual(["harness"]);
    await expect(after).resolves.toEqual(["harness", "build-server"]);
  });

  it("fails the callers that shared a failed listing with its error, and the next caller lists afresh", async () => {
    const runner = new StoreRunner(new Set(["harness"]));
    const cli = new MachineCli(runner, TIMEOUT_MS);
    const timedOut = new OrcaBackendError({ code: "timeout" });
    const sharers = [cli.listEnvironments(), cli.listEnvironments()].map((listing) =>
      listing.then(
        () => undefined,
        (error: unknown) => error,
      ),
    );
    await nextTurn();

    runner.release(0, timedOut);
    const next = namesOf(cli.listEnvironments());
    await nextTurn();
    runner.release(1);

    await expect(Promise.all(sharers)).resolves.toEqual([timedOut, timedOut]);
    await expect(next).resolves.toEqual(["harness"]);
  });

  it("answers a caller that stops waiting with a cancelled listing, and the others with the list", async () => {
    const runner = new StoreRunner(new Set(["harness"]));
    const cli = new MachineCli(runner, TIMEOUT_MS);
    const leaving = new AbortController();
    const leaver = cli.listEnvironments(leaving.signal).then(
      () => undefined,
      (error: unknown) => error,
    );
    const stayer = namesOf(cli.listEnvironments());
    await nextTurn();

    leaving.abort();
    runner.release(0);

    expect(await leaver).toMatchObject({
      code: "cancelled",
      operation: { surface: "cli", name: "environment list" },
    });
    await expect(stayer).resolves.toEqual(["harness"]);
    expect(runner.listings).toBe(1);
  });
});

describe("MachineCli's listing when a listing never answers", () => {
  /** The listing's timeout here; `ORCA_MCP_CALL_TIMEOUT_MS` in production (30 s by default). */
  const LISTING_TIMEOUT_MS = 400;
  /** When the second caller asks, after the first listing started. */
  const SECOND_CALLER_AFTER_MS = 200;
  /** Timers may fire a little early; the lower bound allows this much. */
  const TIMER_SLACK_MS = 50;
  const EXECUTABLE_MODE = 0o755;
  const directories: string[] = [];

  afterEach(() => {
    for (const directory of directories.splice(0)) {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  /** A stand-in CLI that logs each start and never answers, and the reader of its log. */
  function silentOrca(): { readonly path: string; readonly starts: () => number } {
    const directory = mkdtempSync(join(tmpdir(), "silent-orca-"));
    directories.push(directory);
    const log = join(directory, "starts.log");
    const path = join(directory, "silent-orca");
    writeFileSync(log, "");
    writeFileSync(path, `#!/bin/sh\necho started >> "${log}"\nexec sleep 60\n`);
    chmodSync(path, EXECUTABLE_MODE);
    const starts = () =>
      readFileSync(log, "utf8")
        .split("\n")
        .filter((line) => line !== "").length;
    return { path, starts };
  }

  /** How long a call takes to fail, and how. */
  async function timeFailure(call: Promise<unknown>): Promise<{ ms: number; error: unknown }> {
    const started = Date.now();
    const error = await call.then(
      () => undefined,
      (failure: unknown) => failure,
    );
    return { ms: Date.now() - started, error };
  }

  it("makes a caller that arrives during it wait for its timeout, then for a whole second listing", async () => {
    const orca = silentOrca();
    const cli = new MachineCli(
      createCliInvoker({ cliPath: orca.path, concurrency: 4 }),
      LISTING_TIMEOUT_MS,
    );

    const first = timeFailure(cli.listEnvironments());
    await delay(SECOND_CALLER_AFTER_MS);
    const second = await timeFailure(cli.listEnvironments());

    expect((await first).error).toMatchObject({ code: "timeout" });
    expect(second.error).toMatchObject({ code: "timeout" });
    expect(orca.starts()).toBe(2);
    // The rest of the first listing, then all of the second.
    expect(second.ms).toBeGreaterThanOrEqual(
      LISTING_TIMEOUT_MS - SECOND_CALLER_AFTER_MS + LISTING_TIMEOUT_MS - TIMER_SLACK_MS,
    );
    // The longest a call waits for its target: two listings, each stopped at the timeout and then
    // given the stop's grace and the pipes' drain to end. The stand-in exits on SIGTERM, so the
    // wait measured about 0.6 s where this bound is 5.8 s: a loaded runner can be over 5 s slower
    // to start the two processes and fire their timers before this, the only assertion here that
    // a slow machine can fail, does.
    expect(second.ms).toBeLessThanOrEqual(
      2 * (LISTING_TIMEOUT_MS + KILL_GRACE_PERIOD_MS + PIPE_DRAIN_MS),
    );
  });
});

describe("MachineCli's shared listing in the answer turns", () => {
  const EXECUTABLE_MODE = 0o755;
  /** How often the test looks for the listing's answer waiting at its turn. */
  const POLL_MS = 5;
  const directories: string[] = [];

  afterEach(() => {
    for (const directory of directories.splice(0)) {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  /** A stand-in CLI that prints the recorded `environment list` answer. */
  function listingOrca(): string {
    const directory = mkdtempSync(join(tmpdir(), "listing-orca-"));
    directories.push(directory);
    const answer = join(directory, "answer.json");
    writeFileSync(answer, loadCliFixture("environment-list").stdout);
    const path = join(directory, "orca");
    writeFileSync(path, `#!/bin/sh\nexec cat "${answer}"\n`);
    chmodSync(path, EXECUTABLE_MODE);
    return path;
  }

  /** Runs every scheduled hop, and the hops they schedule, until none is left. */
  async function runHops(hops: (() => void)[]): Promise<void> {
    for (let next = hops.shift(); next !== undefined; next = hops.shift()) {
      next();
      await nextTurn();
    }
  }

  it("reads the listing in a run of its own: a sharer's cancel and close neither fail nor strand the others", async () => {
    const hops: (() => void)[] = [];
    const turns = new AnswerTurns({ hop: (callback) => hops.push(callback) });
    const records: TurnRecord[] = [];
    turns.watch((record) => records.push(record));
    const cli = new MachineCli(
      createCliInvoker({ cliPath: listingOrca(), concurrency: 1, turns }),
      TIMEOUT_MS,
    );
    // Each caller's own run, opened as the gate opens it before the call resolves its target.
    const leaving = new AbortController();
    const leavingRun = turns.open(leaving.signal);
    const stayingRun = turns.open();
    const left = cli.listEnvironments(leaving.signal).catch((error: unknown) => error);
    const stayed = cli.listEnvironments();
    while (hops.length === 0) {
      await delay(POLL_MS);
    }

    leaving.abort();
    leavingRun.close();
    await runHops(hops);

    expect(await left).toMatchObject({ code: "cancelled" });
    const recorded = recordedResult("environment-list") as { environments: SavedEnvironment[] };
    expect(await stayed).toEqual(recorded.environments.map(({ id, name }) => ({ id, name })));
    await runHops(hops);
    const listingRun = stayingRun.id + 1;
    const grantedRuns = records.flatMap((record) => (record.kind === "grant" ? [record.run] : []));
    expect(new Set(grantedRuns)).toEqual(new Set([listingRun]));
    expect(records).toContainEqual({ kind: "release", run: listingRun });
    stayingRun.close();
  });
});
