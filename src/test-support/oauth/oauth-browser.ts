import { request as httpRequest } from "node:http";

/**
 * TEST SUPPORT ONLY: a minimal browser for the OAuth sign-in. It keeps cookies, follows
 * redirects itself, fills the login and consent page, and stops at the first redirect that
 * leaves the server (the client's callback), which it returns without following.
 */

/** What the operator does on the page. */
export interface OperatorInput {
  /** The password typed. */
  readonly password: string;
  /** The tier chosen; none when absent. */
  readonly tier?: string;
  /** Deny instead of allowing. */
  readonly deny?: boolean;
}

/** One page the browser stopped on or filled in. */
export interface SeenPage {
  /** Its status. */
  readonly status: number;
  /** Its headers. */
  readonly headers: Headers;
  /** Its document. */
  readonly html: string;
}

/** Where a drive ended. */
export interface DriveResult {
  /** The redirect that left the server, if the flow got that far. */
  readonly callback?: URL;
  /** Every page seen, in order; the last one is where it stopped when there is no callback. */
  readonly pages: readonly SeenPage[];
}

/** A parsed form. */
export interface ParsedForm {
  /** Its action, resolved later against the page. */
  readonly action: string;
  /** Its hidden fields. */
  readonly fields: Record<string, string>;
}

/** Where the browser stopped: a page on the server, or a redirect that left it. */
export interface BrowserStop {
  /** The redirect that left the server. */
  readonly callback?: URL;
  /** The page it stopped on. */
  readonly page?: SeenPage;
}

const MAX_STEPS = 20;
const HTTP_OK = 200;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

/** One browser profile: a cookie jar and the drive loop. */
export class OAuthBrowser {
  private readonly cookies = new Map<string, string>();
  /** Every `Set-Cookie` header seen. */
  readonly setCookies: string[] = [];

  /**
   * @param origin - The server's origin; redirects elsewhere end a drive.
   * @param headers - Sent with every request, such as `X-Forwarded-For` to stand for an address.
   */
  constructor(
    private readonly origin: string,
    private readonly headers: Record<string, string> = {},
  ) {}

  /**
   * Follows an authorization URL through the page until it leaves the server.
   *
   * @param start - The authorization URL.
   * @param input - What the operator does; the page is submitted once at most per step.
   * @returns The callback, or the pages it stopped on.
   */
  async drive(start: URL, input: OperatorInput): Promise<DriveResult> {
    const pages: SeenPage[] = [];
    let stop = await this.open(start);
    for (let step = 0; step < MAX_STEPS; step += 1) {
      if (stop.page === undefined) {
        return { ...(stop.callback === undefined ? {} : { callback: stop.callback }), pages };
      }
      pages.push(stop.page);
      const form = parseForm(stop.page.html);
      if (form === undefined || stop.page.status !== HTTP_OK) {
        return { pages };
      }
      stop = await this.follow(await this.submit(form, input));
    }
    throw new Error("The sign-in took too many steps");
  }

  /**
   * Opens a URL and follows redirects on the server, without submitting anything.
   *
   * @param start - The URL.
   * @returns The page it stopped on, or the redirect that left the server.
   */
  async open(start: URL): Promise<BrowserStop> {
    return await this.follow(await this.send("GET", start));
  }

  /**
   * Follows a response's redirects on the server.
   *
   * @param response - A response from the server.
   * @returns The page it stopped on, or the redirect that left the server.
   */
  async follow(response: Response): Promise<BrowserStop> {
    let current = response;
    for (let step = 0; step < MAX_STEPS; step += 1) {
      const location = current.headers.get("location");
      if (!REDIRECT_STATUSES.has(current.status) || location === null) {
        return {
          page: { status: current.status, headers: current.headers, html: await current.text() },
        };
      }
      const next = new URL(location, this.origin);
      if (next.origin !== this.origin) {
        return { callback: next };
      }
      current = await this.send("GET", next);
    }
    throw new Error("Too many redirects");
  }

  /** Submits the consent form as the operator would. */
  async submit(
    form: ParsedForm,
    input: OperatorInput,
    headers: Record<string, string> = {},
  ): Promise<Response> {
    const fields = {
      ...form.fields,
      password: input.password,
      decision: input.deny === true ? "deny" : "allow",
    };
    const body = new URLSearchParams(
      input.tier === undefined ? fields : { ...fields, tier: input.tier },
    );
    const page = {
      "content-type": "application/x-www-form-urlencoded",
      origin: "null",
      "sec-fetch-site": "same-origin",
    };
    return await this.send("POST", new URL(form.action, this.origin), {
      headers: { ...page, ...headers },
      body: body.toString(),
    });
  }

