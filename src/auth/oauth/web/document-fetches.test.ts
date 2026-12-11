import { describe, expect, it } from "vitest";
import {
  type DocumentFetch,
  type FetchCeiling,
  limitDocumentFetches,
  MAX_REMEMBERED_DOCUMENT_AGE_MS,
  MAX_REMEMBERED_DOCUMENT_BYTES,
  MAX_REMEMBERED_DOCUMENTS,
  RememberedDocuments,
} from "./document-fetches.js";

const KNOWN_URL = "https://client.example.com/oauth/known.json";
const OTHER_URL = "https://client.example.com/oauth/other.json";
const HTTP_NOT_FOUND = 404;
const HTTP_SERVER_ERROR = 500;
const START_MS = 1_800_000_000_000;
const TIMEOUT_MS = 1000;

/** A document that names the address it is served from. */
function documentFor(url: string): Response {
  return Response.json({ client_id: url, client_name: "Known client" });
}

/** A ceiling the test opens and closes. */
class SwitchCeiling implements FetchCeiling {
  isFull = false;

  tryTake(): boolean {
    return !this.isFull;
  }
}

/** A fetch that answers from a table and counts what goes out. */
class AnsweringFetch {
  readonly asked: string[] = [];
  answer: (url: string) => Response | Promise<Response> = documentFor;

  readonly fetch: DocumentFetch = async (input) => {
    const url = String(input);
    this.asked.push(url);
    return await this.answer(url);
  };
}

/** A limited fetch over an answering fetch, a switchable ceiling and a movable clock. */
function limited() {
  const clock = { time: START_MS };
  const ceiling = new SwitchCeiling();
  const approved = new Set<string>();
  const memory = new RememberedDocuments({
    now: () => clock.time,
    isApproved: (url) => approved.has(url),
  });
  const network = new AnsweringFetch();
  const fetch = limitDocumentFetches(network.fetch, { ceiling, memory });
  return { clock, ceiling, memory, network, fetch, approved };
}

describe("limitDocumentFetches", () => {
  it("passes the library's URL and options through unchanged while the ceiling has room", async () => {
    const calls: [unknown, unknown][] = [];
    const options = { method: "GET", signal: AbortSignal.timeout(TIMEOUT_MS) };
    const fetch = limitDocumentFetches(
      async (input, init) => {
        calls.push([input, init]);
        return new Response("{}");
      },
      {
        ceiling: new SwitchCeiling(),
        memory: new RememberedDocuments({ now: () => START_MS, isApproved: () => false }),
      },
    );

    await fetch(KNOWN_URL, options);

    expect(calls).toEqual([[KNOWN_URL, options]]);
    expect(calls[0]?.[1]).toBe(options);
  });

  it("hands on the answer unread, whatever it remembers", async () => {
    const { fetch } = limited();

    const response = await fetch(KNOWN_URL);

    expect(await response.json()).toEqual({ client_id: KNOWN_URL, client_name: "Known client" });
  });

  it("fails without fetching once the ceiling is full and nothing is remembered", async () => {
    const { ceiling, network, fetch } = limited();
    ceiling.isFull = true;

    await expect(fetch(KNOWN_URL)).rejects.toThrow(/Too many client metadata documents/);
    expect(network.asked).toEqual([]);
  });

  it("answers a known address from memory while the ceiling is full, and refuses another", async () => {
    const { ceiling, network, fetch } = limited();
    await fetch(KNOWN_URL);
    ceiling.isFull = true;

    const remembered = await fetch(KNOWN_URL);

    expect(remembered.status).toBe(200);
    expect(await remembered.json()).toEqual({ client_id: KNOWN_URL, client_name: "Known client" });
    await expect(fetch(OTHER_URL)).rejects.toThrow(/Too many client metadata documents/);
    expect(network.asked).toEqual([KNOWN_URL]);
  });

  it("never stands in for a fetch that fails while the ceiling has room", async () => {
    const { network, fetch } = limited();
    await fetch(KNOWN_URL);
    network.answer = () => Promise.reject(new Error("connection reset"));

    await expect(fetch(KNOWN_URL)).rejects.toThrow("connection reset");
  });

  it.each([
    ["a URL object", new URL(KNOWN_URL)],
    ["a request", new Request(KNOWN_URL)],
  ])("knows the address when the library passes %s", async (_label, input) => {
    const { ceiling, fetch } = limited();
    await fetch(KNOWN_URL);
    ceiling.isFull = true;

    const remembered = await fetch(input);

    expect(remembered.status).toBe(200);
  });
});

