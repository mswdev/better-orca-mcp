/**
 * Runs on the host: what the image suite checks from outside the product containers, where the
 * runner cannot look. Each check returns a short detail to print, or fails with a message that
 * names what was wrong and never quotes a secret.
 */
import { setTimeout as delay } from "node:timers/promises";
import { dockerOutput } from "../../docker/smoke/docker-cli.js";
import { expectThat } from "../../docker/smoke/report.js";
import { hasEveryOutcome } from "../../src/test-support/server/server-process.js";
import type { HarnessCompose } from "./harness-compose.js";

/** The product services, as compose names them. */
export const PRODUCT_SERVICES = ["product", "product-observe", "product-message"] as const;
/** One product service. */
export type ProductService = (typeof PRODUCT_SERVICES)[number];

/** The image's fixed non-root user and group. */
const SERVER_USER_ID = "10001";
const SERVER_OWNER = `${SERVER_USER_ID}:${SERVER_USER_ID}`;
/** What `find -printf '%m'` prints for each kind of entry under /data. */
const EXPECTED_MODES: ReadonlyMap<string, string> = new Map([
  ["d", "700"],
  ["f", "600"],
]);
const AUDIT_LOG_PATH = "/data/audit/audit.log";
/** How long to wait for the audit log's queued outcomes, and how often to read it meanwhile. */
const AUDIT_SETTLE_TIMEOUT_MS = 10_000;
const AUDIT_SETTLE_STEP_MS = 100;

/** One entry under /data, as `find -printf '%m %U:%G %y %P'` prints it. */
interface DataEntry {
  readonly mode: string;
  readonly owner: string;
  readonly type: string;
  readonly path: string;
}

/** The fields of an audit record the suite checks. */
interface AuditLine {
  readonly event?: string;
  readonly callId?: string;
  readonly tool?: string;
  readonly origin?: string;
  readonly operation?: string;
  readonly decision?: string;
  readonly client?: { readonly scheme?: string };
}

/** What one product's audit log must and must not hold. */
export interface AuditExpectation {
  /** Tool and resource names that must have made calls. */
  readonly callers: readonly string[];
  /**
   * Operations the gate must never have allowed or run, such as a refused send. Their refusal may
   * be recorded as a denial (the gate audits a tool's refused pre-check); nothing else may be.
   */
  readonly forbiddenOperations: readonly string[];
  /** Operations the suite ran exactly once: each must have one allowed decision and one outcome. */
  readonly ranOnce?: readonly string[];
}

/**
 * Docker reports the container healthy, and the image's own probe passes when run by hand.
 *
 * @param compose - The harness project.
 * @param service - The product service.
 * @returns A detail line.
 */
export function checkHealthy(compose: HarnessCompose, service: ProductService): string {
  const container = compose.output(["ps", "--quiet", service]);
  const status = dockerOutput(["inspect", "--format", "{{.State.Health.Status}}", container]);
  expectThat(status === "healthy", `${service}: Docker reports its health as ${status}`);
  const probe = compose.run(["exec", "-T", service, "node", "/app/healthcheck.mjs"]);
  expectThat(probe.status === 0, `${service}: the health probe exited with ${probe.status}`);
  return "Docker reports healthy; the probe exits 0";
}

/**
 * The server runs as the non-root user, and everything under /data is that user's own, with
 * directories 0700 and files 0600.
 *
 * @param compose - The harness project.
 * @param service - The product service.
 * @returns A detail line with the counts.
 */
export function checkDataFiles(compose: HarnessCompose, service: ProductService): string {
  const userId = compose.output(["exec", "-T", service, "id", "-u"]);
  expectThat(userId === SERVER_USER_ID, `${service}: the server runs as user ${userId}`);
  const listing = compose.output([
    "exec",
    "-T",
    service,
    "find",
    "/data",
    "-printf",
    "%m %U:%G %y %P\\n",
  ]);
  const entries = listing.split("\n").map(parseDataEntry);
  const wrong = entries.filter(
    (entry) => entry.owner !== SERVER_OWNER || entry.mode !== EXPECTED_MODES.get(entry.type),
  );
  const described = wrong.map(
    (entry) => `${entry.mode} ${entry.owner} ${entry.type} /data/${entry.path}`,
  );
  expectThat(
    wrong.length === 0,
    `${service}: entries under /data with another mode or owner: ${described.join(", ")}`,
  );
  const files = entries.filter((entry) => entry.type === "f").length;
  expectThat(files > 0, `${service}: /data holds no files after pairing and serving`);
  return `${entries.length - files} directories 0700 and ${files} files 0600, all ${SERVER_OWNER}`;
}

/**
 * The product's audit log, read inside its container.
 *
 * @param compose - The harness project.
 * @param service - The product service.
 * @returns The log's text.
 */
function readAuditLog(compose: HarnessCompose, service: ProductService): string {
  return compose.output(["exec", "-T", service, "cat", AUDIT_LOG_PATH]);
}

