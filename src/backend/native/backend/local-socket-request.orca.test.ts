// This server's local reader against Orca's own `sendRequest`, the vendored reference: one
// scripted runtime, both clients in turn, the same ending and the same request line apart from its
// id. Where the reader differs from Orca's client on purpose, a test below says so by name.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  endingOf,
  type LocalCall,
  orcaCall,
  ourCall,
  SCRIPTED_METHOD,
} from "../../../test-support/native/local-calls.js";
import {
  okLine,
  SCRIPTED_AUTH_TOKEN,
  SCRIPTED_RUNTIME_ID,
  type Script,
  ScriptedLocalRuntime,
  type ScriptedRequest,
} from "../../../test-support/native/scripted-local-runtime.js";
import { MAX_LOCAL_RUNTIME_RPC_MESSAGE_BYTES } from "../orca-client.js";
import type { LocalReplyLimits } from "./local-socket-request.js";

const SHORT_TIMEOUT_MS = 50;
/** Long enough that a keepalive every {@link KEEPALIVE_GAP_MS} keeps the call open. */
const KEEPALIVE_TIMEOUT_MS = 1_000;
/** Well under the timeout, but three gaps are well over it. */
const KEEPALIVE_GAP_MS = 600;
const SPLIT_PAUSE_MS = 5;
const KEEPALIVE_LINE = '{"_keepalive":true}\n';
const KIB = 1024;
/** Small limits, so the reply a test sends can pass them. */
const SMALL_LIMITS: LocalReplyLimits = {
  maxLineBytes: 256 * KIB,
  freeBytes: 64 * KIB,
  text: { maxTokens: 64, maxDepth: 8, maxTokensWithLineBreaks: 64 },
};
/** More than {@link SMALL_LIMITS} allow of each. */
const OVER_SMALL_BYTES = 300 * KIB;
const OVER_SMALL_TOKENS = 100;

/** Both clients against one script, one after the other. */
async function bothAgainst(script: Script, call: LocalCall = {}) {
  const runtime = await ScriptedLocalRuntime.start(script);
  try {
    const reference = await endingOf(orcaCall(runtime, call));
    const ending = await endingOf(ourCall(runtime, call));
    return { reference, ending, lines: runtime.requestLines.map(withoutId) };
  } finally {
    await runtime.close();
  }
}

/** A request line with its id taken out: what is left must be the same from both clients. */
function withoutId(line: string): Record<string, unknown> {
  const { id: _id, ...rest } = JSON.parse(line) as Record<string, unknown>;
  return rest;
}

/** A reply line split inside its three-byte character, sent in two writes. */
function splitInsideCharacter(request: ScriptedRequest) {
  const line = Buffer.from(okLine(request, "before 一 after"));
  const cut = line.indexOf(Buffer.from("一")) + 1;
  return [
    { write: line.subarray(0, cut) },
    { waitMs: SPLIT_PAUSE_MS },
    { write: line.subarray(cut) },
  ];
}

/** Keepalives, each sent before the timeout runs out, then a reply after the timeout's length. */
function slowKeepalives(request: ScriptedRequest) {
  const gap = { waitMs: KEEPALIVE_GAP_MS };
  const keepalive = { write: KEEPALIVE_LINE };
  return [gap, keepalive, gap, keepalive, gap, { write: okLine(request, 1) }];
}

/** A reply line that names another runtime. */
function otherRuntimeLine(request: ScriptedRequest): string {
  const meta = { runtimeId: "runtime-other" };
  return `${JSON.stringify({ id: request.id, ok: true, result: 1, _meta: meta })}\n`;
}

/** A reply line with no `_meta`, so no runtime to check. */
function unnamedLine(request: ScriptedRequest): string {
  return `${JSON.stringify({ id: request.id, ok: true, result: 1 })}\n`;
}

