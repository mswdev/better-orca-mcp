import { describe, expect, it } from "vitest";
import { getRpcCatalog } from "../_shared/rpc-catalog.js";
import { RPC_PARAMETER_REACH } from "../_shared/rpc-parameters/parameter-reach.js";
import type { RpcParameterReach } from "../_shared/rpc-parameters/reach-row.js";
import { CLASSIFICATION_TABLE } from "../classification-table.js";
import { getCliCatalog } from "../cli-catalog.js";
import {
  REVIEWED_COMMAND_FLAGS,
  SECRETS_WITHOUT_FLAGS,
  type SecretWithoutFlag,
} from "./secret-flag-exemptions.js";
import { findSecretFlags, SECRET_FLAGS, type SecretFlag } from "./secret-flags.js";

/** A dotted name in a reason, such as `browser.setCredentials`; only names the RPC catalog has count. */
const DOTTED_NAME = /\b[a-z][A-Za-z0-9]*(?:\.[A-Za-z][A-Za-z0-9]*)+\b/g;
/** The prefix of a CLI row's operation. */
const CLI_PREFIX = "cli:";

const catalog = getCliCatalog();
const rpc = getRpcCatalog();

/** The tables the completeness check reads, so a test can hand it fake rows. */
interface SecretTables {
  readonly reach: readonly RpcParameterReach[];
  readonly flags: readonly SecretFlag[];
  readonly exemptions: readonly SecretWithoutFlag[];
}

const PINNED: SecretTables = {
  reach: RPC_PARAMETER_REACH,
  flags: SECRET_FLAGS,
  exemptions: SECRETS_WITHOUT_FLAGS,
};

/** Every `method parameter` the reach table marks secret. */
function secretParameters(reach: readonly RpcParameterReach[]): string[] {
  return reach
    .filter((row) => row.kind === "secret")
    .map((row) => `${row.method} ${row.parameter}`);
}

/** Every `method parameter` a flag row or an exemption row accounts for. */
function accountedParameters(tables: SecretTables): string[] {
  const byFlag = tables.flags.flatMap((row) =>
    row.fills === undefined ? [] : [`${row.fills.method} ${row.fills.parameter}`],
  );
  const byExemption = tables.exemptions.flatMap((row) =>
    row.parameters.map((parameter) => `${row.method} ${parameter}`),
  );
  return [...byFlag, ...byExemption];
}

/** Secret parameters that neither a flag nor an exemption accounts for. */
function findUnaccountedParameters(tables: SecretTables): string[] {
  const accounted = new Set(accountedParameters(tables));
  return secretParameters(tables.reach).filter((key) => !accounted.has(key));
}

/** The canonical command of a classification row's operation. */
function canonicalCommand(operation: string): string {
  const name = operation.slice(CLI_PREFIX.length);
  return catalog.findCommand(name)?.name ?? name;
}

/**
 * Every twin pair with a secret parameter, as `command|method`: a CLI row whose reason names a
 * runtime method that has a parameter the reach table marks secret (the relation
 * `read-command-twins.test.ts` computes).
 */
function secretTwinPairs(reach: readonly RpcParameterReach[]): string[] {
  const secretMethods = new Set(secretParameters(reach).map((key) => key.split(" ")[0]));
  const pairs = CLASSIFICATION_TABLE.filter((row) => row.operation.startsWith(CLI_PREFIX)).flatMap(
    (row) =>
      [...new Set(row.reason.match(DOTTED_NAME) ?? [])]
        .filter((name) => rpc.findMethod(name) !== undefined && secretMethods.has(name))
        .map((method) => `${canonicalCommand(row.operation)}|${method}`),
  );
  return [...new Set(pairs)];
}

/** Twin pairs that neither a flag row nor an exemption's commands account for. */
function findUnaccountedTwins(tables: SecretTables): string[] {
  const byFlag = tables.flags.flatMap((row) =>
    row.fills === undefined ? [] : [`${row.command}|${row.fills.method}`],
  );
  const byExemption = tables.exemptions.flatMap((row) =>
    row.commands.map((command) => `${command}|${row.method}`),
  );
  const accounted = new Set([...byFlag, ...byExemption]);
  return secretTwinPairs(tables.reach).filter((pair) => !accounted.has(pair));
}

