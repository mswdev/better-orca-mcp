import type { Configuration } from "oidc-provider";

/**
 * How the OAuth library fetches client metadata documents: under a ceiling for the whole server,
 * with the last good answer for each document kept so that a client already known keeps working
 * while the ceiling is full.
 */

const BYTES_PER_KIBIBYTE = 1024;
const MILLISECONDS_PER_HOUR = 60 * 60 * 1000;
const HOURS_PER_DAY = 24;

/**
 * Most documents remembered at once, the least recently used going first. A server has a handful
 * of hosted clients; only a document that names its own address is remembered (see
 * {@link RememberedDocuments.record}), so requests naming made-up addresses cannot push them out.
 */
export const MAX_REMEMBERED_DOCUMENTS = 32;
/**
 * The largest document body remembered: the library's own limit for a client metadata document
 * (`fetchResponseBodyLimits['client_id metadata document']`, 5 KiB, `lib/helpers/defaults.js`).
 */
export const MAX_REMEMBERED_DOCUMENT_BYTES = 5 * BYTES_PER_KIBIBYTE;
/** A remembered answer older than this, counted from the fetch that got it, is not used. */
export const MAX_REMEMBERED_DOCUMENT_AGE_MS = HOURS_PER_DAY * MILLISECONDS_PER_HOUR;

/** The function the library fetches client metadata documents with. */
export type DocumentFetch = NonNullable<Configuration["fetch"]>;

/** A ceiling the fetches take from (`RequestCeiling`). */
export interface FetchCeiling {
  /** Takes one slot; false when the window is full. */
  tryTake(): boolean;
}

/** What a limited fetch works with. */
export interface DocumentFetchLimits {
  /** The ceiling each fetch takes one slot from. */
  readonly ceiling: FetchCeiling;
  /** The last good answers, used only while the ceiling is full. */
  readonly memory: RememberedDocuments;
}

/** Why a fetch past the ceiling fails; the library logs only that the fetch failed. */
const FETCH_CEILING_MESSAGE = "Too many client metadata documents fetched in the last minute";

/** One remembered answer. */
interface RememberedAnswer {
  readonly status: number;
  readonly body: string;
  /** When the fetch that got it ran; serving it again does not change this. */
  readonly fetchedAt: number;
}

/**
 * The last good answer for each document address, bounded in count, size and age. The latest
 * answer decides: a good one replaces what was remembered, and any other answer forgets it, so a
 * document that has been removed is never served from here.
 */
export class RememberedDocuments {
  readonly #answers = new Map<string, RememberedAnswer>();
  readonly #now: () => number;

  /**
   * @param now - The clock, in milliseconds; the same one the ceiling uses.
   */
  constructor(now: () => number) {
    this.#now = now;
  }

  /** How many answers are remembered. */
  get size(): number {
    return this.#answers.size;
  }

  /**
   * Records the latest answer for a document address. It is remembered only when it is a 2xx
   * answer whose body, at most {@link MAX_REMEMBERED_DOCUMENT_BYTES}, is a JSON object naming
   * that same address as its `client_id`, as a client metadata document must; any other answer
   * forgets the address. The body is read from a copy, so the response is unchanged.
   *
   * @param url - The address fetched.
   * @param response - Its answer; the caller hands it on unread.
   */
  async record(url: string, response: Response): Promise<void> {
    const body = response.ok ? await readDocumentBody(response) : undefined;
    this.#answers.delete(url);
    if (body === undefined || !namesClient(body, url)) {
      return;
    }
    this.#answers.set(url, { status: response.status, body, fetchedAt: this.#now() });
    this.#evictOverflow();
  }

  /**
   * The remembered answer for an address, as a new response with no cache header (the library
   * then keeps it for its minimum cache time).
   *
   * @param url - The address the library asks for.
   * @returns The answer, or undefined when none is remembered or it is too old.
   */
  recall(url: string): Response | undefined {
    const answer = this.#answers.get(url);
    if (answer === undefined) {
      return undefined;
    }
    this.#answers.delete(url);
    if (this.#now() - answer.fetchedAt > MAX_REMEMBERED_DOCUMENT_AGE_MS) {
      return undefined;
    }
    // Inserted again, so it becomes the most recently used.
    this.#answers.set(url, answer);
    return new Response(answer.body, {
      status: answer.status,
      headers: { "content-type": "application/json" },
    });
  }

