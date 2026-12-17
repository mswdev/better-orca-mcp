import { afterEach, describe, expect, it } from "vitest";
import { clearSecretValues, registerSecretValues } from "../../redaction.js";
import {
  buildPagingWorld,
  CLIENT_A,
  oauthClient,
  outputOf,
  type PageOutput,
  type PagingClient,
  type PagingWorld,
  pageText,
  readEveryPage,
} from "../../test-support/answers/paging-world.js";
import { errorOf } from "../../test-support/gate/tool-client.js";
import { resultBytes, toolResult } from "../_shared/tool-result.js";

/**
 * A long answer from either run tool, over either backend, as pages: through the real gate and
 * both real backends, by a real client. The pages join back to exactly the text a whole answer
 * would show, and reading them runs nothing in Orca and asks no one.
 */

/** As large as the output limit goes: the oracle sees every answer whole. */
const WHOLE_LIMIT_BYTES = 16 * 1024 * 1024;
/** Text that is hard to cut: four-byte, two-byte and escaped characters, quotes and backslashes. */
const AWKWARD = 'añ😀"\\\n\t€ <\u0001> 𝄞';
/** Half of a surrogate pair with no other half: a character cut in two. */
const LONE_SURROGATE = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/;
/** A cursor this server would accept, that it never gave. */
const FORGED_CURSOR = "0".repeat(32);

/** One call each test makes: which tool, and its arguments. */
interface PagedCall {
  readonly label: string;
  readonly tool: "orca_run_read" | "orca_run_write";
  readonly args: Readonly<Record<string, unknown>>;
}

/** A read and a write on each surface. */
const CALLS: readonly PagedCall[] = [
  {
    label: "a cli: read",
    tool: "orca_run_read",
    args: { target: "harness", operation: "cli:worktree list" },
  },
  {
    label: "an rpc: read",
    tool: "orca_run_read",
    args: { target: "harness", operation: "rpc:files.list", params: { worktree: "id:wt-1" } },
  },
  {
    label: "a cli: write",
    tool: "orca_run_write",
    args: {
      target: "harness",
      operation: "cli:set credentials",
      flags: { user: "someone", pass: "call-secret-value-1" },
    },
  },
  {
    label: "an rpc: write",
    tool: "orca_run_write",
    args: {
      target: "harness",
      operation: "rpc:browser.setCredentials",
      params: { user: "someone", pass: "call-secret-value-2" },
    },
  },
];

/** An answer of `count` records holding awkward text. */
function awkwardAnswer(count: number): { rows: Array<Record<string, string>> } {
  return { rows: Array.from({ length: count }, (_, index) => ({ id: `${index}`, text: AWKWARD })) };
}

/** Makes the world answer a call's operation with this result, on its surface. */
function answerWith(world: PagingWorld, call: PagedCall, result: unknown): void {
  if (String(call.args.operation).startsWith("rpc:")) {
    world.answerRpc(result);
    return;
  }
  world.cli.answer({ result });
}

/** Calls once, as a client, and returns the output. */
async function firstPage(
  world: PagingWorld,
  call: PagedCall,
  client: PagingClient = CLIENT_A,
): Promise<PageOutput> {
  return outputOf(await world.call(client, call.tool, call.args));
}

/** What the call shows when nothing is paged: the whole answer's JSON text. */
async function wholeText(call: PagedCall, answer: unknown): Promise<string> {
  const world = buildPagingWorld({ outputLimitBytes: WHOLE_LIMIT_BYTES });
  answerWith(world, call, answer);
  const output = await firstPage(world, call);
  expect(output.truncated).toBeUndefined();
  return JSON.stringify(output.untrusted);
}

/** The calls the backends made, besides the native backend's status checks. */
function backendCalls(world: PagingWorld): number {
  const rpc = world.rpc.requests.filter((request) => request.method !== "status.get");
  return world.cli.invocations.length + rpc.length;
}

/** Waits out the check phases in which a call's run gives back its live answer's holding. */
async function afterLiveAnswersRelease(): Promise<void> {
  for (let phase = 0; phase < 3; phase += 1) {
    await new Promise((resolve) => setImmediate(resolve));
  }
}

afterEach(() => clearSecretValues());

