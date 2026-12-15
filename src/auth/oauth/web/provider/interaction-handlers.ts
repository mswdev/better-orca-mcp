import type { IncomingMessage, ServerResponse } from "node:http";
import type { DatabaseSync } from "node:sqlite";
import type Provider from "oidc-provider";
import { errors, type Interaction } from "oidc-provider";
import type { Logger } from "pino";
import type { Tier } from "../../../../policy/tier.js";
import { cleanClientName } from "../../client-name.js";
import { nameGrantClient } from "../../grant-records.js";
import { OAuthStorageLimitError } from "../../storage-limits.js";
import { type HtmlPage, writeHtmlPage } from "../html-response.js";
import type { OAuthUrls } from "../oauth-urls.js";
import {
  type LoginLock,
  type LoginOutcome,
  type OperatorLogin,
  SOURCE_LOCKOUT_MS,
} from "../operator-login.js";
import { readBoundedBody } from "../request-body.js";
import { tierScope, tiersUpTo } from "../tier-scopes.js";
import { saveConsentGrant } from "./consent-grant.js";
import { FORM_TOKEN_FIELD, type InteractionFormGuard } from "./form-token.js";
import { consentPage, messagePage } from "./interaction-page.js";
import { OPERATOR_ACCOUNT_ID } from "./provider-configuration.js";
import { pinPublicOrigin } from "./provider-mount.js";

/**
 * The login and consent page's two handlers: `GET /oauth/interaction` shows it for the sign-in
 * the browser's interaction cookie names, and `POST` decides it. The password is asked on every
 * authorization, whatever login session the browser has. Each request's source is read before
 * anything removes its forwarding headers, and the password check counts wrong passwords by it.
 */

/** The statuses the page answers with. */
const PAGE_STATUS = {
  ok: 200,
  badRequest: 400,
  unauthorized: 401,
  forbidden: 403,
  contentTooLarge: 413,
  unsupportedMediaType: 415,
  tooManyRequests: 429,
  serviceUnavailable: 503,
} as const;

/** The only body the form sends. */
const FORM_CONTENT_TYPE = "application/x-www-form-urlencoded";

const MILLISECONDS_PER_MINUTE = 60_000;
const MILLISECONDS_PER_SECOND = 1000;

/** What the handlers need. */
export interface InteractionPagesOptions {
  /** The OAuth library. */
  readonly provider: Provider;
  /** The operator password check. */
  readonly login: OperatorLogin;
  /** Form tokens and origin checks. */
  readonly guard: InteractionFormGuard;
  /** The OAuth URLs. */
  readonly urls: OAuthUrls;
  /** The server tier. */
  readonly serverTier: Tier;
  /** The OAuth database, to name the client of a new grant. */
  readonly database: DatabaseSync;
  /** The server's logger: decisions are logged, never what was typed. */
  readonly logger: Logger;
  /** The source a request came from (`ClientSourceResolver.sourceOf`). */
  readonly sourceOf: (request: IncomingMessage) => string;
}

/** A sign-in that is still waiting for a decision, or the page that refuses. */
type OpenInteraction = { readonly interaction: Interaction } | { readonly refusal: HtmlPage };

/** A submission that passed every check but the password and tier. */
interface Submission {
  readonly interaction: Interaction;
  readonly form: URLSearchParams;
  /** The source it came from. */
  readonly source: string;
}

/** A submission that passed every check but the password and tier, or the refusal. */
type CheckedSubmission = Omit<Submission, "source"> | { readonly refusal: HtmlPage };

/** The page's handlers. */
export class InteractionPages {
  /** @param options - Library, login, guard, URLs, tier, database and logger. */
  constructor(private readonly options: InteractionPagesOptions) {}

  /**
   * Shows the page for the browser's sign-in, or why it cannot be shown.
   *
   * @param request - `GET /oauth/interaction`.
   * @param response - The response.
   */
  async show(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const source = this.options.sourceOf(request);
    pinPublicOrigin(request, this.options.urls.origin);
    const open = await this.findOpenInteraction(request, response);
    if ("refusal" in open) {
      writeHtmlPage(response, open.refusal);
      return;
    }
    const lock = this.options.login.lockFor(source);
    const page =
      lock === undefined
        ? await this.consentPageFor(open.interaction, PAGE_STATUS.ok)
        : lockedPage(lock);
    writeHtmlPage(response, page);
  }

  /**
   * Decides the browser's sign-in from the submitted form.
   *
   * @param request - `POST /oauth/interaction`.
   * @param response - The response: a page, or the library's redirect back to the client.
   */
  async submit(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const source = this.options.sourceOf(request);
    pinPublicOrigin(request, this.options.urls.origin);
    const checked = await this.checkSubmission(request, response);
    if ("refusal" in checked) {
      writeHtmlPage(response, checked.refusal);
      return;
    }
    if (checked.form.get("decision") === "deny") {
      await this.deny(request, response, checked.interaction);
      return;
    }
    await this.approve(request, response, { ...checked, source });
  }

