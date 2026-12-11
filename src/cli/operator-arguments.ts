import { parseArgs } from "node:util";

/** The options an operator command accepts. */
export interface OperatorOptions {
  /** `--name <name>`. */
  readonly name?: string;
  /** `--json`. */
  readonly json: boolean;
}

/** A command line the operator commands cannot read. The message never quotes the input. */
export class OperatorUsageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "OperatorUsageError";
  }
}

/** Every option any operator command takes; each command checks the ones it needs. */
const OPTION_SPECS = {
  name: { type: "string" },
  json: { type: "boolean", default: false },
} as const;

/**
 * Reads the options after an operator command's words.
 *
 * @param args - Arguments after the command words, such as `["--name", "build-server"]`.
 * @param allowed - The options this command accepts.
 * @returns The options.
 * @throws OperatorUsageError for an unknown option, a positional, or a missing value.
 *   Node's own parse error is dropped: it can quote what was typed.
 */
export function parseOperatorOptions(
  args: readonly string[],
  allowed: readonly (keyof OperatorOptions)[],
): OperatorOptions {
  let values: { name?: string; json?: boolean };
  try {
    values = parseArgs({ args: [...args], options: OPTION_SPECS, strict: true }).values;
  } catch {
    throw new OperatorUsageError("Unknown or malformed option.");
  }
  const given = Object.keys(values).filter((key) => key !== "json" || values.json === true);
  if (given.some((key) => !(allowed as readonly string[]).includes(key))) {
    throw new OperatorUsageError("This command does not take that option.");
  }
  return {
    json: values.json === true,
    ...(values.name === undefined ? {} : { name: values.name }),
  };
}

/**
 * Returns `--name`, which the command requires.
 *
 * @param options - Parsed options.
 * @returns The name.
 * @throws OperatorUsageError when `--name` is missing.
 */
export function requireName(options: OperatorOptions): string {
  if (options.name === undefined) {
    throw new OperatorUsageError("--name is required.");
  }
  return options.name;
}
