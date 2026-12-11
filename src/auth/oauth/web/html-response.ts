import { createHash } from "node:crypto";
import type { ServerResponse } from "node:http";

/**
 * The server's own HTML pages: login and consent, refusals, and the OAuth library's error page.
 * They are rendered on the server with every dynamic value escaped, load nothing, run no script,
 * cannot be framed, and are never cached or sent as a referrer.
 */

/** The pages' only styling, allowed by its hash; nothing else may style or script the page. */
const PAGE_STYLE =
  "body{font:16px/1.5 system-ui,sans-serif;max-width:40rem;margin:2rem auto;padding:0 1rem}" +
  "code{word-break:break-all}.warning{color:#8a4b00}.error{color:#a00}" +
  "label{display:block;margin:.5rem 0}fieldset{margin:1rem 0}button{margin-right:.5rem}";

/** The style's CSP hash source. */
const STYLE_HASH = `'sha256-${createHash("sha256").update(PAGE_STYLE).digest("base64")}'`;

/** Characters that HTML text or a quoted attribute value must not contain raw. */
const HTML_ESCAPES = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
} as const;

/** One character {@link HTML_ESCAPES} replaces. */
type EscapedCharacter = keyof typeof HTML_ESCAPES;

/**
 * Escapes text for HTML element content or a quoted attribute value.
 *
 * @param value - Untrusted text.
 * @returns The text with `&`, `<`, `>`, `"` and `'` replaced by entities.
 * @example escapeHtml('<a href="x">') // "&lt;a href=&quot;x&quot;&gt;"
 */
export function escapeHtml(value: string): string {
  // The pattern matches exactly the keys of HTML_ESCAPES.
  return value.replace(/[&<>"']/g, (character) => HTML_ESCAPES[character as EscapedCharacter]);
}

/**
 * The response headers of every page.
 *
 * @param formTargets - Origins a form on the page may submit to or be redirected to after
 *   submitting (CSP `form-action` also applies to redirects): `'self'` plus the client's redirect
 *   origin on the consent page, none elsewhere.
 * @returns Content type, CSP, framing, caching and referrer headers.
 */
export function pageHeaders(formTargets: readonly string[] = []): Record<string, string> {
  const formAction = formTargets.length === 0 ? "'none'" : formTargets.join(" ");
  return {
    "content-type": "text/html; charset=utf-8",
    "content-security-policy": `default-src 'none'; style-src ${STYLE_HASH}; form-action ${formAction}; frame-ancestors 'none'; base-uri 'none'`,
    "x-frame-options": "DENY",
    "cache-control": "no-store",
    "referrer-policy": "no-referrer",
    "x-content-type-options": "nosniff",
  };
}

/**
 * Wraps a page body in the document shell.
 *
 * @param title - The page title, as text.
 * @param body - The body, as HTML whose dynamic values are already escaped.
 * @returns The whole document.
 */
export function renderPage(title: string, body: string): string {
  return (
    '<!doctype html><html lang="en"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width, initial-scale=1">' +
    `<title>${escapeHtml(title)}</title><style>${PAGE_STYLE}</style></head>` +
    `<body><main>${body}</main></body></html>`
  );
}

/** One page to write. */
export interface HtmlPage {
  /** HTTP status. */
  readonly status: number;
  /** The whole document, from {@link renderPage}. */
  readonly html: string;
  /** Where its form may submit, as for {@link pageHeaders}. */
  readonly formTargets?: readonly string[];
}

/**
 * Writes a page with the headers of {@link pageHeaders}.
 *
 * @param response - The response to write; it must not have started.
 * @param page - Status, document and form targets.
 */
export function writeHtmlPage(response: ServerResponse, page: HtmlPage): void {
  response.writeHead(page.status, pageHeaders(page.formTargets));
  response.end(page.html);
}