  /** Checks the body, the origin, the sign-in and the form token, in that order. */
  private async checkSubmission(
    request: IncomingMessage,
    response: ServerResponse,
  ): Promise<CheckedSubmission> {
    const form = await readForm(request);
    if (!(form instanceof URLSearchParams)) {
      return { refusal: form };
    }
    if (!this.options.guard.isSameOrigin(request.headers)) {
      return { refusal: forgedPage() };
    }
    const open = await this.findOpenInteraction(request, response);
    if ("refusal" in open) {
      return open;
    }
    const isGenuine = this.options.guard.isGenuine(
      open.interaction.uid,
      form.get(FORM_TOKEN_FIELD),
    );
    return isGenuine ? { interaction: open.interaction, form } : { refusal: forgedPage() };
  }

  /** The sign-in the cookie names, if it exists and is not decided yet. */
  private async findOpenInteraction(
    request: IncomingMessage,
    response: ServerResponse,
  ): Promise<OpenInteraction> {
    let interaction: Interaction;
    try {
      interaction = await this.options.provider.interactionDetails(request, response);
    } catch (error) {
      if (error instanceof errors.SessionNotFound) {
        return { refusal: expiredPage() };
      }
      throw error;
    }
    return interaction.result === undefined ? { interaction } : { refusal: decidedPage() };
  }

  /** Checks the tier, then the password, then approves. */
  private async approve(
    request: IncomingMessage,
    response: ServerResponse,
    { interaction, form, source }: Submission,
  ): Promise<void> {
    const chosen = await this.chooseTier(interaction, form.get("tier"));
    if (typeof chosen !== "string") {
      writeHtmlPage(response, chosen);
      return;
    }
    const outcome = this.options.login.check({
      password: form.get("password") ?? "",
      source,
      signIn: { id: interaction.uid, expiresAt: interaction.exp * MILLISECONDS_PER_SECOND },
    });
    const page = await this.pageAfterPassword(interaction, outcome, source);
    if (page !== undefined) {
      writeHtmlPage(response, page);
      return;
    }
    await this.finish(request, response, { interaction, tier: chosen });
  }

  /** The tier the operator chose, or the page refusing the choice. */
  private async chooseTier(
    interaction: Interaction,
    tier: string | null,
  ): Promise<Tier | HtmlPage> {
    if (tier === null) {
      const notice = "Choose what the client may do.";
      return await this.consentPageFor(interaction, PAGE_STATUS.badRequest, notice);
    }
    const offered = offeredTiers(interaction, this.options.serverTier);
    const chosen = offered.find((candidate) => candidate === tier);
    return (
      chosen ??
      messagePage(
        PAGE_STATUS.badRequest,
        "Tier not offered",
        "That tier was not offered to this client.",
      )
    );
  }

  /**
   * The page after the password check, or `undefined` when the password was right. A sign-in
   * that took its last wrong password is ended, so the browser must start again.
   */
  private async pageAfterPassword(
    interaction: Interaction,
    outcome: LoginOutcome,
    source: string,
  ): Promise<HtmlPage | undefined> {
    const { logger } = this.options;
    switch (outcome.kind) {
      case "accepted":
        return undefined;
      case "locked":
        logger.warn({ ...outcome, source }, "OAuth sign-in is locked after wrong passwords");
        return lockedPage(outcome);
      case "ended":
        logger.warn({ source }, "OAuth sign-in ended after too many wrong passwords");
        await interaction.destroy();
        return endedPage();
    }
    logger.warn({ ...outcome, source }, "OAuth sign-in refused a wrong password");
    return await this.consentPageFor(
      interaction,
      PAGE_STATUS.unauthorized,
      wrongPasswordNotice(outcome),
    );
  }

  /** Saves the grant, names its client and returns the browser to the library. */
  private async finish(
    request: IncomingMessage,
    response: ServerResponse,
    { interaction, tier }: { readonly interaction: Interaction; readonly tier: Tier },
  ): Promise<void> {
    const clientId = String(interaction.params.client_id);
    const grantId = await this.saveGrant(clientId, interaction, tier);
    if (grantId === undefined) {
      writeHtmlPage(
        response,
        messagePage(
          PAGE_STATUS.serviceUnavailable,
          "Too many approvals",
          "This server keeps as many client approvals as it can. Revoke approvals you no longer use, then start again from your client.",
        ),
      );
      return;
    }
    const client = await this.options.provider.Client.find(clientId);
    nameGrantClient(this.options.database, grantId, client?.clientName);
    this.options.logger.info({ clientId, tier, grantId }, "OAuth client approved");
    const result = {
      login: { accountId: OPERATOR_ACCOUNT_ID, remember: false },
      consent: { grantId },
    };
    await this.options.provider.interactionFinished(request, response, result, {
      mergeWithLastSubmission: false,
    });
  }

  /** The new grant's id, or `undefined` when the store holds as many grants as it may. */
  private async saveGrant(
    clientId: string,
    interaction: Interaction,
    tier: Tier,
  ): Promise<string | undefined> {
    const { provider, urls } = this.options;
    const requestedScope = interaction.params.scope;
    try {
      return await saveConsentGrant({
        provider,
        clientId,
        requestedScope,
        tier,
        resource: urls.resource,
      });
    } catch (error) {
      if (error instanceof OAuthStorageLimitError) {
        return undefined;
      }
      throw error;
    }
  }

