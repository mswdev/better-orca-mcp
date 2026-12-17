import { describe, expect, it } from "vitest";
import { ANSWER_TOO_LARGE_MESSAGE, answerTooLargeError } from "../backend/_shared/answer-limits.js";
import { DEFAULT_ORCA_BACKEND_ERROR_MESSAGES, OrcaBackendError } from "../backend/errors.js";
import { parseOperationAddress } from "../catalog/operation.js";
import { parseTargetName } from "../fleet/target.js";
import { INSTALLED_LIST_PROBLEM_WORDS } from "../policy/access/installed-cli/installed-words.js";
import { loadCliFixture } from "../test-support/cli-fakes.js";
import {
  driftedAgentContext,
  FAKE_CLI_VERSION,
  failedView,
  listedCommand,
  viewOf,
} from "../test-support/installed-cli.js";
import { type FakeStatusBackend, fakeOperatorSetup } from "../test-support/operator-fakes.js";
import { DOCTOR_STATUS_OUTPUT_LIMIT_BYTES, doctor } from "./doctor-command.js";
import { EXIT_FAILURE, EXIT_SUCCESS } from "./operator-context.js";

/** The `result` of a recorded status run. */
function recordedStatus(name: string): unknown {
  return (JSON.parse(loadCliFixture(name).stdout) as { result: unknown }).result;
}

const HARNESS = { id: "id-1", name: "harness" };
/** The first line of every text report when the CLI is the pinned release. */
const CLI_LINE = "Orca CLI 1.4.302: the release this server was built and tested against.\n";
/** The second line when the CLI's own command list is the one recorded at the pin. */
const INSTALLED_LINE = "The installed Orca CLI's own command list matches this server's catalog.\n";
/** The CLI's two lines, before the targets. */
const HEAD = `${CLI_LINE}${INSTALLED_LINE}`;
/** The recorded paired status's line: it keeps only three of the runtime's capabilities. */
const PAIRED_LINE =
  "harness: healthy, Orca 1.4.302, the pinned release, missing capabilities: question_answers, item_detail";

