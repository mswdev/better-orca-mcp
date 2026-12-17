/**
 * The bump's report: Markdown for the pull request's body, and what a person reads after a dry run.
 * It starts with what must be done before merging, then gives each list in full. Text that comes
 * from Orca (operation names, file paths, a script's output) is only ever written inside code, so
 * nothing in it can mention a person or render as Markdown.
 */
import type { OrcaPin } from "../../src/config/orca-pin.js";
import type { CatalogChanges, SurfaceChanges } from "./regeneration/catalog-changes.js";
import type { VendorDrift } from "./regeneration/vendor-changes.js";
import type { TarballCheck } from "./release/tarballs.js";

/**
 * The most characters the report may have. GitHub refuses a pull request body over 65,536
 * characters; the rest is left for the workflow's own lines above the report.
 */
export const REPORT_CHARACTER_BUDGET = 60_000;
/** Characters of a commit SHA shown where the full SHA is given once already. */
const SHORT_SHA_LENGTH = 7;
/** Four spaces start a line of an indented code block. */
const CODE_INDENT = "    ";

/** How a step ended. */
export type StepStatus = "done" | "failed" | "not run";

/** One step of the regeneration. */
export interface StepReport {
  /** What the step does, in a few words. */
  readonly title: string;
  /** The command a person runs to do the same. */
  readonly command: string;
  readonly status: StepStatus;
  /** The end of its output, machine paths replaced; shown when it failed. */
  readonly output: string;
  /** True for a step run only to inform this report; its output is never committed. */
  readonly reportOnly: boolean;
}

/** Whether the vendored bundle's bytes change, and what says so. */
export interface BundleReport {
  readonly status: "changed" | "unchanged" | "unknown";
  /** `candidate` when only a build with the new hashes recorded in the copy got that far. */
  readonly source: "regenerated" | "candidate" | undefined;
}

/** The catalog changes, and whether they come from the preview. */
export interface CatalogReport {
  readonly changes: CatalogChanges;
  readonly fromPreview: boolean;
}

/** Everything the report says. */
export interface ReportInput {
  readonly from: OrcaPin;
  readonly to: OrcaPin;
  readonly tarballs: readonly TarballCheck[];
  readonly steps: readonly StepReport[];
  /** Undefined when neither the catalog script nor the preview could build the new catalogs. */
  readonly catalog: CatalogReport | undefined;
  /** Undefined when Orca's source at the new commit could not be fetched. */
  readonly vendor: VendorDrift | undefined;
  readonly bundle: BundleReport;
}

/** Every line ending CommonMark recognises: a lone carriage return ends a line too. */
const LINE_ENDING = /\r\n|\r|\n/;
/** Control characters; a tab is kept where text keeps its lines. */
const CONTROL_CHARACTERS = /\p{Cc}/gu;

/**
 * Text as inline code. A backtick inside would end the span early, so it becomes a quote mark, and
 * line endings and other control characters become spaces.
 *
 * @param text - The text.
 * @returns The code span.
 */
export function code(text: string): string {
  return `\`${text.replaceAll("`", "'").replaceAll(CONTROL_CHARACTERS, " ")}\``;
}

/**
 * Text as an indented code block, preceded and followed by a blank line. Every line, at every
 * line ending CommonMark recognises, is indented, and control characters other than tabs are
 * dropped, so no line can leave the block and render as Markdown.
 *
 * @param text - The text.
 * @returns The block.
 */
export function codeBlock(text: string): string {
  const lines = text === "" ? ["(no output)"] : text.split(LINE_ENDING);
  const clean = (line: string) =>
    line.replaceAll(CONTROL_CHARACTERS, (character) => (character === "\t" ? character : ""));
  return `\n${lines.map((line) => `${CODE_INDENT}${clean(line)}`).join("\n")}\n`;
}

/** Text that is safe in a table cell: no column break, no line ending, no control character. */
function cell(text: string): string {
  return text.replaceAll("|", "\\|").replaceAll(CONTROL_CHARACTERS, " ");
}

