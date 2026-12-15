import { describe, expect, it } from "vitest";
import { getCliCatalog } from "../../../catalog/cli-catalog.js";
import { createLocalTarget } from "../../../fleet/target.js";
import { isOrcaBackendError } from "../../errors.js";
import type { CliArgs, CliFlags } from "../../request.js";
import { type ActsOnThisMachine, type CliCall, planCliCall } from "./call-plan.js";
import { dispatchedCommandOf, REFUSED_COMMANDS } from "./refused-commands.js";

/** `pair` and `serve` act on this machine, so only the local target can reach this table. */
const LOCAL = createLocalTarget();
/** Nothing acts on this machine here: on the local target that changes no routing refusal. */
const ACTS_NOWHERE: ActsOnThisMachine = () => false;
const catalog = getCliCatalog();

/** A call on the local target. */
function call(name: string, args: Partial<CliArgs> = {}): CliCall {
  return {
    target: LOCAL,
    operation: { surface: "cli", name },
    args: { kind: "cli", positionals: [], flags: {}, ...args },
  };
}

/** The message planning refuses with, or undefined when the call is planned. */
function refusalOf(planned: CliCall): string | undefined {
  try {
    planCliCall(planned, ACTS_NOWHERE);
    return undefined;
  } catch (error) {
    return isOrcaBackendError(error) ? error.message : "unexpected";
  }
}

/** The message the table refuses one command with. */
function messageOf(command: string): string | undefined {
  return REFUSED_COMMANDS.find((row) => row.command === command)?.message;
}

/** The commands at the pin under one of the refused commands, such as `serve service install`. */
function commandsUnder(command: string): string[] {
  return catalog.commands
    .map((entry) => entry.name)
    .filter((name) => name.startsWith(`${command} `));
}

describe("REFUSED_COMMANDS", () => {
  it("refuses each command with no arguments, with its own message", () => {
    const refusals = REFUSED_COMMANDS.map((row) => refusalOf(call(row.command)));

    expect(refusals).toEqual(REFUSED_COMMANDS.map((row) => expect.stringContaining(row.message)));
  });

  it("refuses serve with every flag it takes, --no-pairing included", () => {
    const flags = catalog.findCommand("serve")?.flags ?? [];

    const allowed = flags.filter((flag) => {
      const value: CliFlags = { [flag.name]: flag.takesValue ? "x" : true };
      return refusalOf(call("serve", { flags: value })) === undefined;
    });

    expect(flags.map((flag) => flag.name)).toContain("no-pairing");
    expect(flags.map((flag) => flag.name)).toContain("reclaim-stale-lock");
    expect(allowed).toEqual([]);
  });

  it("leaves every serve and pair subcommand at the pin to its own rows, named or reached by positionals", () => {
    const longer = [...commandsUnder("serve"), ...commandsUnder("pair")];

    const refused = longer.filter((name) => {
      const [first = "", ...rest] = name.split(" ");
      const named = refusalOf(call(name));
      const throughPositionals = refusalOf(call(first, { positionals: rest }));
      return named !== undefined || throughPositionals !== undefined;
    });

    expect(longer).toEqual(
      expect.arrayContaining(["serve service install", "serve service status", "pair devices"]),
    );
    expect(refused).toEqual([]);
  });

  it("refuses a command Orca would still dispatch: reached through positionals or followed by a word that names none", () => {
    const approve = refusalOf(call("orchestration", { positionals: ["approve"] }));
    const serve = refusalOf(call("serve", { positionals: ["unknown-word"] }));
    const pair = refusalOf(call("pair", { positionals: ["unknown-word"] }));

    expect(approve).toContain(messageOf("orchestration approve"));
    expect(serve).toContain(messageOf("serve"));
    expect(pair).toContain(messageOf("pair"));
  });

  it("leaves orchestration deny, which still runs", () => {
    expect(refusalOf(call("orchestration deny"))).toBeUndefined();
  });
});

describe("dispatchedCommandOf", () => {
  it("is the longest candidate the catalog has, or none", () => {
    expect(dispatchedCommandOf(["serve", "serve service", "serve service install"])).toBe(
      "serve service install",
    );
    expect(dispatchedCommandOf(["serve", "serve unknown-word"])).toBe("serve");
    expect(dispatchedCommandOf(["unknown-word"])).toBeUndefined();
  });
});
