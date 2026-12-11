/**
 * What a tool handler needs to ask the person in the client something: whether the client can
 * show a form, and the answer it sent back.
 *
 * MCP has two ways to ask, one per protocol era, and the SDK serves both from one handler. On
 * `2026-07-28` a handler returns an `input_required` result; the client asks the person and calls
 * the tool again with the answers (`inputResponses`) and the server's opaque `requestState`. For a
 * 2025-era client the SDK's legacy shim sends `elicitation/create` itself and calls the handler
 * again the same way. Neither can ask a client that did not declare form elicitation: the SDK then
 * fails the whole call with a protocol error (`-32021`) or a shim error, so a handler checks
 * {@link ClientInput.canElicit} first and never returns `input_required` to such a client.
 */
import {
  CLIENT_CAPABILITIES_META_KEY,
  type ClientCapabilities,
  type InputRequiredResult,
  type McpRequestContext,
  type McpServer,
  type ServerContext,
} from "@modelcontextprotocol/server";

/** The protocol era of a request: `modern` (`2026-07-28`) or `legacy` (2025, `initialize`). */
export type ClientEra = McpRequestContext["era"];

/** What the client can show and what it answered, for one `tools/call`. */
export interface ClientInput {
  /** True when the client declared form elicitation, so it can show the person a prompt. */
  readonly canElicit: boolean;
  /** Answers the client sent with this call, keyed by input request; untrusted. */
  readonly responses: Readonly<Record<string, unknown>> | undefined;
  /** The request state the client echoed with this call, exactly as sent; untrusted. */
  readonly requestState: string | undefined;
  /** The SDK's context of this call, for the SDK helpers that read or seal the values above. */
  readonly context: ServerContext;
}

/**
 * A handler's answer that asks the client for input before the call can finish. The tool returns
 * the result as it is, without checking it against the output schema.
 */
export class ClientInputRequest {
  /**
   * @param result - The `input_required` result, built with the SDK's `inputRequired`.
   */
  constructor(readonly result: InputRequiredResult) {}
}

/** Where a call's client capabilities come from, as the SDK serves the call. */
export interface ClientInputSource {
  /** The server answering the call. */
  readonly server: McpServer;
  /** The protocol era of the call. */
  readonly era: ClientEra;
  /** The SDK's context of the call. */
  readonly context: ServerContext;
}

/**
 * Reads what the client can show and what it answered, for one call.
 *
 * @param source - The server, the call's era and its SDK context.
 * @returns The client's elicitation support, answers and request state.
 */
export function readClientInput(source: ClientInputSource): ClientInput {
  const { context } = source;
  const requestState = context.mcpReq.requestState();
  return {
    canElicit: canElicitForm(clientCapabilitiesOf(source)),
    responses: context.mcpReq.inputResponses,
    requestState: typeof requestState === "string" ? requestState : undefined,
    context,
  };
}

/**
 * The client capabilities the SDK checks before it asks: on `2026-07-28` those the request
 * declares in its `_meta` envelope; on a 2025-era connection those declared at `initialize`
 * (none for a stateless HTTP request, which can never receive a request from the server).
 */
function clientCapabilitiesOf(source: ClientInputSource): ClientCapabilities | undefined {
  if (source.era === "modern") {
    const envelope = source.context.mcpReq.envelope as Record<string, unknown> | undefined;
    return envelope?.[CLIENT_CAPABILITIES_META_KEY] as ClientCapabilities | undefined;
  }
  // Deprecated for the modern era only: on a 2025-era connection it is the one record of what
  // the client declared, and the SDK's own legacy shim checks the same value.
  return source.server.server.getClientCapabilities();
}

/**
 * True when the capabilities cover a form elicitation, by the SDK's own rule
 * (`requiredClientCapabilitiesForInputRequest` and `missingClientCapabilities`): `elicitation`
 * must be declared, and an empty `elicitation` object implies the form mode.
 */
function canElicitForm(capabilities: ClientCapabilities | undefined): boolean {
  const elicitation = capabilities?.elicitation;
  if (elicitation === undefined) {
    return false;
  }
  return elicitation.form !== undefined || elicitation.url === undefined;
}
