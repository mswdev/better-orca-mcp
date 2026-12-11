import VENDORED_METADATA from "./vendored/orca-client.meta.json" with { type: "json" };

/**
 * Orca's streaming RPC methods at the pinned commit, as the vendoring script read them from
 * Orca's method registry. A streamed reply's `streaming: true` flag does not reach the client
 * (its envelope schema drops unknown fields), so this list is how the backend tells a streaming
 * method from one that answers once.
 */
const STREAMING_METHODS: ReadonlySet<string> = new Set(VENDORED_METADATA.streamingMethods);

/**
 * Whether an RPC method streams events rather than answering once.
 *
 * @param method - The RPC method name, such as `terminal.subscribe`.
 * @returns True for a streaming method.
 */
export function isStreamingMethod(method: string): boolean {
  return STREAMING_METHODS.has(method);
}