/** Orca's failure envelope. */
function failureLine(request: ScriptedRequest): string {
  const error = { code: "x_failed", message: "no such thing" };
  const meta = { runtimeId: SCRIPTED_RUNTIME_ID };
  return `${JSON.stringify({ id: request.id, ok: false, error, _meta: meta })}\n`;
}

/** Metadata whose unix socket is the path given. */
function metadataAt(endpoint: string): () => Record<string, unknown> {
  const transports = [{ kind: "unix", endpoint }];
  return () => ({ runtimeId: SCRIPTED_RUNTIME_ID, transports, authToken: SCRIPTED_AUTH_TOKEN });
}

/** Metadata that names no unix socket or named pipe. */
function metadataWithoutTransport(): Record<string, unknown> {
  return { runtimeId: SCRIPTED_RUNTIME_ID, transports: [], authToken: SCRIPTED_AUTH_TOKEN };
}

/** A case both clients must end the same way. */
interface SameEndingCase {
  readonly name: string;
  readonly script: Script;
  readonly call?: LocalCall;
}

const SAME_ENDINGS: readonly SameEndingCase[] = [
  { name: "a reply", script: (request) => [{ write: okLine(request, { worktrees: [] }) }] },
  { name: "a reply split inside a multi-byte character", script: splitInsideCharacter },
  {
    name: "keepalives, then a reply",
    script: (request) => [{ write: KEEPALIVE_LINE + KEEPALIVE_LINE + okLine(request, 1) }],
  },
  {
    name: "keepalives that keep a slow reply's timeout open",
    script: slowKeepalives,
    call: { timeoutMs: KEEPALIVE_TIMEOUT_MS },
  },
  {
    name: "two lines in one chunk",
    script: (request) => [{ write: okLine(request, "first") + okLine(request, "second") }],
  },
  {
    name: "blank lines before a reply",
    script: (request) => [{ write: `\n \n${okLine(request, 1)}` }],
  },
  {
    name: "a reply with another id",
    script: (request) => [{ write: okLine({ ...request, id: "another" }, 1) }],
  },
  {
    name: "a reply from another runtime",
    script: (request) => [{ write: otherRuntimeLine(request) }],
  },
  { name: "Orca's failure envelope", script: (request) => [{ write: failureLine(request) }] },
  { name: "a reply that names no runtime", script: (request) => [{ write: unnamedLine(request) }] },
  { name: "a line that is not JSON", script: () => [{ write: "not json\n" }] },
  { name: "JSON that is not an envelope", script: () => [{ write: '{"id":1}\n' }] },
  { name: "a close before any reply", script: () => [{ close: true }] },
  {
    name: "a reply, then a close",
    script: (request) => [{ write: okLine(request, 1) }, { close: true }],
  },
  {
    name: "a close in the middle of a reply",
    script: (request) => [{ write: okLine(request, 1).slice(0, 20) }, { close: true }],
  },
  {
    name: "silence until the deadline",
    script: () => [],
    call: { timeoutMs: SHORT_TIMEOUT_MS },
  },
  {
    name: "a request over Orca's own limit",
    script: () => [],
    call: { params: { text: "x".repeat(MAX_LOCAL_RUNTIME_RPC_MESSAGE_BYTES) } },
  },
  {
    name: "parameters that cannot be written as JSON",
    script: () => [],
    call: { params: { count: 1n } },
  },
  { name: "a timeout that is not a whole number", script: () => [], call: { timeoutMs: 1.5 } },
  {
    name: "a named pipe in the metadata whose endpoint is a unix socket's path",
    script: (request) => [{ write: okLine(request, 1) }],
    call: { metadata: (runtime) => runtime.metadata("named-pipe") },
  },
  {
    name: "metadata with no local transport",
    script: () => [],
    call: { metadata: metadataWithoutTransport },
  },
];