/**
 * The product's audit log, read inside its container once every call it shows as allowed has its
 * outcome there too: the server queues a call's outcome, which can reach the file after the call's
 * result reached the client. When the wait runs out, the last read is returned for
 * {@link checkAuditLog} to report.
 *
 * @param compose - The harness project.
 * @param service - The product service.
 * @returns The log's text.
 */
export async function readSettledAuditLog(
  compose: HarnessCompose,
  service: ProductService,
): Promise<string> {
  const deadline = Date.now() + AUDIT_SETTLE_TIMEOUT_MS;
  let text = readAuditLog(compose, service);
  while (!hasEveryOutcome(parseAuditLines(text)) && Date.now() < deadline) {
    await delay(AUDIT_SETTLE_STEP_MS);
    text = readAuditLog(compose, service);
  }
  return text;
}

/**
 * Every gated call has one decision line and at most one outcome line, made by a bearer-token
 * client from a tool, a resource or a script, and every expected tool or resource made calls.
 *
 * @param text - The audit log.
 * @param expected - The callers that must appear and the operations that must not.
 * @returns A detail line with the counts.
 */
export function checkAuditLog(text: string, expected: AuditExpectation): string {
  const records = parseAuditLines(text);
  const callCount = checkEachCallShape(records);
  expectThat(
    records.every(isBearerClientRecord),
    "a record not made by a bearer client's tool, resource or script",
  );
  checkExpectedRecords(records, expected);
  return `${records.length} records for ${callCount} calls, each one decision and at most one outcome`;
}

/** Every call has one decision and at most one outcome; returns how many calls there were. */
function checkEachCallShape(records: readonly AuditLine[]): number {
  const eventsByCall = new Map<string, string[]>();
  for (const record of records) {
    const events = eventsByCall.get(record.callId ?? "") ?? [];
    eventsByCall.set(record.callId ?? "", [...events, record.event ?? ""]);
  }
  const malformed = [...eventsByCall.values()].filter((events) => !isDecisionThenOutcome(events));
  expectThat(
    malformed.length === 0,
    `${malformed.length} calls without one decision and at most one outcome`,
  );
  return eventsByCall.size;
}

/** The expected callers made calls, refused operations never ran, and once-run ones ran once. */
function checkExpectedRecords(records: readonly AuditLine[], expected: AuditExpectation): void {
  const callers = new Set(records.map((record) => record.tool));
  const missing = expected.callers.filter((caller) => !callers.has(caller));
  expectThat(missing.length === 0, `no audit records for ${missing.join(", ")}`);
  const forbidden = records.filter(
    (record) => expected.forbiddenOperations.includes(record.operation ?? "") && !isDenial(record),
  );
  expectThat(
    forbidden.length === 0,
    `${forbidden.length} audit records that allowed or ran a refused operation`,
  );
  for (const operation of expected.ranOnce ?? []) {
    checkRanOnce(records, operation);
  }
}

/** One operation was decided once, allowed, and ran once: one decision and one outcome. */
function checkRanOnce(records: readonly AuditLine[], operation: string): void {
  const lines = records.filter((record) => record.operation === operation);
  const shape = lines.map((record) => `${record.event}:${record.decision ?? ""}`).join(",");
  expectThat(
    shape === "decision:allowed,outcome:" && lines[0]?.callId === lines[1]?.callId,
    `${operation}: the audit log holds ${shape || "nothing"}, not one allowed decision and one outcome`,
  );
}

/** The records of an audit log's text. */
function parseAuditLines(text: string): AuditLine[] {
  return text
    .split("\n")
    .filter((line) => line !== "")
    .map((line) => JSON.parse(line) as AuditLine);
}

/** True for the record of a denial: the gate refused, so nothing ran. */
function isDenial(record: AuditLine): boolean {
  return record.event === "decision" && record.decision === "denied";
}

/** One `find -printf` line. */
function parseDataEntry(line: string): DataEntry {
  const [mode = "", owner = "", type = "", ...path] = line.split(" ");
  return { mode, owner, type, path: path.join(" ") };
}

/** `decision`, or `decision` then `outcome`. */
function isDecisionThenOutcome(events: readonly string[]): boolean {
  return events[0] === "decision" && events.length <= 2 && (events[1] ?? "outcome") === "outcome";
}

/**
 * Made by a bearer-token client, from a tool, a resource, or a script `orca_execute` ran (the
 * sandbox is the origin of a script's calls, and only that tool runs scripts).
 */
function isBearerClientRecord(record: AuditLine): boolean {
  const fromToolOrResource = record.origin === "tool" || record.origin === "resource";
  const fromScript = record.origin === "sandbox" && record.tool === "orca_execute";
  return (
    record.client?.scheme === "bearer" &&
    (fromToolOrResource || fromScript) &&
    typeof record.tool === "string"
  );
}
