import { describe, expect, it } from "vitest";
import { MAX_SEARCH_LIMIT } from "../../catalog/search/command-search.js";
import type { JsonObject, JsonValue } from "../../sandbox/json-data.js";
import { readRunArguments, readSearchOptions } from "./call-arguments.js";

describe("readRunArguments", () => {
  it("reads no arguments as no positionals and no flags", () => {
    expect(readRunArguments(undefined)).toEqual({ positionals: [], flags: {} });
  });

  it("reads positionals and every kind of flag value", () => {
    const args = {
      positionals: ["one", "two"],
      flags: { json: true, repo: "r", label: ["a", "b"] },
    };

    expect(readRunArguments(args)).toEqual(args);
  });

  it("reads a positional with one dash in front as a positional, as Orca does", () => {
    expect(readRunArguments({ positionals: ["-1"] })?.positionals).toEqual(["-1"]);
  });

  it("passes a target selection flag through for the gate to refuse", () => {
    expect(readRunArguments({ flags: { environment: "elsewhere" } })?.flags).toEqual({
      environment: "elsewhere",
    });
  });

  it.each<[string, JsonValue]>([
    ["a string", "worktree"],
    ["an array", ["one"]],
    ["an unknown key", { positionals: [], env: {} }],
    ["a positional that is not a string", { positionals: [1] }],
    ["a flag set to false", { flags: { json: false } }],
    ["a flag set to a number", { flags: { limit: 5 } }],
    ["a flag with dashes in front", { flags: { "--json": true } }],
    ["a flag name with a capital letter", { flags: { Environment: "x" } }],
    ["a flag name that starts with a digit", { flags: { "2fa": true } }],
    ["a positional Orca would read as a flag", { positionals: ["--environment=x"] }],
    ["a flag named __proto__", JSON.parse('{"flags":{"__proto__":"x"}}')],
    ["an empty flag name", { flags: { "": true } }],
  ])("refuses %s", (_case, args) => {
    expect(readRunArguments(args)).toBeUndefined();
  });
});

describe("readSearchOptions", () => {
  it("reads no options as none", () => {
    expect(readSearchOptions(undefined)).toEqual({});
  });

  it("reads every option", () => {
    const options = { limit: MAX_SEARCH_LIMIT, includeHidden: true, includeRefused: false };

    expect(readSearchOptions(options)).toEqual(options);
  });

  it.each<JsonObject>([
    { limit: 0 },
    { limit: MAX_SEARCH_LIMIT + 1 },
    { limit: 1.5 },
    { includeHidden: "yes" },
    { catalog: "other" },
  ])("refuses %j", (options) => {
    expect(readSearchOptions(options)).toBeUndefined();
  });
});
