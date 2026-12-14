/**
 * The one way to define a resource. A resource's read function builds a JSON body; this file
 * registers it, gives it a gated caller that names the resource in the audit log, and turns any
 * failure into a body that says what went wrong. A read never throws: a client that reads a
 * resource gets an answer, and a refusal is stated in the body in the words a tool would use.
 *
 * Developer note: a resource reaches Orca only through `callGated` / `fanOutGated` (or a
 * `policy/access` helper built on them) with `read.caller`, never through a backend.
 */
import { randomUUID } from "node:crypto";
import {
  type ListResourcesResult,
  type McpServer,
  ResourceTemplate,
} from "@modelcontextprotocol/server";
import type { GatedCaller } from "../../policy/access/gated-call.js";
import { TargetListingError } from "../../policy/access/target-resolution.js";
import { toErrorMessage } from "../../policy/access/untrusted-text.js";
import type { ResourceDependencies, ResourceRegistration } from "./resource-context.js";

/** Every resource's body is one JSON document. */
export const RESOURCE_MIME_TYPE = "application/json";

/** What a client reads when a resource fails unexpectedly; the cause stays in the server's log. */
export const RESOURCE_INTERNAL_ERROR_MESSAGE =
  "The resource could not be read. Quote the correlation id to the server's operator.";

/** The server log line for an unexpected failure. */
export const RESOURCE_FAILURE_LOG_MESSAGE = "Resource read failed unexpectedly";

/** What a resource's read function receives. */
export interface ResourceRead {
  /** The server's dependencies for this caller. */
  readonly dependencies: ResourceDependencies;
  /** The caller for gated calls: gate, auth, mode, the resource's name and the request's signal. */
  readonly caller: GatedCaller;
}

/** One resource with a fixed URI. */
export interface ResourceDefinition {
  /** The name `resources/list` shows, and the audit log and server log record. */
  readonly name: string;
  /** The fixed URI, such as `orca://targets`. */
  readonly uri: string;
  /** A short human-readable title. */
  readonly title: string;
  /** What the resource holds, for the client's model. */
  readonly description: string;
  /** Builds the body. Called on every read; never at registration. */
  readonly read: (read: ResourceRead) => Promise<Record<string, unknown>>;
  /**
   * Whether `resources/list` shows the resource; always, when absent. A resource with a condition
   * is registered as a template whose URI has no variable, because the SDK lists a template's
   * resources by calling it, so it also appears in `resources/templates/list`. It can be read
   * either way. A condition that fails counts as false.
   */
  readonly isListed?: (dependencies: ResourceDependencies) => Promise<boolean>;
}

/**
 * Turns a definition into a registration.
 *
 * @param definition - The resource's name, URI, description and read function.
 * @returns A registration for `RESOURCE_REGISTRATIONS`.
 * @example
 * export const EXAMPLE_RESOURCE = defineResource({
 *   name: "example", uri: "orca://example", title: "Example", description: "...",
 *   read: async () => ({ ok: true }),
 * });
 */
export function defineResource(definition: ResourceDefinition): ResourceRegistration {
  return (server: McpServer, dependencies: ResourceDependencies) => {
    const metadata = {
      title: definition.title,
      description: definition.description,
      mimeType: RESOURCE_MIME_TYPE,
    };
    const read = async (signal: AbortSignal) => {
      const text = await readBody(definition, dependencies, signal);
      return { contents: [{ uri: definition.uri, mimeType: RESOURCE_MIME_TYPE, text }] };
    };
    const { isListed } = definition;
    if (isListed === undefined) {
      server.registerResource(definition.name, definition.uri, metadata, (_uri, context) =>
        read(context.mcpReq.signal),
      );
      return;
    }
    const list = () => listedResources(definition, () => isListed(dependencies));
    const template = new ResourceTemplate(definition.uri, { list });
    server.registerResource(definition.name, template, metadata, (_uri, _variables, context) =>
      read(context.mcpReq.signal),
    );
  };
}

/** The resource as `resources/list` shows it, or nothing when its condition is false or fails. */
async function listedResources(
  definition: ResourceDefinition,
  isListed: () => Promise<boolean>,
): Promise<ListResourcesResult> {
  const isShown = await isListed().catch(() => false);
  if (!isShown) {
    return { resources: [] };
  }
  const { name, uri, title, description } = definition;
  return { resources: [{ name, uri, title, description, mimeType: RESOURCE_MIME_TYPE }] };
}

/** The body as JSON text; a failure becomes an `error` body. Never throws. */
async function readBody(
  definition: ResourceDefinition,
  dependencies: ResourceDependencies,
  signal: AbortSignal,
): Promise<string> {
  const caller: GatedCaller = {
    gate: dependencies.gate,
    auth: dependencies.auth,
    mode: dependencies.mode,
    // The name, not the URI: the strict redactor replaces every `orca://` text, because Orca's
    // pairing links use that scheme, so a URI would reach the audit log as `[redacted]`.
    tool: definition.name,
    origin: "resource",
    signal,
  };
  try {
    return JSON.stringify(await definition.read({ dependencies, caller }));
  } catch (error) {
    return JSON.stringify({ error: describeFailure(error, definition.name, dependencies) });
  }
}

/** A failure in a tool's words: the listing error as it is, anything else as `internal`. */
function describeFailure(
  error: unknown,
  name: string,
  dependencies: ResourceDependencies,
): Record<string, unknown> {
  if (error instanceof TargetListingError) {
    const retryable = error.code !== "internal";
    return { code: error.code, message: toErrorMessage(error.message), retryable };
  }
  const correlationId = randomUUID();
  dependencies.logger.error(
    { correlationId, resource: name, err: error },
    RESOURCE_FAILURE_LOG_MESSAGE,
  );
  return { code: "internal", message: RESOURCE_INTERNAL_ERROR_MESSAGE, correlationId };
}