describe("RememberedDocuments", () => {
  it("does not use an answer older than its age, counted from the fetch", async () => {
    const { clock, ceiling, fetch } = limited();
    await fetch(KNOWN_URL);
    ceiling.isFull = true;

    clock.time = START_MS + MAX_REMEMBERED_DOCUMENT_AGE_MS;
    const atAge = await fetch(KNOWN_URL);
    clock.time += 1;

    expect(atAge.status).toBe(200);
    await expect(fetch(KNOWN_URL)).rejects.toThrow(/Too many client metadata documents/);
  });

  it.each([
    ["not found", HTTP_NOT_FOUND],
    ["a server error", HTTP_SERVER_ERROR],
  ])("never remembers an answer of %s", async (_label, status) => {
    const { ceiling, network, fetch } = limited();
    network.answer = (url) => Response.json({ client_id: url }, { status });
    await fetch(KNOWN_URL);
    ceiling.isFull = true;

    await expect(fetch(KNOWN_URL)).rejects.toThrow(/Too many client metadata documents/);
  });

  it("forgets a document once its address stops answering with it", async () => {
    const { ceiling, network, memory, fetch } = limited();
    await fetch(KNOWN_URL);
    network.answer = () => new Response("gone", { status: HTTP_NOT_FOUND });

    await fetch(KNOWN_URL);
    ceiling.isFull = true;

    expect(memory.size).toBe(0);
    await expect(fetch(KNOWN_URL)).rejects.toThrow(/Too many client metadata documents/);
  });

  it.each([
    ["names another address", (url: string) => Response.json({ client_id: `${url}?copy=1` })],
    ["names no address", () => Response.json({ client_name: "Nameless" })],
    ["is not a JSON object", () => Response.json("a string")],
    ["is not JSON", () => new Response("not json")],
    ["has no body", () => new Response(null)],
    [
      "declares a length over the limit",
      (url: string) =>
        Response.json(
          { client_id: url },
          { headers: { "content-length": String(MAX_REMEMBERED_DOCUMENT_BYTES + 1) } },
        ),
    ],
    [
      "is longer than the limit",
      (url: string) =>
        Response.json({ client_id: url, padding: "x".repeat(MAX_REMEMBERED_DOCUMENT_BYTES) }),
    ],
    ["cannot be read", () => new Response(failingBody())],
  ])("does not remember a body that %s", async (_label, answer) => {
    const { network, memory, fetch } = limited();
    network.answer = answer;

    await fetch(KNOWN_URL);

    expect(memory.size).toBe(0);
  });

  it("leaves an answer over the limit intact for the library to judge", async () => {
    const { network, fetch } = limited();
    const padding = "x".repeat(MAX_REMEMBERED_DOCUMENT_BYTES);
    network.answer = (url) => Response.json({ client_id: url, padding });

    const response = await fetch(KNOWN_URL);

    expect(await response.json()).toEqual({ client_id: KNOWN_URL, padding });
  });

  it("ignores a cancel of its copy that fails once the library drops the answer", async () => {
    const { network, memory, fetch } = limited();
    network.answer = () => new Response(oversizedBodyWhoseCancelFails());

    const response = await fetch(KNOWN_URL);
    await response.body?.cancel().catch(() => undefined);

    expect(memory.size).toBe(0);
  });

  it("keeps at most its bound under distinct addresses, the least recently used going first", async () => {
    const { ceiling, memory, fetch } = limited();
    await fetch(KNOWN_URL);
    for (let index = 0; index < MAX_REMEMBERED_DOCUMENTS; index += 1) {
      await fetch(`https://client.example.com/oauth/client-${index}.json`);
    }
    ceiling.isFull = true;

    const evicted = fetch(KNOWN_URL);

    expect(memory.size).toBe(MAX_REMEMBERED_DOCUMENTS);
    await expect(evicted).rejects.toThrow(/Too many client metadata documents/);
  });

  it("keeps an address it was just asked for when a new one pushes the oldest out", async () => {
    const { ceiling, memory, fetch } = limited();
    for (let index = 0; index < MAX_REMEMBERED_DOCUMENTS; index += 1) {
      await fetch(`https://client.example.com/oauth/client-${index}.json`);
    }
    const first = "https://client.example.com/oauth/client-0.json";
    ceiling.isFull = true;
    await fetch(first);
    ceiling.isFull = false;

    await fetch(KNOWN_URL);
    ceiling.isFull = true;

    expect(memory.size).toBe(MAX_REMEMBERED_DOCUMENTS);
    expect((await fetch(first)).status).toBe(200);
    await expect(fetch("https://client.example.com/oauth/client-1.json")).rejects.toThrow(
      /Too many client metadata documents/,
    );
  });

  it("keeps an approved client's document while made-up addresses fill it", async () => {
    const { ceiling, memory, fetch, approved } = limited();
    approved.add(KNOWN_URL);
    await fetch(KNOWN_URL);
    for (let index = 0; index < 2 * MAX_REMEMBERED_DOCUMENTS; index += 1) {
      await fetch(`https://client.example.com/oauth/made-up-${index}/client.json`);
    }
    ceiling.isFull = true;

    const remembered = await fetch(KNOWN_URL);

    expect(memory.size).toBe(MAX_REMEMBERED_DOCUMENTS);
    expect(remembered.status).toBe(200);
  });

  it("pushes out the least recently used when every client remembered is approved", async () => {
    const { ceiling, memory, fetch, approved } = limited();
    const urls = Array.from(
      { length: MAX_REMEMBERED_DOCUMENTS + 1 },
      (_unused, index) => `https://client.example.com/oauth/approved-${index}.json`,
    );
    for (const url of urls) {
      approved.add(url);
      await fetch(url);
    }
    ceiling.isFull = true;

    expect(memory.size).toBe(MAX_REMEMBERED_DOCUMENTS);
    await expect(fetch(urls[0] ?? "")).rejects.toThrow(/Too many client metadata documents/);
    expect((await fetch(urls[1] ?? "")).status).toBe(200);
  });
});

/** A body that fails part way through. */
function failingBody(): ReadableStream<Uint8Array> {
  return new ReadableStream({
    pull(controller) {
      controller.error(new Error("body broke"));
    },
  });
}

/** A body over the limit whose source fails to cancel. */
function oversizedBodyWhoseCancelFails(): ReadableStream<Uint8Array> {
  return new ReadableStream({
    start(controller) {
      controller.enqueue(new Uint8Array(MAX_REMEMBERED_DOCUMENT_BYTES + 1));
    },
    cancel() {
      throw new Error("cancel failed");
    },
  });
}