describe.each(CALLS)("$label, paged", (call) => {
  it("joins back to exactly what a whole answer shows, and calls Orca once", async () => {
    const answer = awkwardAnswer(40);
    const oracle = await wholeText(call, answer);
    const world = buildPagingWorld();
    answerWith(world, call, answer);

    const pages = await readEveryPage(world, CLIENT_A, await firstPage(world, call));

    expect(pages.length).toBeGreaterThan(2);
    expect(pages.map(pageText).join("")).toBe(oracle);
    expect(backendCalls(world)).toBe(1);
  });

  it("fits every page in the output limit, cuts no character, and ends with an unmarked page", async () => {
    const world = buildPagingWorld();
    answerWith(world, call, awkwardAnswer(40));

    const pages = await readEveryPage(world, CLIENT_A, await firstPage(world, call));

    for (const page of pages) {
      expect(resultBytes(toolResult({ ...page }))).toBeLessThanOrEqual(1024);
      expect(pageText(page).length).toBeGreaterThan(0);
      expect(pageText(page)).not.toMatch(LONE_SURROGATE);
    }
    for (const page of pages.slice(0, -1)) {
      expect(page).toMatchObject({
        truncated: true,
        nextCursor: expect.stringMatching(/^[0-9a-f]{32}$/),
      });
    }
    expect(pages.at(-1)).not.toHaveProperty("truncated");
    expect(pages.at(-1)).not.toHaveProperty("nextCursor");
  });

  it("gives each cursor one page: read again, it is unknown", async () => {
    const world = buildPagingWorld();
    answerWith(world, call, awkwardAnswer(40));
    const first = await firstPage(world, call);
    const page = { target: first.target, operation: first.operation, cursor: first.nextCursor };
    await world.call(CLIENT_A, "orca_run_page", page);

    const again = await world.call(CLIENT_A, "orca_run_page", page);

    expect(errorOf(again)).toMatchObject({
      code: "invalid_arguments",
      message: "The cursor is unknown or has expired.",
    });
  });

  it("holds the rest against the answer budget until the last page is read", async () => {
    const world = buildPagingWorld();
    answerWith(world, call, awkwardAnswer(40));
    const before = world.budget.heldCharacters;

    const first = await firstPage(world, call);
    await afterLiveAnswersRelease();
    const kept = { held: world.budget.heldCharacters - before, bytes: world.pages.bytes };
    await readEveryPage(world, CLIENT_A, first);

    expect(kept.bytes).toBeGreaterThan(0);
    expect(kept.held).toBe(kept.bytes);
    expect(world.budget.heldCharacters).toBe(before);
    expect(world.pages.size).toBe(0);
  });
});

describe("a page that is not empty", () => {
  it("always shows at least one character, so reading ends, even for text that escapes long", async () => {
    const world = buildPagingWorld();
    world.cli.answer({ result: { rows: "\u0001".repeat(3000) } });

    const pages = await readEveryPage(
      world,
      CLIENT_A,
      await firstPage(world, CALLS[0] as PagedCall),
    );

    expect(pages.every((page) => pageText(page).length > 0)).toBe(true);
    expect(pages.map(pageText).join("")).toBe(JSON.stringify({ rows: "\u0001".repeat(3000) }));
  });
});

describe("a client with no identity", () => {
  it("gets the first page, marked, and no cursor: nothing is kept for it", async () => {
    const world = buildPagingWorld();
    world.cli.answer({ result: awkwardAnswer(40) });
    const anonymous: PagingClient = {
      auth: { scheme: "none", clientId: "unauthenticated", tier: "full" },
      mode: "http",
    };

    const first = await firstPage(world, CALLS[0] as PagedCall, anonymous);

    expect(first.truncated).toBe(true);
    expect(first).not.toHaveProperty("nextCursor");
    expect(world.pages.size).toBe(0);
  });
});

describe("a confirmed destructive call's later pages", () => {
  it("run nothing in Orca and ask no one again", async () => {
    const world = buildPagingWorld({ policy: { tier: "full-confirm" } });
    world.cli.answer({ result: awkwardAnswer(40) });
    const prompts: string[] = [];
    const client: PagingClient = {
      ...oauthClient("client-c", "full-confirm"),
      elicitation: (message) => {
        prompts.push(message);
        return { action: "accept", content: { confirm: true } };
      },
    };
    const destructive: PagedCall = {
      label: "a destructive call",
      tool: "orca_run_write",
      args: { target: "harness", operation: "cli:worktree rm", flags: { worktree: "id:wt-1" } },
    };

    const first = await firstPage(world, destructive, client);
    const pages = await readEveryPage(world, client, first);

    expect(first.operation).toBe("cli:worktree rm");
    expect(pages.length).toBeGreaterThan(2);
    expect(prompts).toHaveLength(1);
    expect(backendCalls(world)).toBe(1);
  });
});

