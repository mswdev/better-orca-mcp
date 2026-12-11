import {
  Client,
  type OAuthClientInformationContext,
  type OAuthClientMetadata,
  type OAuthClientProvider,
  type OAuthDiscoveryState,
  type StoredOAuthClientInformation,
  type StoredOAuthTokens,
  StreamableHTTPClientTransport,
  UnauthorizedError,
} from "@modelcontextprotocol/client";
import type { OAuthBrowser, OperatorInput, SeenPage } from "./oauth-browser.js";

/**
 * TEST SUPPORT ONLY: the MCP SDK client's OAuth, with everything it stores kept in memory, and a
 * sign-in that drives it through the server's page with the test browser.
 */

/** The SDK's client-side OAuth state for one client. */
export class MemoryOAuthClient implements OAuthClientProvider {
  private readonly information = new Map<string, StoredOAuthClientInformation>();
  private storedTokens?: StoredOAuthTokens;
  private verifier?: string;
  private discovery?: OAuthDiscoveryState;
  /** The last `state` the SDK sent. */
  lastState?: string;
  /** The last authorization URL the SDK asked to open. */
  lastAuthorizationUrl?: URL;
  /** Every token set saved, in order. */
  readonly savedTokens: StoredOAuthTokens[] = [];

  /**
   * @param redirectUrl - Where the client listens.
   * @param clientMetadata - What it registers with, if it registers.
   * @param clientMetadataUrl - Its metadata document's URL, if it has one.
   */
  constructor(
    readonly redirectUrl: string,
    readonly clientMetadata: OAuthClientMetadata,
    readonly clientMetadataUrl?: string,
  ) {}

  clientInformation(context?: OAuthClientInformationContext) {
    return context === undefined ? undefined : this.information.get(context.issuer);
  }
  saveClientInformation(
    information: StoredOAuthClientInformation,
    context?: OAuthClientInformationContext,
  ) {
    if (context !== undefined) {
      this.information.set(context.issuer, information);
    }
  }
  tokens() {
    return this.storedTokens;
  }
  saveTokens(tokens: StoredOAuthTokens) {
    this.storedTokens = tokens;
    this.savedTokens.push(tokens);
  }
  state() {
    this.lastState = crypto.randomUUID();
    return this.lastState;
  }
  saveDiscoveryState(state: OAuthDiscoveryState) {
    this.discovery = state;
  }
  discoveryState() {
    return this.discovery;
  }
  redirectToAuthorization(url: URL) {
    this.lastAuthorizationUrl = url;
  }
  saveCodeVerifier(value: string) {
    this.verifier = value;
  }
  codeVerifier() {
    if (this.verifier === undefined) {
      throw new Error("No code verifier was saved");
    }
    return this.verifier;
  }
  /** The client ids it holds, one per server. */
  clientIds(): string[] {
    return [...this.information.values()].map((information) => information.client_id);
  }
}

/** How a sign-in ended. */
export interface SignInResult {
  /** The callback the browser reached, if any. */
  readonly callback?: URL;
  /** The pages seen. */
  readonly pages: readonly SeenPage[];
}

/**
 * Runs the client's sign-in: connect, meet the `401`, discover, (register,) open the
 * authorization URL in the browser, and finish with the code.
 *
 * @param mcpUrl - The server's `/mcp`.
 * @param client - The client's OAuth state.
 * @param browser - The operator's browser.
 * @param input - What the operator does.
 * @returns Where the browser ended.
 * @throws Error when the flow does not reach the authorization URL or the callback is wrong.
 */
export async function signIn(
  mcpUrl: URL,
  client: MemoryOAuthClient,
  { browser, input }: { readonly browser: OAuthBrowser; readonly input: OperatorInput },
): Promise<SignInResult> {
  await expectUnauthorized(mcpUrl, client);
  if (client.lastAuthorizationUrl === undefined) {
    throw new Error("The client was not sent to the authorization endpoint");
  }
  const { callback, pages } = await browser.drive(client.lastAuthorizationUrl, input);
  if (callback === undefined || callback.searchParams.has("error")) {
    return { ...(callback === undefined ? {} : { callback }), pages };
  }
  if (callback.searchParams.get("state") !== client.lastState) {
    throw new Error("The callback's state is not the client's");
  }
  await new StreamableHTTPClientTransport(mcpUrl, { authProvider: client }).finishAuth(
    callback.searchParams,
  );
  return { callback, pages };
}

/** Connects once and expects the SDK to stop for authorization. */
async function expectUnauthorized(mcpUrl: URL, client: MemoryOAuthClient): Promise<void> {
  const sdk = new Client({ name: "oauth-test-client", version: "0.0.0" });
  try {
    await sdk.connect(new StreamableHTTPClientTransport(mcpUrl, { authProvider: client }));
  } catch (error) {
    if (error instanceof UnauthorizedError) {
      return;
    }
    throw error;
  }
  await sdk.close();
  throw new Error("The client connected without authorization");
}

/**
 * Connects with the stored tokens and calls a tool.
 *
 * @param mcpUrl - The server's `/mcp`.
 * @param client - The client's OAuth state.
 * @param name - The tool.
 * @returns The tool result.
 */
export async function callToolAs(mcpUrl: URL, client: MemoryOAuthClient, name: string) {
  const sdk = new Client({ name: "oauth-test-client", version: "0.0.0" });
  await sdk.connect(new StreamableHTTPClientTransport(mcpUrl, { authProvider: client }));
  try {
    return await sdk.callTool({ name, arguments: {} });
  } finally {
    await sdk.close();
  }
}