/** Inline code in a table cell; GitHub's tables read `\|` inside code as a plain bar. */
function codeCell(text: string): string {
  return cell(code(text));
}

/**
 * "the" and a noun for one, or "each of the", the count and the plural for more.
 *
 * @param count - How many; at least one.
 * @param noun - The singular noun, possibly with words before it.
 * @returns Such as `the changed declaration` or `each of the 29 changed watched Orca files`.
 */
export function eachOf(count: number, noun: string): string {
  return count === 1 ? `the ${noun}` : `each of the ${counted(count, noun)}`;
}

/**
 * A count and a noun, the noun made plural with an `s` unless the count is one.
 *
 * @param count - How many.
 * @param noun - The singular noun, possibly with words before it.
 * @returns Such as `1 changed declaration` or `29 changed watched Orca files`.
 */
export function counted(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}

/** A bulleted list of code spans, or a line saying there are none. */
function codeList(items: readonly string[]): string {
  return items.length === 0 ? "None." : items.map((item) => `- ${code(item)}`).join("\n");
}

/**
 * Builds the report.
 *
 * @param input - What the bump found.
 * @param budget - The most characters; the report is cut at a line, with a note, past it.
 * @returns The Markdown.
 */
export function buildReport(input: ReportInput, budget = REPORT_CHARACTER_BUDGET): string {
  const sections = [
    `# Orca ${input.from.tag} → ${input.to.tag}`,
    `This moves ${code("orca-pin.json")} from Orca ${input.from.tag} (${code(shortSha(input.from))}) to ${input.to.tag} (${code(shortSha(input.to))}).`,
    beforeMerging(input),
    pinSection(input),
    stepsSection(input.steps),
    operationsSection(input.catalog),
    watchedSection(input.vendor),
    declarationsSection(input.vendor),
    bundleSection(input.bundle),
    listsSection(input.catalog),
  ];
  const text = `${sections.filter((section) => section !== "").join("\n\n")}\n`;
  return fitToBudget(text, { budget, tag: input.to.tag });
}

/** A pin's commit, shortened. */
function shortSha(pin: OrcaPin): string {
  return pin.commit.slice(0, SHORT_SHA_LENGTH);
}

/** The checklist a person works through before merging. */
function beforeMerging(input: ReportInput): string {
  const items = [
    ...classificationItems(input.catalog),
    ...vendorItems(input.vendor),
    ...input.steps
      .filter((step) => step.status === "failed" && !step.reportOnly)
      .map(
        (step) =>
          `Fix what ${code(step.command)} failed on (below), then run it and commit what it writes.`,
      ),
    `See ${code("npm test")}, ${code("npm run vendor:check")}, ${code("npm run catalog:check")} and CI pass.`,
  ];
  return `## Before merging\n\n${items.map((item) => `- [ ] ${item}`).join("\n")}`;
}

/** The checklist items about classification. */
function classificationItems(catalog: CatalogReport | undefined): string[] {
  if (catalog === undefined) {
    return [
      "Classify every operation the new release leaves unclassified. The catalogs could not be built, so this report cannot list them: the classification tests do, once the catalogs are regenerated.",
    ];
  }
  const { unclassified, staleRows } = catalog.changes;
  const items: string[] = [];
  if (unclassified.length > 0) {
    items.push(
      `Classify the ${counted(unclassified.length, "unclassified operation")} listed below: ${code("cli:")} rows go in ${code("src/catalog/classification/")}, ${code("rpc:")} rows in ${code("src/catalog/rpc-classification/")}.`,
    );
  }
  if (staleRows.length > 0) {
    items.push(
      `Remove the ${counted(staleRows.length, "classification row")} for operations Orca no longer has.`,
    );
  }
  return items;
}