describe("two reads of one cursor at once", () => {
  it("show the page once: the other read finds the cursor unknown", async () => {
    const world = buildPagingWorld();
    world.cli.answer({ result: awkwardAnswer(40) });
    const first = await firstPage(world, CALLS[0] as PagedCall);
    const page = { target: first.target, operation: first.operation, cursor: first.nextCursor };

    const results = await Promise.all([
      world.call(CLIENT_A, "orca_run_page", page),
      world.call(CLIENT_A, "orca_run_page", page),
    ]);

    const failed = results.filter((result) => result.isError === true);
    expect(failed).toHaveLength(1);
    expect(errorOf(failed[0] ?? {})).toMatchObject({ code: "invalid_arguments" });
  });
});

describe("a cursor this server never gave", () => {
  it("is unknown, whoever presents it", async () => {
    const world = buildPagingWorld();

    const result = await world.call(CLIENT_A, "orca_run_page", {
      target: "harness",
      operation: "cli:worktree list",
      cursor: FORGED_CURSOR,
    });

    expect(errorOf(result)).toMatchObject({ code: "invalid_arguments" });
  });
});

/** Where the first page of an answer of fillers ends, in its JSON text. */
async function firstPageEnd(call: PagedCall, answer: unknown): Promise<number> {
  const world = buildPagingWorld();
  answerWith(world, call, answer);
  return pageText(await firstPage(world, call)).length;
}

/** One kind of secret: the call it is in and the answer that holds it. */
interface SecretCase {
  readonly label: string;
  readonly call: PagedCall;
  readonly secret: string;
  /** The answer, with the secret after `prefix` characters of filler. */
  readonly answer: (prefix: number, secret: string) => unknown;
  /** Registers the secret first, for the registered kind. */
  readonly isRegistered?: boolean;
}

/** A filler before the secret, then more rows after it. */
function around(prefix: number, field: Record<string, unknown>): unknown {
  return { lead: "f".repeat(prefix), ...field, rows: awkwardAnswer(20).rows };
}

const SECRET_CASES: readonly SecretCase[] = [
  {
    label: "a credential the content level removes",
    call: CALLS[0] as PagedCall,
    secret: "content-level-credential-77",
    answer: (prefix, secret) => around(prefix, { apiToken: secret }),
  },
  {
    label: "a registered secret",
    call: CALLS[1] as PagedCall,
    secret: "registered-secret-value-88",
    answer: (prefix, secret) => around(prefix, { note: `held ${secret} here` }),
    isRegistered: true,
  },
  {
    label: "a cli: call's own secret",
    call: {
      ...(CALLS[2] as PagedCall),
      args: { ...(CALLS[2] as PagedCall).args, flags: { user: "u", pass: "cli-call-secret-99" } },
    },
    secret: "cli-call-secret-99",
    answer: (prefix, secret) => around(prefix, { note: `set to ${secret}` }),
  },
  {
    label: "an rpc: call's own secret",
    call: {
      ...(CALLS[3] as PagedCall),
      args: { ...(CALLS[3] as PagedCall).args, params: { user: "u", pass: "rpc-call-secret-11" } },
    },
    secret: "rpc-call-secret-11",
    answer: (prefix, secret) => around(prefix, { note: `set to ${secret}` }),
  },
  {
    label: "a method's answer secret",
    call: {
      label: "rpc:accounts.hostSignInCancel",
      tool: "orca_run_write",
      args: { target: "harness", operation: "rpc:accounts.hostSignInCancel", params: {} },
    },
    secret: "ANSWER-SECRET-CODE-22",
    answer: (prefix, secret) => around(prefix, { prompt: { userCode: secret } }),
  },
];

describe.each(SECRET_CASES)("$label, at and around the first page's end", (kind) => {
  it("is in no page, and the pages join to what a whole answer shows", async () => {
    if (kind.isRegistered === true) {
      registerSecretValues([kind.secret]);
    }
    const filler = "s".repeat(kind.secret.length);
    const end = await firstPageEnd(kind.call, kind.answer(0, filler));
    // Starts that put the secret wholly before the end, across it, and wholly after it.
    const starts = [end - kind.secret.length - 8, end - 20, end - 12, end - 4, end + 4];

    for (const start of starts.map((value) => Math.max(0, value - '{"lead":"'.length))) {
      const answer = kind.answer(start, kind.secret);
      const oracle = await wholeText(kind.call, answer);
      const world = buildPagingWorld();
      answerWith(world, kind.call, answer);

      const pages = await readEveryPage(world, CLIENT_A, await firstPage(world, kind.call));

      const joined = pages.map(pageText).join("");
      expect(joined).toBe(oracle);
      expect(JSON.stringify(pages)).not.toContain(kind.secret);
      expect(joined).toContain("[redacted]");
    }
  });
});