describe("doctor", () => {
  it("reports a healthy paired target and exits zero", async () => {
    const setup = fakeOperatorSetup({
      environments: [HARNESS],
      statuses: { harness: recordedStatus("status-paired") },
    });

    const exitCode = await doctor([], setup.dependencies);

    expect(exitCode).toBe(EXIT_SUCCESS);
    expect(setup.stdout.text).toBe(`${HEAD}${PAIRED_LINE}\n`);
  });

  it("calls status on each target with the target timeout and a larger output limit", async () => {
    const setup = fakeOperatorSetup({ environments: [HARNESS], statuses: { harness: {} } });

    await doctor([], setup.dependencies);

    const backend = setup.dependencies.backend as FakeStatusBackend;
    expect(backend.requests[0]).toMatchObject({
      operation: { surface: "cli", name: "status" },
      args: { kind: "cli", positionals: [], flags: {} },
      options: { timeoutMs: 1000, outputLimitBytes: DOCTOR_STATUS_OUTPUT_LIMIT_BYTES },
    });
    expect(backend.requests[0]?.options?.signal).toBeInstanceOf(AbortSignal);
  });

  it("exits non-zero and explains when any target is unhealthy", async () => {
    const setup = fakeOperatorSetup({
      environments: [HARNESS, { id: "id-2", name: "gone" }],
      includeLocal: true,
      statuses: {
        local: recordedStatus("status-local-offline"),
        harness: { runtime: { reachable: true, appVersion: "1.5.0" } },
        gone: new OrcaBackendError({ code: "target_unauthenticated", message: "Refused." }),
      },
    });

    const exitCode = await doctor([], setup.dependencies);

    expect(exitCode).toBe(EXIT_FAILURE);
    expect(setup.stdout.text).toBe(
      [
        CLI_LINE.trimEnd(),
        INSTALLED_LINE.trimEnd(),
        "local: unhealthy, target_unreachable: The target's Orca runtime is not running.",
        "gone: unhealthy, target_unauthenticated: Refused.",
        "harness: healthy, Orca 1.5.0, newer than the pinned release, capabilities not reported",
        "  This target runs a newer Orca than the release this server was built against: it may behave differently from what was tested, and commands and methods added since are not in this server's catalog, so they are unclassified and only the full tier may run them.",
        "",
      ].join("\n"),
    );
  });

  it("reports a target it never asked as not checked, and exits non-zero: the check is incomplete", async () => {
    const setup = fakeOperatorSetup({
      environments: [HARNESS, { id: "id-2", name: "queued" }, { id: "id-3", name: "asleep" }],
      statuses: {
        harness: recordedStatus("status-paired"),
        queued: new OrcaBackendError({ code: "timeout", serverNeverStarted: true }),
        asleep: new OrcaBackendError({
          code: "target_unreachable",
          message: "Unreachable.",
          orcaData: { requestSent: false },
        }),
      },
    });

    const exitCode = await doctor([], setup.dependencies);

    expect(exitCode).toBe(EXIT_FAILURE);
    expect(setup.stdout.text).toBe(
      [
        CLI_LINE.trimEnd(),
        INSTALLED_LINE.trimEnd(),
        "asleep: unhealthy, target_unreachable: Unreachable.",
        PAIRED_LINE,
        "queued: not checked, This server had no free slot for an Orca CLI process, so the target was not asked. The check is incomplete, not passed.",
        "",
      ].join("\n"),
    );
  });

  it("checks no more targets at once than its Orca CLI processes can start", async () => {
    const setup = fakeOperatorSetup({
      environments: [HARNESS, { id: "id-2", name: "other" }],
      statuses: { harness: {}, other: {} },
    });
    const backend = setup.dependencies.backend as FakeStatusBackend;
    let inFlight = 0;
    let peak = 0;
    const answer = backend.call.bind(backend);
    backend.call = async (request) => {
      inFlight += 1;
      peak = Math.max(peak, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 10));
      inFlight -= 1;
      return answer(request);
    };

    await doctor([], { ...setup.dependencies, doctorConcurrency: 1 });

    expect(peak).toBe(1);
  });

  it("reports a target whose status answer it refused for its size as reachable, with the error as before", async () => {
    const refused = answerTooLargeError({
      target: parseTargetName("harness"),
      operation: parseOperationAddress("cli:status"),
    });
    const setup = fakeOperatorSetup({ environments: [HARNESS], statuses: { harness: refused } });

    const exitCode = await doctor(["--json"], setup.dependencies);

    expect(exitCode).toBe(EXIT_FAILURE);
    expect(JSON.parse(setup.stdout.text).targets).toEqual([
      {
        target: "harness",
        reachable: true,
        authenticated: true,
        error: { code: "internal", message: ANSWER_TOO_LARGE_MESSAGE },
      },
    ]);
  });

  it("prints every TargetHealth as JSON with --json", async () => {
    const setup = fakeOperatorSetup({
      environments: [HARNESS],
      statuses: { harness: recordedStatus("status-paired") },
    });

    await doctor(["--json"], setup.dependencies);

    expect(JSON.parse(setup.stdout.text)).toEqual({
      orcaCli: {
        found: true,
        version: "1.4.302",
        pinnedVersion: "1.4.302",
        comparedWithPin: "same",
        words: CLI_LINE.trimEnd(),
      },
      installedCli: {
        compared: true,
        version: FAKE_CLI_VERSION,
        unavailable: 0,
        installedOnly: 0,
        droppedNames: 0,
        words: INSTALLED_LINE.trimEnd(),
      },
      targets: [
        {
          target: "harness",
          reachable: true,
          authenticated: true,
          protocolCompatible: true,
          orcaVersion: "1.4.302",
          comparedWithPinnedRelease: "same",
          missingCapabilities: ["question_answers", "item_detail"],
        },
      ],
    });
  });

  it.each([
    ["1.4.301", "older than the pinned release", "runs an older Orca"],
    ["1.5.0-rc.1", "not comparable with the pinned release", "whether it is older or newer"],
  ])(
    "says how a target at %s compares, and what it means, on the line after",
    async (appVersion, words, note) => {
      const capabilities = ["agent-session.question-answers.v1", "agent-session.item-detail.v1"];
      const setup = fakeOperatorSetup({
        environments: [HARNESS],
        statuses: { harness: { runtime: { reachable: true, appVersion, capabilities } } },
      });

      await doctor([], setup.dependencies);

      const [, , line, noteLine] = setup.stdout.text.split("\n");
      expect(line).toBe(`harness: healthy, Orca ${appVersion}, ${words}`);
      expect(noteLine).toMatch(new RegExp(`^  This target .*${note}`));
    },
  );

  it("escapes control characters in text from the target", async () => {
    const setup = fakeOperatorSetup({
      environments: [HARNESS],
      statuses: {
        harness: new OrcaBackendError({ code: "orca_error", message: "bad\u001b[2Jthing" }),
      },
    });

    await doctor([], setup.dependencies);

    expect(setup.stdout.text).toBe(`${HEAD}harness: unhealthy, orca_error: bad\\u001b[2Jthing\n`);
  });

  it("shows Orca's own explanation after the server's words, marked as the target's", async () => {
    const setup = fakeOperatorSetup({
      environments: [HARNESS],
      statuses: {
        harness: new OrcaBackendError({ code: "orca_error", orcaMessage: "no\u001b[2Jsuch thing" }),
      },
    });

    await doctor([], setup.dependencies);

    expect(setup.stdout.text).toBe(
      `${HEAD}harness: unhealthy, orca_error: ${DEFAULT_ORCA_BACKEND_ERROR_MESSAGES.orca_error}, ` +
        "the target's Orca says: no\\u001b[2Jsuch thing\n",
    );
  });

  it("hides the message of an unexpected error", async () => {
    const setup = fakeOperatorSetup({
      environments: [HARNESS],
      statuses: { harness: new Error("fake-secret") },
    });

    await doctor([], setup.dependencies);

    expect(setup.stdout.text).not.toContain("fake-secret");
    expect(setup.stdout.text).toContain("internal");
  });

  it("succeeds with no targets", async () => {
    const setup = fakeOperatorSetup();

    expect(await doctor([], setup.dependencies)).toBe(EXIT_SUCCESS);
    expect(setup.stdout.text).toBe(`${HEAD}No targets.\n`);
  });

  it("reports the CLI's version through the reader it is given, and a newer CLI in words", async () => {
    const setup = fakeOperatorSetup({ cliVersion: { status: "found", version: "1.5.0" } });

    await doctor([], setup.dependencies);

    expect(setup.stdout.text).toMatch(/^Orca CLI 1\.5\.0 is newer than 1\.4\.302.*full tier/);
  });

  it("reports a CLI that could not be started, before listing targets", async () => {
    const setup = fakeOperatorSetup({ cliVersion: { status: "not_found" } });

    await doctor(["--json"], setup.dependencies);

    expect(JSON.parse(setup.stdout.text).orcaCli).toMatchObject({ found: false });
  });

  it("warns in fixed words when the CLI's own command list could not be read, and still passes", async () => {
    const setup = fakeOperatorSetup({ installedCli: failedView("wrong_schema") });

    const exitCode = await doctor([], setup.dependencies);

    expect(exitCode).toBe(EXIT_SUCCESS);
    expect(setup.stdout.text).toBe(
      `${CLI_LINE}${INSTALLED_LIST_PROBLEM_WORDS.wrong_schema}\nNo targets.\n`,
    );
  });

  it("says what differs from the catalog, and still passes", async () => {
    const context = driftedAgentContext({
      add: [listedCommand("worktree teleport")],
      drop: ["worktree list"],
    });
    const setup = fakeOperatorSetup({ installedCli: viewOf(context) });

    const exitCode = await doctor(["--json"], setup.dependencies);

    expect(exitCode).toBe(EXIT_SUCCESS);
    expect(JSON.parse(setup.stdout.text).installedCli).toMatchObject({
      compared: true,
      unavailable: 1,
      installedOnly: 1,
    });
  });
});