/** The checklist items about the vendored entries. */
function vendorItems(vendor: VendorDrift | undefined): string[] {
  const items: string[] = [];
  if (vendor !== undefined && vendor.watched.length > 0) {
    items.push(
      `Compare ${eachOf(vendor.watched.length, "changed watched Orca file")} below with the file that depends on it, then record its new hash in ${code("scripts/vendor-orca-client/entries.json")}.`,
    );
  }
  if (vendor !== undefined && vendor.declarations.length > 0) {
    items.push(
      `Compare ${eachOf(vendor.declarations.length, "changed declaration")} below with ${code("scripts/vendor-orca-client/orca-client.d.ts")}, then record its new fingerprint in ${code("entries.json")}.`,
    );
  }
  return items;
}

/** The old and new pin, side by side, and how each checksum was confirmed. */
function pinSection(input: ReportInput): string {
  const { from, to } = input;
  const rows = [
    `| | ${from.tag} | ${to.tag} |`,
    "| --- | --- | --- |",
    `| Commit | ${codeCell(from.commit)} | ${codeCell(to.commit)} |`,
    ...input.tarballs.map(
      (tarball) =>
        `| ${codeCell(tarball.file)} | ${codeCell(from.serverTarballs[tarball.architecture].sha256)} | ${codeCell(tarball.sha256)} |`,
    ),
  ];
  const confirmations = input.tarballs.map(
    (tarball) => `- ${code(tarball.file)}: ${confirmation(tarball)}`,
  );
  return `## Pin\n\n${rows.join("\n")}\n\nEach new checksum was computed from the downloaded tarball, then compared with what the release publishes:\n\n${confirmations.join("\n")}`;
}

/** How one tarball's checksum was confirmed. */
function confirmation(tarball: TarballCheck): string {
  if (tarball.confirmedBy.length === 0) {
    return "the release publishes no checksum for it, so the computed one is unconfirmed.";
  }
  return `matches the release's ${tarball.confirmedBy.join(" and the ")}.`;
}

/** Each step's result, then the output of each that failed. */
function stepsSection(steps: readonly StepReport[]): string {
  const rows = steps.map(
    (step) => `| ${cell(step.title)} | ${codeCell(step.command)} | ${step.status} |`,
  );
  const failures = steps
    .filter((step) => step.status === "failed")
    .map((step) => `### ${step.title} (${code(step.command)}): failed\n${codeBlock(step.output)}`);
  const table = ["| Step | Command | Result |", "| --- | --- | --- |", ...rows].join("\n");
  return [`## Scripts\n\n${table}`, ...failures].join("\n\n");
}

/** The operation counts, then every unclassified operation and every stale row. */
function operationsSection(catalog: CatalogReport | undefined): string {
  if (catalog === undefined) {
    return "## Operations\n\nThe new catalogs could not be built, so the operations Orca added, removed or changed are not known yet (see Scripts).";
  }
  const { changes } = catalog;
  const source = catalog.fromPreview
    ? `These lists come from a preview of the new catalogs built without the reviewed-clients check that refused (see Scripts). The catalogs in this pull request stay as they were until ${code("npm run catalog")} writes them.\n\n`
    : "";
  return [
    `## Operations\n\n${source}${countsTable(changes)}`,
    `### Unclassified operations (${changes.unclassified.length})\n\n${codeList(changes.unclassified)}`,
    `### Classification rows for operations Orca no longer has (${changes.staleRows.length})\n\n${codeList(changes.staleRows)}`,
  ].join("\n\n");
}

/** One row of counts per surface, and the reordered entries left out of the lists. */
function countsTable(changes: CatalogChanges): string {
  const row = (label: string, surface: SurfaceChanges) =>
    `| ${label} | ${surface.before} | ${surface.after} | ${surface.added.length} | ${surface.removed.length} | ${surface.changed.length} |`;
  const reordered = changes.cli.reorderedOnly + changes.rpc.reorderedOnly;
  return [
    "| | Before | After | Added | Removed | Changed |",
    "| --- | --- | --- | --- | --- | --- |",
    row("CLI commands", changes.cli),
    row("Runtime methods", changes.rpc),
    "",
    `Another ${reordered} entries differ only in their place in Orca's registration order; they are not counted as changed or listed.`,
  ].join("\n");
}

