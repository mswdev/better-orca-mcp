import { isDeepStrictEqual } from "node:util";
import * as current from "../../redaction.js";
import * as develop from "./develop-redactor/redaction.js";

/**
 * Compares the redactor with a copy of the one before it (`develop-redactor/`, the redactor as it
 * was before its base64 runs were read without a per-word callback), which must give the same
 * output for every input: through `redactText`, `redactContentText`, `redactLines` and
 * `redactValue`, at both levels. Both keep their own registered secrets, so register in both.
 *
 * The current redactor also withholds a call with more rows than its row budget, or at the strict
 * level more characters than its character budget. A report can give it a small budget: then an
 * input over it, counted here by a separate naive count, must come back as the withheld stand-in
 * with the marker for the count it passed (either marker when it passed both), and every other
 * input as the copy's output.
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
  /** The budget given to the current redactor; the copy has none. */
  readonly budget: current.RedactionBudget;
  /** Calls whose input was over the budget, so the current redactor withheld it. */
  withheld: number;
}

/** How many differences a report keeps; one is enough to fail. */
const MAX_KEPT_DIFFERENCES = 20;

/** How many consecutive strings are also compared as rows and inside a value. */
const GROUP_SIZE = 8;

/**
 * An empty report to add comparisons to.
 *
 * @param budget - The budget to give the current redactor: its own by default.
 * @returns A report with nothing compared.
 */
export function emptyReport(budget = current.REDACTION_BUDGET): ComparisonReport {
  return {
    texts: 0,
    calls: 0,
    changed: { strict: 0, content: 0 },
    differences: [],
    budget,
    withheld: 0,
  };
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
  const size = { rows: sumOf(rows.map(naiveRowsOfText)), characters: sumOf(rows.map(lengthOf)) };
  for (const level of COMPARED_LEVELS) {
    const markers = markersFor(size, level, report);
    const mine = current.redactLines(rows, level, report.budget);
    const expected =
      markers.length === 0
        ? [develop.redactLines(rows, level)]
        : markers.map((marker) => withheldLines(rows.length, marker));
    const isSame = expected.some((candidate) => isDeepStrictEqual(mine, candidate));
    record(report, { api: "redactLines", level, input: rows, isSame });
  }
}

/**
 * Compares the redactors on one value, through `redactValue`, at both levels.
 *
 * @param value - Any JSON-like value.
 * @param report - The report to add to.
 */
export function compareValue(value: unknown, report: ComparisonReport): void {
  const size = { rows: naiveRowsOfValue(value), characters: naiveCharactersOfValue(value) };
  for (const level of COMPARED_LEVELS) {
    const markers = markersFor(size, level, report);
    const mine = current.redactValue(value, level, report.budget);
    const expected =
      markers.length === 0
        ? [develop.redactValue(value, level)]
        : markers.map((marker) => withheldLike(value, marker));
    const isSame = expected.some((candidate) => isDeepStrictEqual(mine, candidate));
    record(report, { api: "redactValue", level, input: value, isSame });
  }
}

/** Compares the redactors on one text alone, at both levels. */
function compareText(text: string, report: ComparisonReport): void {
  report.texts += 1;
  const size = { rows: naiveRowsOfText(text), characters: text.length };
  const outputs = {
    strict: [current.redactText(text, report.budget), develop.redactText(text)],
    content: [current.redactContentText(text, report.budget), develop.redactContentText(text)],
  };
  for (const level of COMPARED_LEVELS) {
    const [mine, theirs] = outputs[level];
    const markers = markersFor(size, level, report);
    const isSame = markers.length === 0 ? mine === theirs : markers.includes(mine);
    record(report, { api: "text", level, input: text, isSame });
    report.changed[level] += mine === text ? 0 : 1;
  }
}

/** The size of an input, counted the plain way. */
interface NaiveSize {
  readonly rows: number;
  readonly characters: number;
}

/**
 * The markers the current redactor may give an input at a level: none within the budget, the
 * marker of the one count it passed, or either when it passed both, since the redactor names the
 * one its walk reached first. Counts the call as withheld when there is one.
 */
function markersFor(size: NaiveSize, level: ComparedLevel, report: ComparisonReport): string[] {
  const markers: string[] = [];
  if (size.rows > report.budget.rows) {
    markers.push(current.WITHHELD);
  }
  if (level === "strict" && size.characters > report.budget.strictCharacters) {
    markers.push(current.WITHHELD_TOO_LONG);
  }
  report.withheld += markers.length === 0 ? 0 : 1;
  return markers;
}

/** A text's characters. */
function lengthOf(text: string): number {
  return text.length;
}

/** A value's characters, counted the plain way: the length of every string and key. */
function naiveCharactersOfValue(value: unknown): number {
  if (typeof value === "string") {
    return value.length;
  }
  if (Array.isArray(value)) {
    return sumOf(value.map(naiveCharactersOfValue));
  }
  if (value === null || typeof value !== "object") {
    return 0;
  }
  const entries = Object.entries(value);
  return sumOf(entries.map(([key, entry]) => key.length + naiveCharactersOfValue(entry)));
}

/** A text's rows, counted the plain way: its pieces between line feeds. */
function naiveRowsOfText(text: string): number {
  return text.split("\n").length;
}

/** A value's rows, counted the plain way: each string by its rows, everything else as one. */
function naiveRowsOfValue(value: unknown): number {
  if (typeof value === "string") {
    return naiveRowsOfText(value);
  }
  if (Array.isArray(value)) {
    return 1 + sumOf(value.map(naiveRowsOfValue));
  }
  if (value === null || typeof value !== "object") {
    return 1;
  }
  const entries = Object.entries(value);
  return 1 + sumOf(entries.map(([key, entry]) => naiveRowsOfText(key) + naiveRowsOfValue(entry)));
}

/** The sum of some counts. */
function sumOf(counts: readonly number[]): number {
  return counts.reduce((total, count) => total + count, 0);
}

/** What the current redactor must give for lines over its budget. */
function withheldLines(count: number, marker: string): string[] {
  return Array.from({ length: count }, (_unused, index) => (index === 0 ? marker : ""));
}

/** What the current redactor must give for a value over its budget, after the value's kind. */
function withheldLike(value: unknown, marker: string): unknown {
  if (Array.isArray(value)) {
    return [marker];
  }
  return value !== null && typeof value === "object" ? { withheld: marker } : marker;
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
