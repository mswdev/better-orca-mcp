import { isDeepStrictEqual } from "node:util";
import * as current from "../../redaction.js";
import * as develop from "./develop-redactor/redaction.js";

/**
 * Compares the redactor with a copy of the one before it (`develop-redactor/`, the redactor as it
 * was before its base64 runs were read without a per-word callback), which must give the same
 * output for every input: through `redactText`, `redactContentText`, `redactLines` and
 * `redactValue`, at both levels. Both keep their own registered secrets, so register in both.
 */

/** A redaction level: the same names in both redactors. */
export type ComparedLevel = "strict" | "content";

/** Both levels, strict first. */
export const COMPARED_LEVELS: readonly ComparedLevel[] = ["strict", "content"];

/** One input on which the two redactors differ. */
export interface RedactorDifference {
  readonly api: string;
  readonly level: ComparedLevel;
  readonly input: unknown;
}

/** What a comparison saw. */
export interface ComparisonReport {
  /** Strings compared one at a time. */
  texts: number;
  /** Calls made to each redactor. */
  calls: number;
  /** Strings each level changed, which shows the inputs reach its rules. */
  readonly changed: Record<ComparedLevel, number>;
  /** The first differences found, at most {@link MAX_KEPT_DIFFERENCES}. */
  readonly differences: RedactorDifference[];
}

/** How many differences a report keeps; one is enough to fail. */
const MAX_KEPT_DIFFERENCES = 20;

/** How many consecutive strings are also compared as rows and inside a value. */
const GROUP_SIZE = 8;

/**
 * An empty report to add comparisons to.
 *
 * @returns A report with nothing compared.
 */
export function emptyReport(): ComparisonReport {
  return { texts: 0, calls: 0, changed: { strict: 0, content: 0 }, differences: [] };
}

/**
 * Registers the same literal secrets in both redactors.
 *
 * @param values - Fake secrets, 12 characters or more.
 */
export function registerSecretsInBoth(values: readonly string[]): void {
  current.registerSecretValues(values);
  develop.registerSecretValues(values);
}

/** Forgets every registered secret in both redactors. */
export function clearSecretsInBoth(): void {
  current.clearSecretValues();
  develop.clearSecretValues();
}

/**
 * Compares the redactors on each text alone, and on each group of {@link GROUP_SIZE}
 * consecutive texts as rows and inside a value.
 *
 * @param texts - The inputs.
 * @param report - The report to add to.
 * @returns The same report.
 */
export function compareOnTexts(
  texts: readonly string[],
  report: ComparisonReport,
): ComparisonReport {
  compareEachText(texts, report);
  for (let start = 0; start < texts.length; start += GROUP_SIZE) {
    const group = texts.slice(start, start + GROUP_SIZE);
    compareRows(group, report);
    compareValue(valueHolding(group), report);
  }
  return report;
}

/**
 * Compares the redactors on each text alone, at both levels, and counts what each level changed.
 *
 * @param texts - The inputs.
 * @param report - The report to add to.
 * @returns The same report.
 */
export function compareEachText(
  texts: readonly string[],
  report: ComparisonReport,
): ComparisonReport {
  for (const text of texts) {
    compareText(text, report);
  }
  return report;
}

/**
 * Compares the redactors on one list of rows, through `redactLines`, at both levels.
 *
 * @param rows - The rows.
 * @param report - The report to add to.
 */
export function compareRows(rows: readonly string[], report: ComparisonReport): void {
  for (const level of COMPARED_LEVELS) {
    record(report, {
      api: "redactLines",
      level,
      input: rows,
      isSame: isDeepStrictEqual(current.redactLines(rows, level), develop.redactLines(rows, level)),
    });
  }
}

/**
 * Compares the redactors on one value, through `redactValue`, at both levels.
 *
 * @param value - Any JSON-like value.
 * @param report - The report to add to.
 */
export function compareValue(value: unknown, report: ComparisonReport): void {
  for (const level of COMPARED_LEVELS) {
    record(report, {
      api: "redactValue",
      level,
      input: value,
      isSame: isDeepStrictEqual(
        current.redactValue(value, level),
        develop.redactValue(value, level),
      ),
    });
  }
}

/** Compares the redactors on one text alone, at both levels. */
function compareText(text: string, report: ComparisonReport): void {
  report.texts += 1;
  const outputs = {
    strict: [current.redactText(text), develop.redactText(text)],
    content: [current.redactContentText(text), develop.redactContentText(text)],
  };
  for (const level of COMPARED_LEVELS) {
    const [mine, theirs] = outputs[level];
    record(report, { api: "text", level, input: text, isSame: mine === theirs });
    report.changed[level] += mine === text ? 0 : 1;
  }
}

/** A value that holds a group of texts the ways a result does: alone, as rows, under keys. */
function valueHolding(group: readonly string[]): unknown {
  return {
    text: group[0],
    rows: group,
    nested: { note: group[1] ?? "", pageToken: group[2] ?? "", items: [group[3] ?? "", 1, null] },
  };
}

/** Counts one comparison and keeps it when the outputs differ. */
function record(
  report: ComparisonReport,
  outcome: RedactorDifference & { readonly isSame: boolean },
): void {
  report.calls += 1;
  if (!outcome.isSame && report.differences.length < MAX_KEPT_DIFFERENCES) {
    report.differences.push({ api: outcome.api, level: outcome.level, input: outcome.input });
  }
}
