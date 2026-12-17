import { afterEach, describe, expect, it } from "vitest";
import { clearSecretValues } from "../../redaction.js";
import {
  buildPagingWorld,
  CLIENT_A,
  CLIENT_B,
  type PageOutput,
  pageText,
  readEveryPage,
} from "../../test-support/answers/paging-world.js";
import { errorOf } from "../../test-support/gate/tool-client.js";

/**
 * The three defects a security review found in the backend's page store, as tests: each failed
 * when the run tools handed out the backend's own cursors, and each passes now. They call the
 * tools as two clients through the real gate and both real backends.
 */

/** A read whose answer takes several pages at the world's output limit. */
const READ = { target: "harness", operation: "cli:worktree list" };
/** A secret value the call itself sends; the gate removes it from that call's answer. */
const CALL_SECRET = "sentinel-call-secret-9f3a1c";

/** An answer of `count` ordinary records, about 80 characters each. */
function records(count: number): { worktrees: Array<Record<string, string>> } {
  return {
    worktrees: Array.from({ length: count }, (_, index) => ({
      path: `/path/to/repo/worktree-${index}`,
      branch: `feature/branch-${index}`,
    })),
  };
}

afterEach(() => clearSecretValues());

describe("defect 1: a remainder is bound to the client that asked", () => {
  it("refuses another client's read of the cursor as an unknown cursor", async () => {
    const world = buildPagingWorld();
    world.cli.answer({ result: records(100) });
    const first = await world.call(CLIENT_A, "orca_run_read", READ);
    const { nextCursor } = first.structuredContent as unknown as PageOutput;

    const stolen = await world.call(CLIENT_B, "orca_run_page", { ...READ, cursor: nextCursor });

    expect(nextCursor).toEqual(expect.any(String));
    expect(errorOf(stolen)).toMatchObject({ code: "invalid_arguments" });
    expect(String(errorOf(stolen).message)).toMatch(/unknown or has expired/);
  });
});

describe("defect 2: a remainder has passed everything the first page passed", () => {
  it("never holds the secret value the call sent, past the first page", async () => {
    const world = buildPagingWorld();
    const answer = { ...records(60), echoed: { pass: "x", note: `set to ${CALL_SECRET}` } };
    world.cli.answer({ result: answer });
    const write = {
      target: "harness",
      operation: "cli:set credentials",
      flags: { user: "u", pass: CALL_SECRET },
    };
    const first = await world.call(CLIENT_A, "orca_run_write", write);

    const pages = await readEveryPage(world, CLIENT_A, first.structuredContent as never);

    expect(pages.length).toBeGreaterThan(1);
    expect(pages.map(pageText).join("")).not.toContain(CALL_SECRET);
  });
});

describe("defect 3: a wrong owner's read uses up nothing", () => {
  it("leaves the owner's remainder readable after another client presented its cursor", async () => {
    const world = buildPagingWorld();
    world.cli.answer({ result: records(100) });
    const first = await world.call(CLIENT_A, "orca_run_read", READ);
    const { nextCursor } = first.structuredContent as unknown as PageOutput;
    await world.call(CLIENT_B, "orca_run_page", { ...READ, cursor: nextCursor });

    const owned = await world.call(CLIENT_A, "orca_run_page", { ...READ, cursor: nextCursor });

    expect(owned.isError).toBeUndefined();
    expect(owned.structuredContent).toMatchObject({ target: "harness" });
  });
});
