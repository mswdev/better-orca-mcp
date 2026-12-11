/**
 * Output of the image smoke test. Every line passes through the shared strict redactor, which
 * also removes the run's own fake bearer token once it is registered.
 */
import { redactText } from "../../src/redaction.js";

/** A failed smoke check. Its message says what was expected; it never carries a secret. */
export class SmokeFailure extends Error {}

/**
 * Prints one line of output, redacted.
 *
 * @param line - The text to print.
 */
export function printLine(line: string): void {
  process.stdout.write(`${redactText(line)}\n`);
}

/**
 * Prints a section heading.
 *
 * @param title - The heading.
 */
export function printSection(title: string): void {
  printLine("");
  printLine(title);
}

/**
 * Runs one named check and prints its outcome. A failing check stops the run: its error is
 * rethrown after the cross is printed.
 *
 * @param name - What the check proves, as a sentence fragment.
 * @param run - The check; it may return a short detail to print after the name.
 * @throws The check's own error when it fails.
 */
export async function check(
  name: string,
  run: () => Promise<string | undefined> | string | undefined,
): Promise<void> {
  try {
    const detail = await run();
    printLine(`  ✓ ${name}${detail === undefined ? "" : ` (${detail})`}`);
  } catch (error) {
    printLine(`  ✗ ${name}`);
    throw error;
  }
}

/**
 * Fails the current check unless the condition holds.
 *
 * @param condition - What must be true.
 * @param message - What was expected, shown when it is not.
 * @throws SmokeFailure when the condition is false.
 */
export function expectThat(condition: boolean, message: string): void {
  if (!condition) {
    throw new SmokeFailure(message);
  }
}

/**
 * The last lines of a command's output, for a failure message.
 *
 * @param text - Captured output.
 * @param lineCount - How many trailing lines to keep.
 * @returns The trailing lines, indented.
 */
export function tailLines(text: string, lineCount: number): string {
  const lines = text.trimEnd().split("\n").slice(-lineCount);
  return lines.map((line) => `      ${line}`).join("\n");
}
