import { describe, expect, it } from "vitest";
import { fakeOperatorSetup, pipedInput } from "../test-support/operator-fakes.js";
import { OperatorUsageError } from "./operator-arguments.js";
import { EXIT_FAILURE, EXIT_SUCCESS } from "./operator-context.js";
import { pairAdd, pairList, pairRemove } from "./pair-commands.js";
import { PairingCodeInputError } from "./pairing-code-input.js";

const FAKE_CODE = "orca://pair?code=fake-code-for-tests";

describe("pairAdd", () => {
  it("saves the pairing with the code from standard input and never prints the code", async () => {
    const setup = fakeOperatorSetup({ stdin: pipedInput(`${FAKE_CODE}\n`) });

    const exitCode = await pairAdd(["--name", "build-server"], setup.dependencies);

    expect(exitCode).toBe(EXIT_SUCCESS);
    expect(setup.pairings.added).toEqual([{ name: "build-server", pairingCode: FAKE_CODE }]);
    expect(setup.stdout.text).toBe("Paired build-server.\n");
    expect(setup.stdout.text + setup.stderr.text).not.toContain("fake-code");
  });

  it.each(["Build Server", "local", "-x", "a".repeat(64)])(
    "refuses the invalid name %j before reading the code",
    async (name) => {
      const setup = fakeOperatorSetup({ stdin: pipedInput(FAKE_CODE) });

      await expect(pairAdd(["--name", name], setup.dependencies)).rejects.toThrow(
        OperatorUsageError,
      );
      expect(setup.pairings.added).toEqual([]);
    },
  );

  it.each([
    ["the same name", "build-server"],
    ["the same name in other case", "Build-Server"],
    ["a name that makes the same target name", "Build Server"],
  ])("refuses a name taken by %s", async (_label, existing) => {
    const setup = fakeOperatorSetup({
      environments: [{ id: "id-1", name: existing }],
      stdin: pipedInput(FAKE_CODE),
    });

    await expect(pairAdd(["--name", "build-server"], setup.dependencies)).rejects.toThrow(
      /already exists/,
    );
    expect(setup.pairings.added).toEqual([]);
  });

  it("refuses a name that is a saved environment's id, before reading the code", async () => {
    const id = "00000000-0000-4000-8000-000000000001";
    const setup = fakeOperatorSetup({
      environments: [{ id, name: "build" }],
      stdin: pipedInput(FAKE_CODE),
    });

    await expect(pairAdd(["--name", id], setup.dependencies)).rejects.toThrow(
      /is the id of a saved environment/,
    );
    expect(setup.pairings.added).toEqual([]);
  });

  it("fails and names the environment when Orca saved the pairing under another name", async () => {
    const setup = fakeOperatorSetup({ stdin: pipedInput(FAKE_CODE) });
    setup.pairings.nextSave = {
      environment: { id: "id-9", name: "Other Name" },
      updatedExisting: false,
    };

    const exitCode = await pairAdd(["--name", "build-server"], setup.dependencies);

    expect(exitCode).toBe(EXIT_FAILURE);
    expect(setup.stdout.text).toBe("");
    expect(setup.stderr.text).toBe(
      'Orca saved the pairing as "Other Name" (id-9), not build-server. No target named build-server was added; see `pair list`.\n',
    );
    expect(setup.stderr.text).not.toContain("fake-code");
  });

  it("fails and names the environment when Orca refreshed an existing pairing", async () => {
    const setup = fakeOperatorSetup({ stdin: pipedInput(FAKE_CODE) });
    setup.pairings.nextSave = {
      environment: { id: "id-9", name: "older" },
      updatedExisting: true,
    };

    const exitCode = await pairAdd(["--name", "build-server"], setup.dependencies);

    expect(exitCode).toBe(EXIT_FAILURE);
    expect(setup.stdout.text).toBe("");
    expect(setup.stderr.text).toBe(
      'Orca refreshed its existing pairing with that server, saved as "older" (id-9), instead of adding build-server. No target named build-server was added; see `pair list`.\n',
    );
    expect(setup.stderr.text).not.toContain("fake-code");
  });

  it("refuses a missing name", async () => {
    const setup = fakeOperatorSetup();

    await expect(pairAdd([], setup.dependencies)).rejects.toThrow(/--name is required/);
  });

  it("refuses unusable input", async () => {
    const setup = fakeOperatorSetup({ stdin: pipedInput("") });

    await expect(pairAdd(["--name", "x"], setup.dependencies)).rejects.toThrow(
      PairingCodeInputError,
    );
  });
});

