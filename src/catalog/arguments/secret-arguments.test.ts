import { describe, expect, it } from "vitest";
import type { CliCommandEntry } from "../catalog-entry.js";
import { type CliCatalog, getCliCatalog } from "../cli-catalog.js";
import type { CatalogCliArguments } from "./argument-validation.js";
import { findSecretArgumentValues, maskSecretArguments } from "./secret-arguments.js";

const MARKER = "[M]";
const PASS = "FAKE-pass-value";

const catalog = getCliCatalog();

/** The arguments of a call. */
function args(
  flags: CatalogCliArguments["flags"],
  positionals: readonly string[] = [],
): CatalogCliArguments {
  return { positionals, flags };
}

/** The pinned catalog, except that one command takes the positionals given. */
function catalogWithPositionals(name: string, positionals: readonly string[]): CliCatalog {
  const command = catalog.findCommand(name) as CliCommandEntry;
  return {
    ...catalog,
    findCommand: (path) =>
      path === name ? { ...command, positionals: [...positionals] } : catalog.findCommand(path),
  };
}

describe("maskSecretArguments", () => {
  it.each([
    ["set credentials", "pass"],
    ["cookie set", "value"],
    ["storage local set", "value"],
    ["storage session set", "value"],
    ["set headers", "headers"],
    ["bot tools connect", "finish"],
  ])("replaces %s --%s and keeps the other flags", (command, flag) => {
    const call = args({ [flag]: PASS, worktree: "id:wt-1" });

    const masked = maskSecretArguments({ command, args: call }, MARKER);

    expect(masked).toEqual(args({ [flag]: MARKER, worktree: "id:wt-1" }));
  });

  it("replaces every value of a repeated flag, and leaves a bare switch", () => {
    const repeated = args({ pass: [PASS, "FAKE-pass-second"] });
    const bare = args({ pass: true });

    const maskedRepeated = maskSecretArguments({ command: "set credentials", args: repeated }, "M");
    const maskedBare = maskSecretArguments({ command: "set credentials", args: bare }, "M");

    expect(maskedRepeated.flags).toEqual({ pass: ["M", "M"] });
    expect(maskedBare.flags).toEqual({ pass: true });
  });

  it("keeps an answer's key and replaces what follows its first =", () => {
    const call = args({ agent: "opencode", answer: ["api-key=FAKE-a=b", "FAKE-no-key"] });

    const masked = maskSecretArguments({ command: "account add", args: call }, MARKER);

    expect(masked.flags).toEqual({ agent: "opencode", answer: ["api-key=[M]", "[M]"] });
  });

  it("reads a positional --name=value of a secret flag as Orca would", () => {
    const call = args({}, ["--pass=FAKE-pass=value", "--user=ann", "--pass"]);

    const masked = maskSecretArguments({ command: "set credentials", args: call }, MARKER);

    expect(masked.positionals).toEqual(["--pass=[M]", "--user=ann", "--pass"]);
  });

  it("replaces the positional a bare secret flag would take, unless it is a flag", () => {
    const taken = args({}, ["--pass", PASS]);
    const notTaken = args({}, ["--pass", "--user=ann"]);

    const maskedTaken = maskSecretArguments({ command: "set credentials", args: taken }, "M");
    const maskedNotTaken = maskSecretArguments({ command: "set credentials", args: notTaken }, "M");

    expect(maskedTaken.positionals).toEqual(["--pass", "M"]);
    expect(maskedNotTaken.positionals).toEqual(["--pass", "--user=ann"]);
  });

  it("takes the secret flags of the command the positionals extend the operation into", () => {
    const call = args({ pass: PASS }, ["credentials"]);

    const masked = maskSecretArguments({ command: "set", args: call }, MARKER);

    expect(masked).toEqual(args({ pass: MARKER }, ["credentials"]));
  });

  it("reads past positionals Orca reads as flags when it extends the operation", () => {
    const call = args({}, ["--pass", PASS, "credentials"]);

    const masked = maskSecretArguments({ command: "set", args: call }, MARKER);

    expect(masked.positionals).toEqual(["--pass", MARKER, "credentials"]);
  });

  it("replaces a positional that fills a secret flag by its place", () => {
    const fake = catalogWithPositionals("cookie set", ["name", "value"]);
    const call = args({}, ["session", PASS]);

    const masked = maskSecretArguments({ command: "cookie set", args: call }, MARKER, fake);

    expect(masked.positionals).toEqual(["session", MARKER]);
  });

  it("reads no more command words than the catalog's longest command has", () => {
    const lookups: string[] = [];
    const counting: CliCatalog = {
      ...catalog,
      findCommand: (path) => {
        lookups.push(path);
        return catalog.findCommand(path);
      },
    };
    const longest = Math.max(...catalog.names.map((name) => name.split(" ").length));
    const call = args({ pass: PASS }, ["credentials", ...Array<string>(10_000).fill("a")]);

    const masked = maskSecretArguments({ command: "set", args: call }, MARKER, counting);

    expect(masked.flags).toEqual({ pass: MARKER });
    expect(lookups.length).toBeLessThanOrEqual(2 * longest);
  });

  it("leaves the arguments of a command without secret flags as they are", () => {
    const call = args({ pass: PASS, value: PASS }, ["--pass", PASS]);

    const masked = maskSecretArguments({ command: "worktree list", args: call }, MARKER);

    expect(masked).toBe(call);
  });

  it("leaves an unknown command's arguments as they are", () => {
    const call = args({ pass: PASS });

    expect(maskSecretArguments({ command: "no such command", args: call }, MARKER)).toBe(call);
  });

  it("reads the longest known prefix of the name as the command, as Orca dispatches it", () => {
    const call = args({ bot: "b-1", finish: PASS }, [`--finish=${PASS}`]);

    const masked = maskSecretArguments({ command: "bot tools connect github", args: call }, MARKER);

    expect(masked).toEqual(args({ bot: "b-1", finish: MARKER }, ["--finish=[M]"]));
  });

  it("counts the name's other words before the positionals when they fill flags by place", () => {
    const fake = catalogWithPositionals("cookie set", ["name", "value"]);
    const call = args({}, [PASS]);

    const masked = maskSecretArguments({ command: "cookie set session", args: call }, MARKER, fake);

    expect(masked.positionals).toEqual([MARKER]);
  });

  it("leaves a name with no known prefix as it is", () => {
    const call = args({ finish: PASS }, ["--finish", PASS]);

    const masked = maskSecretArguments({ command: "nosuch tools connect", args: call }, MARKER);

    expect(masked).toBe(call);
  });

  it("keeps a flag named like an object property an own field", () => {
    const flags = JSON.parse(`{"__proto__":"x","pass":"${PASS}"}`) as CatalogCliArguments["flags"];

    const masked = maskSecretArguments({ command: "set credentials", args: args(flags) }, MARKER);

    expect(Object.keys(masked.flags)).toEqual(["__proto__", "pass"]);
    expect(masked.flags.pass).toBe(MARKER);
  });

  it("does not modify the arguments it reads", () => {
    const call = args({ pass: [PASS] }, ["--pass", PASS]);

    maskSecretArguments({ command: "set credentials", args: call }, MARKER);

    expect(call).toEqual(args({ pass: [PASS] }, ["--pass", PASS]));
  });
});

describe("findSecretArgumentValues", () => {
  it("lists the values of a command a prefix of the name is", () => {
    const call = args({ finish: PASS });

    const values = findSecretArgumentValues({ command: "bot tools connect github", args: call });

    expect(values).toEqual([PASS]);
  });

  it("lists every secret part, positionals first, then flags in order", () => {
    const call = args({ user: "ann", pass: ["FAKE-one", "FAKE-two"] }, ["--pass=FAKE-three"]);

    const values = findSecretArgumentValues({ command: "set credentials", args: call });

    expect(values).toEqual(["FAKE-three", "FAKE-one", "FAKE-two"]);
  });

  it("lists only an answer's value, empty ones included", () => {
    const call = args({ answer: ["api-key=FAKE-answer", "empty="] });

    const values = findSecretArgumentValues({ command: "account add", args: call });

    expect(values).toEqual(["FAKE-answer", ""]);
  });

  it("lists none for a command without secret flags", () => {
    const call = args({ value: PASS });

    expect(findSecretArgumentValues({ command: "fill", args: call })).toEqual([]);
  });
});