  /** Removes the least recently used answers beyond {@link MAX_REMEMBERED_DOCUMENTS}. */
  #evictOverflow(): void {
    for (const url of this.#answers.keys()) {
      if (this.#answers.size <= MAX_REMEMBERED_DOCUMENTS) {
        return;
      }
      this.#answers.delete(url);
    }
  }
}

/**
 * Puts the library's document fetches under a ceiling. While it has room, every fetch goes out
 * and its answer is recorded ({@link RememberedDocuments.record}). Once it is full, an address
 * with a remembered answer gets that answer without a connection, and any other fails before a
 * connection, which the library turns into `invalid_client`
 * (`lib/helpers/client_id_metadata_document.js`). A fetch that fails for any other reason fails
 * as it did: a remembered answer never stands in for it.
 *
 * @param fetch - The fetch to limit; given the library's URL and options unchanged.
 * @param limits - The ceiling, and the memory of good answers.
 * @returns The limited fetch.
 */
export function limitDocumentFetches(
  fetch: DocumentFetch,
  limits: DocumentFetchLimits,
): DocumentFetch {
  return async (input, init) => {
    const url = requestUrl(input);
    if (!limits.ceiling.tryTake()) {
      return rememberedOrRefused(limits.memory, url);
    }
    const response = await fetch(input, init);
    await limits.memory.record(url, response);
    return response;
  };
}

/** The remembered answer for an address while the ceiling is full. */
function rememberedOrRefused(memory: RememberedDocuments, url: string): Response {
  const remembered = memory.recall(url);
  if (remembered === undefined) {
    throw new Error(FETCH_CEILING_MESSAGE);
  }
  return remembered;
}

/** The address a fetch asks for, whichever form the library passes it in. */
function requestUrl(input: string | URL | Request): string {
  if (typeof input === "string") {
    return input;
  }
  return input instanceof URL ? input.href : input.url;
}

/**
 * A copy of the body, or undefined when it is larger than {@link MAX_REMEMBERED_DOCUMENT_BYTES}
 * or cannot be read. Failing here only means nothing is remembered: the library reads the
 * original and decides for itself.
 */
async function readDocumentBody(response: Response): Promise<string | undefined> {
  const declaredLength = Number(response.headers.get("content-length") ?? 0);
  if (declaredLength > MAX_REMEMBERED_DOCUMENT_BYTES) {
    return undefined;
  }
  try {
    return await readUpTo(response.clone(), MAX_REMEMBERED_DOCUMENT_BYTES);
  } catch {
    return undefined;
  }
}

/**
 * Reads a copied body, giving up as soon as it passes the limit. The copy shares its source with
 * the response the library reads, and cancelling one branch of a shared body finishes only once
 * the other is done too, so the cancel is not waited for: the library is still to read its branch.
 */
async function readUpTo(response: Response, limit: number): Promise<string | undefined> {
  if (response.body === null) {
    return "";
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (let read = await reader.read(); !read.done; read = await reader.read()) {
    size += read.value.byteLength;
    if (size > limit) {
      reader.cancel().catch(ignoreCancelFailure);
      return undefined;
    }
    chunks.push(read.value);
  }
  return Buffer.concat(chunks).toString("utf8");
}

/** A failed cancel of the copy changes nothing: the library reads and closes its own branch. */
function ignoreCancelFailure(): void {}

/** True when a body is a JSON object whose `client_id` is the address it was fetched from. */
function namesClient(body: string, url: string): boolean {
  try {
    const document: unknown = JSON.parse(body);
    return typeof document === "object" && document !== null && readClientId(document) === url;
  } catch {
    return false;
  }
}

/** The `client_id` member of a parsed document, if any. */
function readClientId(document: object): unknown {
  return "client_id" in document ? document.client_id : undefined;
}