let scratch: string | undefined;
/** A path in a fresh temp directory, removed after the test. */
function scratchPath(name: string): string {
  scratch ??= mkdtempSync(join(tmpdir(), "local-reader-"));
  return join(scratch, name);
}
afterEach(() => {
  if (scratch !== undefined) {
    rmSync(scratch, { recursive: true, force: true });
    scratch = undefined;
  }
});

describe("sendLocalRequest, against Orca's own sendRequest", () => {
  it.each(SAME_ENDINGS)("ends as Orca's client does on $name", async ({ script, call }) => {
    const { reference, ending, lines } = await bothAgainst(script, call);

    expect(ending).toEqual(reference);
    expect(lines[1]).toEqual(lines[0]);
    expect(JSON.stringify(ending)).not.toContain(SCRIPTED_AUTH_TOKEN);
  });

  it("ends as Orca's client does when the socket file is missing", async () => {
    const call = { metadata: metadataAt(scratchPath("missing.sock")) };

    const { reference, ending, lines } = await bothAgainst(() => [], call);

    expect(ending).toEqual(reference);
    expect(ending).toMatchObject({ error: { code: "runtime_unavailable" } });
    expect(lines).toEqual([]);
  });

  it("ends as Orca's client does when nothing listens at the socket's path", async () => {
    const path = scratchPath("refused.sock");
    writeFileSync(path, "");

    const { reference, ending } = await bothAgainst(() => [], { metadata: metadataAt(path) });

    expect(ending).toEqual(reference);
    expect(ending).toMatchObject({ error: { code: "runtime_unavailable" } });
  });

  it("writes Orca's request line: the runtime's token, the method and the parameters", async () => {
    const params = { path: "/path/to/data" };

    const { lines } = await bothAgainst((request) => [{ write: okLine(request, 1) }], { params });

    const expected = { authToken: SCRIPTED_AUTH_TOKEN, method: SCRIPTED_METHOD, params };
    expect(lines).toEqual([expected, expected]);
  });
});

describe("sendLocalRequest, where it differs from Orca's client on purpose", () => {
  it("refuses a reply line over the byte cap, which Orca's client reads whole", async () => {
    const big = (request: ScriptedRequest) => [
      { write: okLine(request, "a".repeat(OVER_SMALL_BYTES)) },
    ];

    const { reference, ending } = await bothAgainst(big, { options: { limits: SMALL_LIMITS } });

    expect(reference).toMatchObject({ reply: { ok: true } });
    expect(ending).toMatchObject({ error: { code: "reply_too_large" } });
  });

  it("refuses a reply over the JSON text limits, which Orca's client parses", async () => {
    const zeros = Array<number>(OVER_SMALL_TOKENS).fill(0);
    const dense = (request: ScriptedRequest) => [{ write: okLine(request, zeros) }];

    const { reference, ending } = await bothAgainst(dense, { options: { limits: SMALL_LIMITS } });

    expect(reference).toMatchObject({ reply: { ok: true } });
    expect(ending).toMatchObject({ error: { code: "reply_too_large" } });
  });

  it("refuses text over the limits before parsing it, where Orca's client calls it a bad frame", async () => {
    const commas = () => [{ write: `{${",".repeat(OVER_SMALL_TOKENS)}\n` }];

    const { reference, ending } = await bothAgainst(commas, { options: { limits: SMALL_LIMITS } });

    expect(reference).toMatchObject({ error: { code: "invalid_runtime_response" } });
    expect(ending).toMatchObject({ error: { code: "reply_too_large" } });
  });

  it("stops when the call is cancelled, which Orca's client cannot be", async () => {
    const caller = new AbortController();
    const reason = new Error("cancelled by the caller");
    caller.abort(reason);

    const { reference, ending } = await bothAgainst((request) => [{ write: okLine(request, 1) }], {
      signal: caller.signal,
    });

    expect(reference).toMatchObject({ reply: { ok: true } });
    expect(ending).toEqual({ error: { code: "Error", message: String(reason), data: undefined } });
  });
});