describe("pairList", () => {
  const ENVIRONMENTS = [
    { id: "id-1", name: "Build Server" },
    { id: "id-2", name: "Local" },
  ];

  it("lists targets and skipped environments for people", async () => {
    const setup = fakeOperatorSetup({ environments: ENVIRONMENTS, includeLocal: true });

    const exitCode = await pairList([], setup.dependencies);

    expect(exitCode).toBe(EXIT_SUCCESS);
    expect(setup.stdout.text).toBe(
      'local\t(this machine)\nbuild-server\tBuild Server\nskipped\t"Local": reserved_name\n',
    );
  });

  it("lists targets and skipped environments as JSON", async () => {
    const setup = fakeOperatorSetup({ environments: ENVIRONMENTS, includeLocal: true });

    await pairList(["--json"], setup.dependencies);

    expect(JSON.parse(setup.stdout.text)).toEqual({
      targets: [
        { name: "local", kind: "local" },
        { name: "build-server", kind: "paired", environmentName: "Build Server" },
      ],
      skipped: [{ environmentName: "Local", reason: "reserved_name" }],
    });
  });

  it("lists an environment named as another's id as skipped, with its reason", async () => {
    const environments = [
      { id: "00000000-0000-4000-8000-000000000001", name: "build" },
      { id: "id-2", name: "00000000-0000-4000-8000-000000000001" },
    ];
    const setup = fakeOperatorSetup({ environments });

    await pairList(["--json"], setup.dependencies);

    expect(JSON.parse(setup.stdout.text)).toEqual({
      targets: [{ name: "build", kind: "paired", environmentName: "build" }],
      skipped: [
        { environmentName: "00000000-0000-4000-8000-000000000001", reason: "name_is_other_id" },
      ],
    });
  });

  it("escapes control characters in a skipped environment's name", async () => {
    const setup = fakeOperatorSetup({ environments: [{ id: "id-1", name: "bad\u009bname" }] });

    await pairList([], setup.dependencies);

    expect(setup.stdout.text).toBe('skipped\t"bad\\u009bname": invalid_name\n');
  });

  it("says when there are no targets", async () => {
    const setup = fakeOperatorSetup();

    await pairList([], setup.dependencies);

    expect(setup.stdout.text).toBe("No targets.\n");
  });
});

describe("pairRemove", () => {
  it("removes a paired target's saved environment", async () => {
    const setup = fakeOperatorSetup({ environments: [{ id: "id-1", name: "Build Server" }] });

    const exitCode = await pairRemove(["--name", "build-server"], setup.dependencies);

    expect(exitCode).toBe(EXIT_SUCCESS);
    expect(setup.pairings.removed).toEqual(["Build Server"]);
    expect(setup.stdout.text).toBe("Removed build-server.\n");
  });

  it.each(["missing", "local", "Not Valid"])(
    "fails for %j, which is no paired target",
    async (name) => {
      const setup = fakeOperatorSetup({ includeLocal: true });

      const exitCode = await pairRemove(["--name", name], setup.dependencies);

      expect(exitCode).toBe(EXIT_FAILURE);
      expect(setup.pairings.removed).toEqual([]);
      expect(setup.stderr.text).not.toContain(name);
    },
  );
});
