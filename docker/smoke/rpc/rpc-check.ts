/**
 * Phase 1 check that runtime methods work from the image's own bundle: the runtime-method
 * catalog and the bundled Orca client load in `dist/index.js`. A script in a one-off container
 * starts the server over stdio, describes `rpc:git.diff`, reads `orca://catalog/rpc` and calls
 * `rpc:status.get` on `local`, where no Orca runs, so the native backend must answer that it
 * cannot reach the target; the audit log must hold one decision and one outcome for that call.
 * The container has no network, so nothing reaches Orca.
 */
import { readFileSync } from "node:fs";
import { runOneOff } from "../image.js";
import { expectThat, tailLines } from "../report.js";
import type { SmokeRun } from "../resources.js";

const RPC_CALLS_URL = new URL("../in-container/rpc-calls.mjs", import.meta.url);
/** Starting the server and three answers take well under this. */
const RPC_CHECK_TIMEOUT_MS = 60_000;
/** Lines of a failed run's output shown in the failure message. */
const FAILURE_TAIL_LINES = 20;
/** The fewest runtime methods the catalog can list at the pin. */
const MIN_LISTED_METHODS = 1;
/** What the native backend answers for a local target with no Orca running. */
const UNREACHABLE = "target_unreachable";

/** What the in-container script reports. */
interface RpcCallsReport {
  readonly describedOperation?: string;
  readonly describedSchema?: string;
  readonly listedMethods?: number;
  readonly callError?: string;
  readonly callIsError?: boolean;
  readonly auditKinds?: readonly string[];
}

/**
 * Runs the runtime-method script in a one-off container and checks its report.
 *
 * @param run - The smoke run whose image is checked.
 * @returns What was seen, for the report line.
 * @throws SmokeFailure when an answer is not the expected one.
 */
export function checkRuntimeMethodsLoad(run: SmokeRun): string {
  const result = runOneOff(run, {
    entrypoint: "node",
    command: ["--input-type=module", "-"],
    input: readFileSync(RPC_CALLS_URL, "utf8"),
    timeoutMs: RPC_CHECK_TIMEOUT_MS,
  });
  const output = `${result.stdout}\n${result.stderr}`;
  expectThat(
    result.status === 0,
    `the script exited ${result.status}:\n${tailLines(output, FAILURE_TAIL_LINES)}`,
  );
  const report = JSON.parse(result.stdout.trim()) as RpcCallsReport;
  expectThat(
    report.describedOperation === "rpc:git.diff",
    `orca_describe gave ${report.describedOperation}`,
  );
  expectThat(report.describedSchema === "schema", "orca_describe gave no parameter schema");
  expectThat(
    (report.listedMethods ?? 0) >= MIN_LISTED_METHODS,
    "orca://catalog/rpc listed no method",
  );
  expectThat(
    report.callIsError === true && report.callError === UNREACHABLE,
    `rpc:status.get on local answered ${report.callError}, expected ${UNREACHABLE}`,
  );
  const kinds = report.auditKinds ?? [];
  expectThat(kinds.join(",") === "decision,outcome", `the audit log holds ${kinds.join(",")}`);
  return `described, ${report.listedMethods} methods listed, local call ${report.callError}, audited once`;
}
