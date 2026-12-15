import type { Configuration } from "oidc-provider";
import { isLoopbackHost } from "../../../../config/oauth-settings.js";
import type { Tier } from "../../../../policy/tier.js";
import { escapeHtml, type HtmlPage, pageHeaders, renderPage } from "../html-response.js";
import { OAUTH_PATHS } from "../oauth-urls.js";
import { FORM_TOKEN_FIELD } from "./form-token.js";

/**
 * The login and consent page, one page for both, and the short pages that refuse or explain.
 * Every value that came from a client or a request is escaped. Nothing typed is ever put back.
 */

/** One plain sentence per tier, as the operator chooses. */
export const TIER_DESCRIPTIONS: Readonly<Record<Tier, string>> = {
  observe: "Observe: read what Orca shows on every paired machine, and change nothing.",
  message: "Message: everything Observe allows, and send messages to agents.",
  "full-confirm":
    "Full with confirmation: run commands and change worktrees on every paired machine; destructive actions wait for a confirmation the client asks for, which guards against the model, not against the client itself.",
  full: "Full: everything, including running commands on every paired machine, without asking.",
};

/** What the consent page shows. */
export interface ConsentView {
  /** HTTP status: 200, or 4xx when it is shown again with a notice. */
  readonly status: number;
  /** The form token for this sign-in. */
  readonly formToken: string;
  /** The client id as the client sent it. */
  readonly clientId: string;
  /** The client's cleaned name, if it gave one. */
  readonly clientName?: string;
  /** The host of a metadata-document client id; absent for a client that registered itself. */
  readonly metadataHost?: string;
  /** The exact redirect URI the approval returns to. */
  readonly redirectUri: string;
  /** The tiers on offer, lowest first; never empty. */
  readonly tiers: readonly Tier[];
  /** A message above the form, such as a wrong-password count. */
  readonly notice?: string;
}

/**
 * Renders the consent page.
 *
 * @param view - What to show.
 * @returns The page, whose form may submit here and be redirected to the redirect URI's origin.
 */
export function consentPage(view: ConsentView): HtmlPage {
  const notice = view.notice === undefined ? "" : `<p class="error">${escapeHtml(view.notice)}</p>`;
  const body = `<h1>Allow an MCP client to use Orca?</h1>${notice}${clientSection(view)}${formSection(view)}`;
  return {
    status: view.status,
    html: renderPage("Allow an MCP client", body),
    formTargets: ["'self'", new URL(view.redirectUri).origin],
  };
}

/**
 * Renders a page that explains a refusal or an outcome, with no form.
 *
 * @param status - HTTP status.
 * @param title - The heading, as text.
 * @param message - The explanation, as text.
 * @returns The page.
 */
export function messagePage(status: number, title: string, message: string): HtmlPage {
  const body = `<h1>${escapeHtml(title)}</h1><p>${escapeHtml(message)}</p>`;
  return { status, html: renderPage(title, body) };
}

/**
 * The OAuth library's error page for a browser, in place of its own (which loads a remote font
 * and sets none of the page headers). It shows the OAuth error description, escaped.
 *
 * @param context - The library's request context; its status is already set.
 * @param out - The OAuth error and its description.
 */
export const renderLibraryError: NonNullable<Configuration["renderError"]> = (context, out) => {
  context.set(pageHeaders());
  const message = out.error_description ?? out.error;
  context.body = renderPage(
    "Sign-in failed",
    `<h1>Sign-in failed</h1><p>${escapeHtml(message)}</p>`,
  );
};

/** Who the client is and where the approval goes. */
function clientSection(view: ConsentView): string {
  const name = view.clientName === undefined ? "(no name given)" : escapeHtml(view.clientName);
  const origin =
    view.metadataHost === undefined
      ? "It registered itself with this server, so its name is only its own claim."
      : `Its details are published by <strong>${escapeHtml(view.metadataHost)}</strong>.`;
  const loopback = isLoopbackHost(new URL(view.redirectUri).hostname)
    ? '<p class="warning">This address is on your own computer: any program there could receive the approval.</p>'
    : "";
  return (
    `<p>Client: <strong>${name}</strong></p>` +
    `<p>Client ID: <code>${escapeHtml(view.clientId)}</code></p><p>${origin}</p>` +
    `<p>After you decide, your browser goes to: <code>${escapeHtml(view.redirectUri)}</code></p>${loopback}`
  );
}

/** The form: tier choices, the password and the two decisions. Nothing is preselected. */
function formSection(view: ConsentView): string {
  const choices = view.tiers
    .map(
      (tier) =>
        `<label><input type="radio" name="tier" value="${escapeHtml(tier)}"> ${escapeHtml(TIER_DESCRIPTIONS[tier])}</label>`,
    )
    .join("");
  return (
    `<form method="post" action="${OAUTH_PATHS.interaction}">` +
    `<input type="hidden" name="${FORM_TOKEN_FIELD}" value="${escapeHtml(view.formToken)}">` +
    `<fieldset><legend>What may it do?</legend>${choices}</fieldset>` +
    '<label>Operator password <input type="password" name="password" autocomplete="current-password"></label>' +
    '<button type="submit" name="decision" value="allow">Allow</button>' +
    '<button type="submit" name="decision" value="deny">Deny</button></form>'
  );
}
