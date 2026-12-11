import { describe, expect, it } from "vitest";
import {
  findPreParserCommands,
  findRefusingCommands,
  PARSER_CALL,
  REFUSAL_SCAN_EXCEPTIONS,
} from "./local-only.js";
import type { OrcaHandlerGroup } from "./orca-modules.js";

const INDEX_TEXT = [
  "export async function main(argv) {",
  "  if (argv[0] === 'mcp' && argv[1] === 'stdio-bridge') { return }",
  "}",
  "if (argv[0] === 'mcp' && argv[1] === 'stdio-bridge') { void main(argv) }",
].join("\n");

const CLI_MAIN_TEXT = [
  "if (argv.length === 1 && (argv[0] === '--version' || argv[0] === '-v')) { return }",
  "if (argv[0] === 'agent-teams-tmux') { return }",
  "const parsed = parseArgs(argv)",
  "if (argv[0] === 'after-parser') { return }",
].join("\n");

describe("findPreParserCommands", () => {
  it("lists each command branched to before the parser, once", () => {
    const commands = findPreParserCommands([
      { file: "src/cli/index.ts", text: INDEX_TEXT },
      { file: "src/cli/cli-main.ts", text: CLI_MAIN_TEXT, parserCall: PARSER_CALL },
    ]);

    expect(commands).toEqual([
      { name: "mcp stdio-bridge", source: "src/cli/index.ts" },
      { name: "agent-teams-tmux", source: "src/cli/cli-main.ts" },
    ]);
  });

  it("fails when a file no longer branches to any command", () => {
    expect(() => findPreParserCommands([{ file: "src/cli/index.ts", text: "main()" }])).toThrow(
      /No pre-parser command found in src\/cli\/index.ts/,
    );
  });

  it("fails when the parser call it anchors on is gone", () => {
    const text = "if (argv[0] === 'claude-teams') {}";

    expect(() =>
      findPreParserCommands([{ file: "src/cli/cli-main.ts", text, parserCall: PARSER_CALL }]),
    ).toThrow(/no longer calls parseArgs/);
  });
});

/** A module that calls every refusal helper, so the scan's own anchors hold. */
const ALL_HELPERS_MODULE = [
  "import { rejectRemoteSelectionFlags } from '../dispatch/remote-selection-flag-rejection'",
  "import { resolveLocalPluginPath } from './plugin-cli-output'",
  "import { prepare } from './google'",
  "rejectRemoteSelectionFlags(flags, 'here')",
  "resolveLocalPluginPath(ctx, dir, 'create')",
  "prepare(ctx, 'orca google status')",
].join("\n");

const SKILL_SHARING_MODULE = [
  "function rejectForwardedSkillFilesystem(ctx, command) {}",
  "rejectForwardedSkillFilesystem(ctx, 'share')",
].join("\n");

const PAIR_MODULE = ["function requirePairingOwner(client) {}", "requirePairingOwner(client)"].join(
  "\n",
);

const GROUPS: readonly OrcaHandlerGroup[] = [
  { name: "all", keys: ["plugin create", "host name"], module: "src/cli/all.ts" },
  { name: "skills", keys: ["skills share"], module: "src/cli/skills/skill-sharing.ts" },
  { name: "pair", keys: ["pair revoke"], module: "src/cli/server/pair.ts" },
  { name: "terminal", keys: ["terminal send"], module: "src/cli/terminals/terminal.ts" },
];

const TEXTS: Readonly<Record<string, string>> = {
  "src/cli/all.ts": ALL_HELPERS_MODULE,
  "src/cli/skills/skill-sharing.ts": SKILL_SHARING_MODULE,
  "src/cli/server/pair.ts": PAIR_MODULE,
  // A local function named like a helper but not imported from it does not count.
  "src/cli/terminals/terminal.ts": "function prepare() {}\nprepare()",
};

describe("findRefusingCommands", () => {
  it("marks every command of a module that calls a refusal helper, less the exceptions", () => {
    const commands = findRefusingCommands(GROUPS, (path) => TEXTS[path]);

    expect(commands).toEqual(["pair revoke", "plugin create", "skills share"]);
    expect(REFUSAL_SCAN_EXCEPTIONS).toContain("host name");
  });

  it("fails when no module calls one of the helpers any more", () => {
    const texts: Readonly<Record<string, string>> = {
      ...TEXTS,
      "src/cli/server/pair.ts": "requirePairingOwner",
    };

    expect(() => findRefusingCommands(GROUPS, (path) => texts[path])).toThrow(
      /No handler module calls requirePairingOwner/,
    );
  });

  it("fails when an exception is no longer in a refusing module", () => {
    const groups = GROUPS.map((group) =>
      group.name === "all" ? { ...group, keys: ["plugin create"] } : group,
    );

    expect(() => findRefusingCommands(groups, (path) => TEXTS[path])).toThrow(
      /exceptions no longer apply: host name/,
    );
  });
});