/** Every watched Orca file that changed, with its dependent and note. */
function watchedSection(vendor: VendorDrift | undefined): string {
  if (vendor === undefined) {
    return "";
  }
  const rows = vendor.watched.map((change) => {
    const gone = change.current === undefined ? " (gone)" : "";
    return `| ${codeCell(change.module)}${gone} | ${codeCell(change.dependent)} | ${cell(change.note)} |`;
  });
  const table = ["| Orca file | Depends on it | What it takes |", "| --- | --- | --- |", ...rows];
  const body = rows.length === 0 ? "None." : table.join("\n");
  return `## Watched Orca files that changed (${rows.length})\n\n${body}`;
}

/** Every fingerprinted declaration that changed or is gone. */
function declarationsSection(vendor: VendorDrift | undefined): string {
  if (vendor === undefined) {
    return "";
  }
  const rows = vendor.declarations.map((change) => {
    const state =
      change.problem === undefined ? "changed" : `unreadable: ${codeCell(change.problem)}`;
    return `| ${codeCell(change.module)} | ${codeCell(change.name)} | ${state} |`;
  });
  const table = ["| Orca file | Declaration | State |", "| --- | --- | --- |", ...rows];
  const body = rows.length === 0 ? "None." : table.join("\n");
  return `## Declarations the facade mirrors that changed (${rows.length})\n\n${body}`;
}

/** Whether the vendored bundle's bytes change. */
function bundleSection(bundle: BundleReport): string {
  const heading = "## Vendored client\n\n";
  if (bundle.status === "unknown") {
    return `${heading}Unknown: no build of the vendored client at the new release finished (see Scripts).`;
  }
  const verdict =
    bundle.status === "changed"
      ? "The bundle's bytes change."
      : "The bundle's bytes do not change.";
  const caveat =
    bundle.source === "candidate"
      ? " This comes from a candidate build in the bump's temporary copy, with every new hash and fingerprint recorded there only; the vendored directory in this pull request is unchanged."
      : "";
  return `${heading}${verdict}${caveat}`;
}

/** Every added, removed and changed operation. */
function listsSection(catalog: CatalogReport | undefined): string {
  if (catalog === undefined) {
    return "";
  }
  return [
    "## Added, removed and changed operations",
    ...surfaceLists("CLI commands", catalog.changes.cli),
    ...surfaceLists("Runtime methods", catalog.changes.rpc),
  ].join("\n\n");
}

/** The three lists of one surface. */
function surfaceLists(label: string, surface: SurfaceChanges): string[] {
  const changed = surface.changed.map(
    (change) => `- ${code(change.name)}: ${change.fields.join(", ")}`,
  );
  return [
    `### ${label} added (${surface.added.length})\n\n${codeList(surface.added)}`,
    `### ${label} removed (${surface.removed.length})\n\n${codeList(surface.removed)}`,
    `### ${label} changed (${surface.changed.length})\n\n${changed.length === 0 ? "None." : changed.join("\n")}`,
  ];
}

/** What {@link fitToBudget} needs. */
interface Budget {
  readonly budget: number;
  /** The release, for the command that prints the whole report. */
  readonly tag: string;
}

/**
 * Cuts a report that is over budget at the last line break that leaves room for a note saying
 * where the whole report is.
 *
 * @param text - The report.
 * @param limits - The budget and the release.
 * @returns The report, whole or cut.
 */
export function fitToBudget(text: string, limits: Budget): string {
  if (text.length <= limits.budget) {
    return text;
  }
  const note = `\n\n**The report was cut here to fit a pull request's body.** The workflow run's artifact has it whole, and ${code(`npm run orca-drift -- --dry-run --release ${limits.tag}`)} prints it.\n`;
  const cut = text.lastIndexOf("\n", limits.budget - note.length);
  return `${text.slice(0, Math.max(cut, 0))}${note}`;
}
