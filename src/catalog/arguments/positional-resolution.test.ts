import { describe, expect, it } from "vitest";
import type { CliCommandEntry } from "../catalog-entry.js";
import { type CliCatalog, createCliCatalog, getCliCatalog } from "../cli-catalog.js";
import { findCommandPrefixes, resolveDispatchedCommand } from "./positional-resolution.js";

const catalog = getCliCatalog();

/** The canonical names of the commands found. */
function namesOf(words: readonly string[]): string[] {
  return findCommandPrefixes(words).map(({ command }) => command.name);
}

/**
 * The pinned catalog, except that `bot tools` takes any number of positionals and is registered
 * first: it swaps its place in Orca's spec order with the command that was.
 */
function catalogWithEarlierVariadicParent(): CliCatalog {
  const document = structuredClone(catalog.document);
  const { commands } = document.cli;
  const first = commands.reduce((earliest, command) =>
    command.order < earliest.order ? command : earliest,
  );
  const parent = commands.find((command) => command.name === "bot tools");
  if (parent === undefined) {
    throw new Error("the pinned catalog has no bot tools");
  }
  [first.order, parent.order] = [parent.order, first.order];
  Object.assign(parent, { positionals: ["words"], variadicPositional: true });
  return createCliCatalog(document);
}

/** The path words of a command and of each of its aliases. */
function pathsOf(command: CliCommandEntry): string[][] {
  return [command.name, ...command.aliases].map((path) => path.split(" "));
}

/** True when Orca's `normalizeCommandPositionals` considers the command at all. */
function takesPart(command: CliCommandEntry): boolean {
  return command.positionals.length > 0 || command.aliases.length > 0;
}

/**
 * Every pair where Orca's first-match rule could dispatch a shorter command than the longest known
 * prefix: a command Orca's normalization considers, one of whose paths is a proper prefix of
 * another command's name or alias, with the words between them within the positionals it takes.
 */
function shorterFirstMatches(): string[] {
  return catalog.commands.filter(takesPart).flatMap((shorter) =>
    pathsOf(shorter).flatMap((path) =>
      catalog.names.flatMap((name) => {
        const words = name.split(" ");
        const extra = words.length - path.length;
        const isProperPrefix = extra > 0 && path.every((word, index) => words[index] === word);
        const fits = shorter.variadicPositional || extra <= shorter.positionals.length;
        const isOther = catalog.findCommand(name)?.name !== shorter.name;
        return isProperPrefix && fits && isOther ? [`${path.join(" ")} < ${name}`] : [];
      }),
    ),
  );
}

describe("findCommandPrefixes", () => {
  it("finds every prefix that names a command, shortest first", () => {
    expect(namesOf(["serve", "service", "install"])).toEqual(["serve", "serve service install"]);
  });

  it("gives an alias's canonical command and the alias's length", () => {
    const prefixes = findCommandPrefixes(["account", "remove", "extra"]);

    expect(prefixes.map(({ command, pathLength }) => [command.name, pathLength])).toEqual([
      ["account rm", 2],
    ]);
  });

  it("finds nothing when no prefix names a command", () => {
    expect(findCommandPrefixes(["unknown-word", "serve"])).toEqual([]);
    expect(findCommandPrefixes([])).toEqual([]);
  });

  it("looks up no more prefixes than the catalog's longest name has words", () => {
    const lookups: string[] = [];
    const counting: CliCatalog = {
      ...catalog,
      findCommand: (path) => {
        lookups.push(path);
        return catalog.findCommand(path);
      },
    };
    const longest = Math.max(...catalog.names.map((name) => name.split(" ").length));

    findCommandPrefixes(["search", ...Array<string>(10_000).fill("a")], counting);
    findCommandPrefixes(["search", "a"], counting);

    expect(lookups).toHaveLength(longest + 2);
  });
});

describe("resolveDispatchedCommand", () => {
  it("is the longest prefix that names a command, with the words after it as positionals", () => {
    expect(resolveDispatchedCommand(["serve", "service", "install"])).toMatchObject({
      command: { name: "serve service install" },
      positionals: [],
    });
    expect(resolveDispatchedCommand(["bot", "tools", "connect", "github"])).toMatchObject({
      command: { name: "bot tools connect" },
      positionals: ["github"],
    });
  });

  it("follows Orca's spec order where a command registered first takes the words", () => {
    const earlier = catalogWithEarlierVariadicParent();

    const resolved = resolveDispatchedCommand(["bot", "tools", "connect", "github"], earlier);

    expect(resolved).toMatchObject({
      command: { name: "bot tools" },
      positionals: ["connect", "github"],
    });
  });

  it("names the command even where Orca would refuse the words left over", () => {
    expect(resolveDispatchedCommand(["serve", "unknown-word"])).toMatchObject({
      command: { name: "serve" },
      positionals: ["unknown-word"],
    });
  });

  it("is undefined when no prefix names a command", () => {
    expect(resolveDispatchedCommand(["unknown-word"])).toBeUndefined();
  });

  it("is Orca's first match at the pinned catalog, which is never shorter than the longest", () => {
    expect(shorterFirstMatches()).toEqual([]);
  });
});
