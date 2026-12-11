import { afterEach, describe, expect, it } from "vitest";
import { parseTargetName } from "../../../fleet/target.js";
import { clearSecretValues, REDACTED, redactText } from "../../../redaction.js";
import { FakeCommandRunner, loadCliFixture } from "../../../test-support/cli-fakes.js";
import { OrcaBackendError } from "../../errors.js";
import { parseCliEnvelope } from "../envelope.js";
import { MACHINE_COMMANDS, MACHINE_QUEUE_KEY, MachineCli } from "./machine-cli.js";

const TIMEOUT_MS = 30_000;
const FAKE_CODE = "orca://pair?code=fake-pairing-code-for-tests";

/** The recorded `environment list` result. */
function recordedEnvironmentList(): unknown {
  const envelope = parseCliEnvelope(loadCliFixture("environment-list"));
  return envelope.kind === "success" ? envelope.result : undefined;
}

afterEach(() => clearSecretValues());

describe("MachineCli", () => {
  it("runs only its closed list of environment commands", () => {
    expect(MACHINE_COMMANDS).toEqual(["environment list", "environment add", "environment rm"]);
  });

  it("lists saved environments from the recorded output, with no routing flag", async () => {
    const runner = new FakeCommandRunner().answer({ result: recordedEnvironmentList() });

    const environments = await new MachineCli(runner, TIMEOUT_MS).listEnvironments();

    expect(environments).toEqual([{ id: "00000000-0000-4000-8000-000000000003", name: "harness" }]);
    expect(runner.invocations[0]).toEqual({
      context: { operation: { surface: "cli", name: "environment list" } },
      argv: ["environment", "list", "--json"],
      queueKey: MACHINE_QUEUE_KEY,
      timeoutMs: TIMEOUT_MS,
    });
  });

  it("refuses an environment list in an unexpected form", async () => {
    const runner = new FakeCommandRunner().answer({ result: { environments: [{ id: 1 }] } });

    const failure = new MachineCli(runner, TIMEOUT_MS).listEnvironments();

    await expect(failure).rejects.toMatchObject({ code: "internal" });
  });

  it("adds a pairing with the code as one argument, and registers it as a secret", async () => {
    const runner = new FakeCommandRunner();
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
    const runner = new FakeCommandRunner();

    await new MachineCli(runner, TIMEOUT_MS).addEnvironment({
      name: "build-server",
      pairingCode: FAKE_CODE,
    });

    expect(runner.invocations[0]?.argv).toContain(`--pairing-code=${FAKE_CODE}`);
    expect(redactText(`echoed ${FAKE_CODE} and fake-pairing-code-for-tests`)).toBe(
      `echoed ${REDACTED} and ${REDACTED}`,
    );
  });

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
