/**
 * Two runtime methods build a GitHub API address from a caller's string, and Orca does not check
 * the string's shape there (at the pinned commit):
 *
 * - `github.prFileContents` joins `path` and `oldPath` into `repos/<owner>/<repo>/contents/<path>`
 *   and keeps `.` and `..` segments
 *   (`src/main/github/pull-requests/files/pull-request-file-contents.ts:22-24,51`);
 * - `github.workItemByOwnerRepo` with a `host` skips Orca's owner and repository check and puts
 *   both into the address unencoded
 *   (`src/main/github/repositories/github-work-item-link-repository.ts:20-23`,
 *   `src/main/github/client/fetch/work-item-preview.ts:187,194,200`).
 *
 * This server refuses such values at its gate in every tier. These tests send one of each on the
 * paired target at `observe` and show the gate's refusal, one audited denial for each, and no
 * allowed or outcome record: nothing reached Orca. The repository selector names no repository the
 * harness has, so Orca could not have acted even had a call got through.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { assertInsideRunner, HARNESS_ENVIRONMENT_NAME } from "../../test-support/orca-cli.js";
import {
  actedOperations,
  callTool,
  refusedOperations,
  startToolServer,
  type ToolServer,
} from "../../test-support/server/tool-server.js";

/** A repository selector no harness repository answers to. */
const NO_SUCH_REPO = "id:no-such-repository";
/** The gate's refusal of a parameter value. */
const GATE_REFUSAL = { code: "policy_denied", reason: "arguments_refused" };

/** One call of a method whose value the gate refuses by its shape. */
interface ShapeCase {
  readonly method: string;
  readonly parameter: string;
  readonly params: Record<string, unknown>;
}

const CASES: readonly ShapeCase[] = [
  {
    method: "github.prFileContents",
    parameter: "path",
    params: {
      repo: NO_SUCH_REPO,
      prNumber: 1,
      path: "../../../../user/emails",
      status: "added",
      headSha: "0000000",
      baseSha: "0000000",
    },
  },
  {
    method: "github.workItemByOwnerRepo",
    parameter: "ownerRepo",
    params: {
      repo: NO_SUCH_REPO,
      owner: "x",
      ownerRepo: "../../user?",
      host: "github.com",
      number: 1,
      type: "pr",
      preview: true,
    },
  },
];

beforeAll(() => assertInsideRunner());

describe("values of the wrong shape on the paired target, over HTTP at the observe tier", () => {
  let server: ToolServer;

  beforeAll(async () => {
    server = await startToolServer("http", "observe");
  });

  afterAll(async () => {
    await server?.close();
  });

  it.each(CASES)("refuses $method's $parameter before anything is sent", async (shape) => {
    const operation = `rpc:${shape.method}`;
    const input = { target: HARNESS_ENVIRONMENT_NAME, operation, params: shape.params };

    const result = await callTool(server.client, "orca_run_read", input);

    expect(result.isError).toBe(true);
    expect(result.error).toMatchObject(GATE_REFUSAL);
    expect(String(result.error.message)).toContain(`\`${shape.parameter}\` is refused`);
    expect(refusedOperations(server.dataPath).filter((name) => name === operation)).toEqual([
      operation,
    ]);
    expect(actedOperations(server.dataPath)).not.toContain(operation);
  });
});
