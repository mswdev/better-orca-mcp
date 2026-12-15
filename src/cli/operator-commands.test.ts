import { describe, expect, it } from "vitest";
import { DEFAULT_ORCA_BACKEND_ERROR_MESSAGES, OrcaBackendError } from "../backend/errors.js";
import { fakeOperatorSetup, pipedInput } from "../test-support/operator-fakes.js";
import { isOperatorCommand, runOperatorCommand } from "./operator-commands.js";
import { EXIT_FAILURE, EXIT_SUCCESS, EXIT_USAGE } from "./operator-context.js";

describe("isOperatorCommand", () => {
  it.each([
    [["pair", "add"], true],
    [["pair"], true],
    [["doctor", "--json"], true],
    [[], false],
    [["--version"], false],
    [["serve"], false],
  ])("reads %j as %s", (argv, expected) => {
    expect(isOperatorCommand(argv)).toBe(expected);
  });
});

describe("runOperatorCommand", () => {
  it("dispatches each command by its words", async () => {
    const setup = fakeOperatorSetup({ stdin: pipedInput("orca://pair?code=fake") });

    const added = await runOperatorCommand(["pair", "add", "--name", "x"], setup.dependencies);
    const listed = await runOperatorCommand(["pair", "list"], setup.dependencies);
    const removed = await runOperatorCommand(["pair", "remove", "--name", "x"], setup.dependencies);
    const checked = await runOperatorCommand(["doctor"], setup.dependencies);

    expect([added, listed, removed]).toEqual([EXIT_SUCCESS, EXIT_SUCCESS, EXIT_SUCCESS]);
    expect(checked).toBe(EXIT_FAILURE);
    expect(setup.stdout.text).toContain("Paired x.\nx\tx\nRemoved x.\n");
  });

  it.each([[["pair"]], [["pair", "rename"]], [["doctors"]]])(
    "prints usage for the unknown command %j",
    async (argv) => {
      const setup = fakeOperatorSetup();

      const exitCode = await runOperatorCommand(argv, setup.dependencies);

      expect(exitCode).toBe(EXIT_USAGE);
      expect(setup.stderr.text).toContain("Usage:");
    },
  );

  it("reports a usage error with usage, without echoing input", async () => {
    const setup = fakeOperatorSetup();

    const exitCode = await runOperatorCommand(
      ["pair", "add", "--pairing-code=fake-secret"],
      setup.dependencies,
    );

    expect(exitCode).toBe(EXIT_USAGE);
    expect(setup.stderr.text).toMatch(/^error: Unknown or malformed option\.\nUsage:/);
    expect(setup.stderr.text).not.toContain("fake-secret");
  });

  it("reports unusable pairing input as a usage error", async () => {
    const setup = fakeOperatorSetup({ stdin: pipedInput("") });

    const exitCode = await runOperatorCommand(["pair", "add", "--name", "x"], setup.dependencies);

    expect(exitCode).toBe(EXIT_USAGE);
    expect(setup.stderr.text).toContain("No pairing code");
  });

  it("reports a backend error by code, redacting its message", async () => {
    const setup = fakeOperatorSetup();
    setup.pairings.failure = new OrcaBackendError({
      code: "target_unauthenticated",
      message: "The host refused orca://pair?code=fake-code.",
    });

    const exitCode = await runOperatorCommand(["pair", "list"], setup.dependencies);

    expect(exitCode).toBe(EXIT_FAILURE);
    expect(setup.stderr.text).toBe("error: target_unauthenticated: The host refused [redacted]\n");
  });

  it("shows Orca's own message on a line of its own, marked, redacted and escaped", async () => {
    const setup = fakeOperatorSetup();
    setup.pairings.failure = new OrcaBackendError({
      code: "target_unauthenticated",
      orcaMessage: "Refused\u001b[2J orca://pair?code=fake-code",
    });

    await runOperatorCommand(["pair", "list"], setup.dependencies);

    expect(setup.stderr.text).toBe(
      `error: target_unauthenticated: ${DEFAULT_ORCA_BACKEND_ERROR_MESSAGES.target_unauthenticated}\n` +
        "the target's Orca says: Refused\\u001b[2J [redacted]\n",
    );
  });

  it("escapes control characters in a backend error's message", async () => {
    const setup = fakeOperatorSetup();
    setup.pairings.failure = new OrcaBackendError({ code: "orca_error", message: "a\u001b[2Jb" });

    await runOperatorCommand(["pair", "list"], setup.dependencies);

    expect(setup.stderr.text).toBe("error: orca_error: a\\u001b[2Jb\n");
  });

  it("hides any other error's message", async () => {
    const setup = fakeOperatorSetup();
    setup.pairings.failure = new Error("fake-secret");

    const exitCode = await runOperatorCommand(["pair", "list"], setup.dependencies);

    expect(exitCode).toBe(EXIT_FAILURE);
    expect(setup.stderr.text).toBe("error: internal: The command failed.\n");
  });
});