  /** Returns the browser to the client with `access_denied`. */
  private async deny(
    request: IncomingMessage,
    response: ServerResponse,
    interaction: Interaction,
  ): Promise<void> {
    this.options.logger.info(
      { clientId: String(interaction.params.client_id) },
      "OAuth client denied",
    );
    const result = { error: "access_denied", error_description: "The operator denied the request" };
    await this.options.provider.interactionFinished(request, response, result, {
      mergeWithLastSubmission: false,
    });
  }

  /** The consent page for a sign-in, or a refusal when it offers no tier. */
  private async consentPageFor(
    interaction: Interaction,
    status: number,
    notice?: string,
  ): Promise<HtmlPage> {
    const tiers = offeredTiers(interaction, this.options.serverTier);
    if (tiers.length === 0) {
      return messagePage(
        PAGE_STATUS.badRequest,
        "No tier to give",
        "This client did not ask for any tier this server can give.",
      );
    }
    const clientId = String(interaction.params.client_id);
    const client = await this.options.provider.Client.find(clientId);
    const clientName = cleanClientName(client?.clientName);
    const metadataHost = metadataHostOf(clientId);
    return consentPage({
      status,
      formToken: this.options.guard.tokenFor(interaction.uid),
      clientId,
      ...(clientName === undefined ? {} : { clientName }),
      ...(metadataHost === undefined ? {} : { metadataHost }),
      redirectUri: String(interaction.params.redirect_uri),
      tiers,
      ...(notice === undefined ? {} : { notice }),
    });
  }
}

/** The tiers the sign-in asked for, up to the server tier, lowest first. */
function offeredTiers(interaction: Interaction, serverTier: Tier): Tier[] {
  const { scope } = interaction.params;
  const requested = typeof scope === "string" ? scope.split(" ") : [];
  return tiersUpTo(serverTier).filter((tier) => requested.includes(tierScope(tier)));
}

/** The host of a client id that is a metadata document's https URL. */
function metadataHostOf(clientId: string): string | undefined {
  const url = URL.parse(clientId);
  return url?.protocol === "https:" ? url.host : undefined;
}

/** The submitted form, or the page refusing a body of another type or over the bound. */
async function readForm(request: IncomingMessage): Promise<URLSearchParams | HtmlPage> {
  const type = request.headers["content-type"]?.split(";")[0]?.trim().toLowerCase();
  if (type !== FORM_CONTENT_TYPE) {
    return messagePage(
      PAGE_STATUS.unsupportedMediaType,
      "Not a form",
      "This page accepts only its own form.",
    );
  }
  const body = await readBoundedBody(request);
  if (body === undefined) {
    return messagePage(
      PAGE_STATUS.contentTooLarge,
      "Form too large",
      "The form was larger than this page accepts.",
    );
  }
  return new URLSearchParams(body.toString("utf8"));
}

/** The page for a sign-in that is unknown, expired or already finished. */
function expiredPage(): HtmlPage {
  return messagePage(
    PAGE_STATUS.badRequest,
    "Sign-in expired",
    "This sign-in has expired or is already finished. Start again from your client.",
  );
}

/** The page for a sign-in that was already decided. */
function decidedPage(): HtmlPage {
  return messagePage(
    PAGE_STATUS.badRequest,
    "Already decided",
    "This sign-in was already decided. Start again from your client.",
  );
}

/** The page for a submission that did not come from this page. */
function forgedPage(): HtmlPage {
  return messagePage(
    PAGE_STATUS.forbidden,
    "Refused",
    "This form did not come from this page. Start again from your client.",
  );
}

/**
 * The page while sign-in is locked: for this source, or for everyone. A locked source gets this
 * page whether its password was right or wrong.
 */
function lockedPage(lock: LoginLock): HtmlPage {
  const until = new Date(lock.lockedUntil).toISOString();
  const who =
    lock.scope === "source"
      ? "from your address. Sign-in from it"
      : "on this server. Sign-in for everyone";
  return messagePage(
    PAGE_STATUS.tooManyRequests,
    "Sign-in locked",
    `Too many wrong passwords ${who} is locked until ${until}.`,
  );
}

/** The page for a sign-in that took its last wrong password. */
function endedPage(): HtmlPage {
  return messagePage(
    PAGE_STATUS.tooManyRequests,
    "Sign-in ended",
    "Too many wrong passwords for this sign-in. Start again from your client.",
  );
}

/** What the page says above the form after a wrong password. */
function wrongPasswordNotice(outcome: Extract<LoginOutcome, { kind: "refused" }>): string {
  const { signInAttemptsLeft: tries, sourceAttemptsLeft: left } = outcome;
  const minutes = SOURCE_LOCKOUT_MS / MILLISECONDS_PER_MINUTE;
  const lock = `${left} more wrong ${left === 1 ? "password locks" : "passwords lock"} sign-in from your address for ${minutes} minutes`;
  return `Wrong password. This sign-in accepts ${tries} more ${tries === 1 ? "try" : "tries"}; ${lock}.`;
}
