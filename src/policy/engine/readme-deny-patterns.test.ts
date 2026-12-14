import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { getRpcCatalog } from "../../catalog/_shared/rpc-catalog.js";
import { PENDING_RPC_METHODS } from "../../catalog/_shared/rpc-pending.js";
import { getCliCatalog } from "../../catalog/cli-catalog.js";
import type { OperationAddress } from "../../catalog/operation.js";
import { matchesDenyPattern, parseDenyPattern } from "./deny-patterns.js";

/**
 * The deny patterns the README gives operators, checked against both pinned catalogs: each
 * connected service's row must refuse every command and every runtime method that names it, and
 * every runtime-method pattern must match at least one method.
 */

const README = readFileSync(new URL("../../../README.md", import.meta.url), "utf8");

/** A connected service, as its README row names it, and the word its operations carry. */
const SERVICE_GROUPS: readonly { service: string; word: RegExp }[] = [
  { service: "Gmail", word: /gmail/i },
  { service: "Google Calendar", word: /calendar/i },
  { service: "Google Drive", word: /drive/i },
  { service: "Google Docs", word: /(^|[ .])docs/i },
  { service: "Google Sheets", word: /sheets/i },
  { service: "Google Contacts", word: /contacts/i },
  { service: "Slack", word: /slack/i },
  { service: "Linear", word: /linear/i },
  { service: "Jira", word: /jira/i },
  { service: "GitHub", word: /github/i },
  { service: "GitLab", word: /gitlab/i },
  { service: "Bitbucket", word: /bitbucket/i },
  { service: "Hosted reviews (pull and merge requests on any code host)", word: /hostedreview/i },
];

/** Backticked deny patterns in one piece of text. */
function patternsIn(text: string): string[] {
  return [...text.matchAll(/`((?:cli|rpc):[^`]+)`/g)].map((match) => match[1] ?? "");
}

/** The patterns of the README table row for one label, or none when it has no row. */
function rowPatterns(label: string): string[] {
  const row = README.split("\n").find((line) => line.trim().startsWith(`| ${label} |`));
  return row === undefined ? [] : patternsIn(row);
}

/** Every operation of both catalogs. */
const OPERATIONS: readonly OperationAddress[] = [
  ...getCliCatalog().commands.map((command) => ({ surface: "cli" as const, name: command.name })),
  ...getRpcCatalog().methods.map((method) => ({ surface: "rpc" as const, name: method.name })),
];

describe("the README's deny patterns", () => {
  it.each(SERVICE_GROUPS)("refuse every command and method of $service", ({ service, word }) => {
    const patterns = rowPatterns(service).map(parseDenyPattern);
    const named = OPERATIONS.filter((operation) => word.test(operation.name));

    const missed = named.filter((operation) => !matchesDenyPattern(patterns, operation));

    expect(patterns.map((pattern) => pattern.source.slice(0, 4)).sort()).toContain("rpc:");
    expect(named.some((operation) => operation.surface === "rpc")).toBe(true);
    expect(missed).toEqual([]);
  });

  it("in the README's tables each match at least one runtime method, so none is a typo", () => {
    const methods = OPERATIONS.filter((operation) => operation.surface === "rpc");
    const tableRows = README.split("\n").filter((line) => line.trim().startsWith("|"));
    const patterns = tableRows.flatMap(patternsIn).filter((source) => source.startsWith("rpc:"));

    const idle = patterns.filter(
      (source) => !methods.some((method) => matchesDenyPattern([parseDenyPattern(source)], method)),
    );

    expect(patterns.length).toBeGreaterThan(SERVICE_GROUPS.length);
    expect(idle).toEqual([]);
  });

  it("state that every runtime method at the pin has a class, and what a later release's get", () => {
    const total = getRpcCatalog().methods.length.toLocaleString("en-US");

    expect(PENDING_RPC_METHODS).toEqual([]);
    expect(README).toContain(
      `**Every one of the ${total} runtime methods at the pinned release has a class.**`,
    );
    expect(README).toContain(
      "A method a later Orca release adds has none until this server gives it one, so it runs only at the `full` tier over stdio and not at all over HTTP.",
    );
  });
});