  /**
   * Sends one request with the jar's cookies, without following redirects.
   *
   * @param method - The method.
   * @param url - The URL.
   * @param extra - Headers and a body.
   * @returns The response.
   */
  async send(
    method: string,
    url: URL,
    extra: { headers?: Record<string, string>; body?: string } = {},
  ): Promise<Response> {
    const headers: Record<string, string> = {
      accept: "text/html",
      ...this.headers,
      ...extra.headers,
    };
    if (this.cookies.size > 0) {
      headers.cookie = [...this.cookies].map(([name, value]) => `${name}=${value}`).join("; ");
    }
    const response = await navigate({ method, url, headers, body: extra.body });
    for (const cookie of response.headers.getSetCookie()) {
      this.setCookies.push(cookie);
      this.keep(cookie);
    }
    return response;
  }

  /** Every cookie value the server ever set, including those since removed. */
  seenCookieValues(): string[] {
    return this.setCookies
      .map((cookie) => (cookie.split(";")[0] ?? "").split("=").slice(1).join("=").trim())
      .filter((value) => value.length > 0);
  }

  /** Every cookie value held. */
  cookieValues(): string[] {
    return [...this.cookies.values()];
  }

  /** Stores or drops one cookie. */
  private keep(setCookie: string): void {
    const [pair = ""] = setCookie.split(";");
    const separator = pair.indexOf("=");
    const name = pair.slice(0, separator).trim();
    const value = pair.slice(separator + 1).trim();
    const isExpired = /max-age=0|expires=thu, 01 jan 1970/i.test(setCookie);
    if (isExpired || value === "") {
      this.cookies.delete(name);
      return;
    }
    this.cookies.set(name, value);
  }
}

/**
 * The page's form: its action and hidden fields.
 *
 * @param html - A page.
 * @returns The form, or `undefined` when the page has none.
 */
export function parseForm(html: string): ParsedForm | undefined {
  const form = /<form[^>]*action="([^"]*)"[^>]*>([\s\S]*?)<\/form>/.exec(html);
  if (form === null) {
    return undefined;
  }
  const fields: Record<string, string> = {};
  for (const input of (form[2] ?? "").matchAll(
    /<input type="hidden" name="([^"]+)" value="([^"]*)">/g,
  )) {
    fields[input[1] ?? ""] = decodeEntities(input[2] ?? "");
  }
  return { action: decodeEntities(form[1] ?? ""), fields };
}

/** Undoes the page's escaping. */
function decodeEntities(value: string): string {
  return value
    .replaceAll("&quot;", '"')
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&#39;", "'")
    .replaceAll("&amp;", "&");
}

/** One request to send. */
interface OutgoingRequest {
  readonly method: string;
  readonly url: URL;
  readonly headers: Record<string, string>;
  readonly body?: string;
}

/** One request over `node:http`, which sends exactly the headers given. */
async function navigate({ method, url, headers, body }: OutgoingRequest): Promise<Response> {
  const withLength =
    body === undefined
      ? headers
      : { ...headers, "content-length": String(Buffer.byteLength(body)) };
  return await new Promise((resolve, reject) => {
    const outgoing = httpRequest(url, { method, headers: withLength }, (incoming) => {
      const chunks: Buffer[] = [];
      incoming.on("data", (chunk: Buffer) => chunks.push(chunk));
      incoming.on("end", () =>
        resolve(toResponse(incoming.statusCode ?? 0, incoming.headers, chunks)),
      );
    });
    outgoing.on("error", reject);
    outgoing.end(body);
  });
}

/** A fetch `Response` from what `node:http` received. */
function toResponse(
  status: number,
  raw: NodeJS.Dict<string | string[]>,
  chunks: Buffer[],
): Response {
  const headers = new Headers();
  for (const [name, value] of Object.entries(raw)) {
    for (const item of [value ?? []].flat()) {
      headers.append(name, item);
    }
  }
  const hasBody = chunks.length > 0 && status !== 204 && status !== 304;
  return new Response(hasBody ? Buffer.concat(chunks) : null, { status, headers });
}
