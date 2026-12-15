import { isOrcaBackendError } from "../backend/errors.js";
import { redactText } from "../redaction.js";
import { doctor } from "./doctor-command.js";
import { grantsList, grantsRevoke, oauthUnlock } from "./oauth-commands.js";
import { OperatorUsageError } from "./operator-arguments.js";
import {
  EXIT_FAILURE,
  EXIT_USAGE,
  type OperatorDependencies,
  type TextSink,
} from "./operator-context.js";
import { pairAdd, pairList, pairRemove } from "./pair-commands.js";
import { PairingCodeInputError } from "./pairing-code-input.js";
import { printable } from "./terminal-text.js";

/** One operator command: its words, and what runs it. */
interface OperatorCommand {
  readonly words: readonly string[];
  readonly run: (args: readonly string[], dependencies: OperatorDependencies) => Promise<number>;
}

const COMMANDS: readonly OperatorCommand[] = [
  { words: ["pair", "add"], run: pairAdd },
  { words: ["pair", "list"], run: pairList },
  { words: ["pair", "remove"], run: pairRemove },
  { words: ["doctor"], run: doctor },
  { words: ["grants", "list"], run: grantsList },
  { words: ["grants", "revoke"], run: grantsRevoke },
  { words: ["oauth", "unlock"], run: oauthUnlock },
];

/** The first words of every operator command. */
const COMMAND_ROOTS: ReadonlySet<string> = new Set(
  COMMANDS.flatMap((command) => command.words.slice(0, 1)),
);

const USAGE = [
  "Usage:",
  "  better-orca-mcp pair add --name <name>   (reads the pairing code from standard input)",
  "  better-orca-mcp pair list [--json]",
  "  better-orca-mcp pair remove --name <name>",
  "  better-orca-mcp doctor [--json]",
  "  better-orca-mcp grants list [--json]",
  "  better-orca-mcp grants revoke <grant-id> | --all",
  "  better-orca-mcp oauth unlock   (clears the sign-in lock and the count of wrong passwords)",
].join("\n");

/**
 * Tells the entry point whether the command line is an operator command rather than a server
 * start.
 *
 * @param argv - Arguments after the program name.
 * @returns True when the first argument is `pair`, `doctor`, `grants` or `oauth`.
 */
export function isOperatorCommand(argv: readonly string[]): boolean {
  return COMMAND_ROOTS.has(argv[0] ?? "");
}

/**
 * Runs an operator command and reports any failure on standard error. Never throws.
 *
 * @param argv - Arguments after the program name, such as `["pair", "list", "--json"]`.
 * @param dependencies - Streams, the pairing store, the registry, the backend and the OAuth store.
 * @returns The exit code: 0 on success, 1 on failure or an unhealthy target, 2 on a usage error.
 * @example process.exitCode = await runOperatorCommand(process.argv.slice(2), dependencies);
 */
export async function runOperatorCommand(
  argv: readonly string[],
  dependencies: OperatorDependencies,
): Promise<number> {
  const command = COMMANDS.find((candidate) =>
    candidate.words.every((word, index) => argv[index] === word),
  );
  if (command === undefined) {
    dependencies.stderr.write(`${USAGE}\n`);
    return EXIT_USAGE;
  }
  try {
    return await command.run(argv.slice(command.words.length), dependencies);
  } catch (error) {
    return reportFailure(error, dependencies.stderr);
  }
}

/**
 * Writes the target's own explanation, when Orca gave one, marked as the target's words. This is
 * the operator's own terminal, so the explanation is shown; it is redacted and escaped like the rest.
 */
function writeOrcaMessage(orcaMessage: string | undefined, stderr: TextSink): void {
  if (orcaMessage !== undefined) {
    stderr.write(`the target's Orca says: ${printable(redactText(orcaMessage))}\n`);
  }
}

/** Writes a failure without echoing input or secrets, and picks the exit code. */
function reportFailure(error: unknown, stderr: TextSink): number {
  if (error instanceof OperatorUsageError || error instanceof PairingCodeInputError) {
    stderr.write(`error: ${error.message}\n${USAGE}\n`);
    return EXIT_USAGE;
  }
  if (isOrcaBackendError(error)) {
    stderr.write(`error: ${error.code}: ${printable(redactText(error.message))}\n`);
    writeOrcaMessage(error.orcaMessage, stderr);
    return EXIT_FAILURE;
  }
  stderr.write("error: internal: The command failed.\n");
  return EXIT_FAILURE;
}