/** Every command a flag row or an exemption names. */
function namedCommands(): string[] {
  const commands = [
    ...SECRET_FLAGS.map((row) => row.command),
    ...SECRETS_WITHOUT_FLAGS.flatMap((row) => row.commands),
  ];
  return [...new Set(commands)].sort();
}

/** A fake secret parameter on a real method that no table accounts for. */
const FAKE_SECRET: RpcParameterReach = {
  method: "browser.setCredentials",
  parameter: "FAKE-unmarked-parameter",
  kind: "secret",
  detail: "a fake parameter for this test",
  source: "src/fake.ts:1",
};

describe("SECRET_FLAGS and SECRETS_WITHOUT_FLAGS", () => {
  it("account for every parameter the reach table marks secret", () => {
    expect(secretParameters(PINNED.reach).length).toBeGreaterThan(0);

    expect(findUnaccountedParameters(PINNED)).toEqual([]);
  });

  it("fail on a secret parameter neither accounts for", () => {
    const tables = { ...PINNED, reach: [...PINNED.reach, FAKE_SECRET] };

    expect(findUnaccountedParameters(tables)).toEqual([
      "browser.setCredentials FAKE-unmarked-parameter",
    ]);
  });

  it("account for every twin pair whose method has a secret parameter", () => {
    expect(secretTwinPairs(PINNED.reach)).toContain("set credentials|browser.setCredentials");

    expect(findUnaccountedTwins(PINNED)).toEqual([]);
  });

  it("fail on a twin pair neither accounts for", () => {
    const flags = PINNED.flags.filter((row) => row.command !== "cookie set");

    expect(findUnaccountedTwins({ ...PINNED, flags })).toEqual(["cookie set|browser.cookie.set"]);
  });

  it("hold no parameter the reach table does not mark secret, and none twice", () => {
    const secret = new Set(secretParameters(PINNED.reach));

    const accounted = accountedParameters(PINNED);

    expect(accounted.filter((key) => !secret.has(key))).toEqual([]);
    expect(new Set(accounted).size).toBe(accounted.length);
  });

  it("name each exempted method once, with a reason and its source", () => {
    const methods = SECRETS_WITHOUT_FLAGS.map((row) => row.method);

    expect(new Set(methods).size).toBe(methods.length);
    for (const row of SECRETS_WITHOUT_FLAGS) {
      expect(row.reason, row.method).not.toBe("");
      expect(row.source, row.method).toMatch(/^src\//);
    }
  });
});

describe("SECRET_FLAGS", () => {
  it("has no flag a positional fills, so no word of an operation's name can carry a secret", () => {
    const catalog = getCliCatalog();

    const filled = SECRET_FLAGS.filter((row) =>
      (catalog.findCommand(row.command)?.positionals ?? []).includes(row.flag),
    ).map((row) => `${row.command} --${row.flag}`);

    expect(filled).toEqual([]);
  });

  it("names flags the pinned catalog's commands take, by canonical name", () => {
    for (const row of SECRET_FLAGS) {
      const command = catalog.findCommand(row.command);

      expect(command?.name, row.command).toBe(row.command);
      expect(
        command?.flags.map((flag) => flag.name),
        row.command,
      ).toContain(row.flag);
      expect(row.source, row.command).toMatch(/^src\/.+:\d/);
    }
  });

  it("lists each flag once", () => {
    const keys = SECRET_FLAGS.map((row) => `${row.command} --${row.flag}`);

    expect(new Set(keys).size).toBe(keys.length);
  });
});

describe("REVIEWED_COMMAND_FLAGS", () => {
  it("records every command a row names, and no other", () => {
    expect(Object.keys(REVIEWED_COMMAND_FLAGS).sort()).toEqual(namedCommands());
  });

  it("matches each command's flags in the pinned catalog", () => {
    for (const [name, flags] of Object.entries(REVIEWED_COMMAND_FLAGS)) {
      const command = catalog.findCommand(name);

      expect(command?.name, name).toBe(name);
      expect(command?.flags.map((flag) => flag.name).sort(), name).toEqual([...flags].sort());
    }
  });
});

describe("findSecretFlags", () => {
  it("gives a command's secret flags with the part of each value that is secret", () => {
    expect(findSecretFlags("account add")).toEqual(new Map([["answer", "after-first-equals"]]));
    expect(findSecretFlags("set credentials")).toEqual(new Map([["pass", "whole"]]));
  });

  it("gives none for a command without secret flags", () => {
    expect(findSecretFlags("worktree list").size).toBe(0);
  });
});
