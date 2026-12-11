/**
 * Runs inside the harness runner: a real MCP client of one product container over HTTP, with
 * the bearer token the host wrote to the image-secrets volume. Every tool result and resource
 * body it receives is appended to {@link RESULTS_PATH}, which the host scans for secrets after
 * the run. Tokens are read from file and sent only as a header; nothing here prints them.
 */
import { appendFileSync, mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";

/** Where every result received is recorded, one JSON document per line. */
export const RESULTS_PATH = "/tmp/image-suite/results.jsonl";
/** The port the product image listens on. */
const PRODUCT_PORT = 3000;
const CLIENT_INFO = { name: "image-suite-client", version: "0.0.0" };
/** The protocol revision the product serves; pinned so a negotiation change shows up here. */
const MODERN_CLIENT = { versionNegotiation: { mode: { pin: "2026-07-28" } } } as const;

/** One product container on the harness network. */
export interface Product {
  /** Its host name, which is also its only allowed `Host`. */
  readonly host: string;
  /** Its bearer token file on the image-secrets volume. */
  readonly tokenFile: string;
}

/** The product at its default tier, `full`. */
export const FULL_PRODUCT: Product = {
  host: "product",
  tokenFile: "/run/image-secrets/product.token",
};

/** The product at the `observe` tier. */
export const OBSERVE_PRODUCT: Product = {
  host: "product-observe",
  tokenFile: "/run/image-secrets/product-observe.token",
};

/** The product at the `message` tier. */
export const MESSAGE_PRODUCT: Product = {
  host: "product-message",
  tokenFile: "/run/image-secrets/product-message.token",
};

/**
 * The product's MCP endpoint.
 *
 * @param product - The product.
 * @returns For example `http://product:3000/mcp`.
 */
export function productUrl(product: Product): URL {
  return new URL(`http://${product.host}:${PRODUCT_PORT}/mcp`);
}

/**
 * The product's bearer token, from the image-secrets volume.
 *
 * @param product - The product.
 * @returns The token. Never print it.
 */
export function readToken(product: Product): string {
  return readFileSync(product.tokenFile, "utf8").trim();
}

/** A connected client that records what it receives. */
export class ProductSession {
  private constructor(readonly client: Client) {}

  /**
   * Connects to a product with its token.
   *
   * @param product - The product.
   * @returns The session.
   */
  static async connect(product: Product): Promise<ProductSession> {
    const headers = { Authorization: `Bearer ${readToken(product)}` };
    const transport = new StreamableHTTPClientTransport(productUrl(product), {
      requestInit: { headers },
    });
    const client = new Client(CLIENT_INFO, MODERN_CLIENT);
    await client.connect(transport);
    return new ProductSession(client);
  }

  /**
   * Calls a tool, records the result, and returns it.
   *
   * @param name - The tool.
   * @param args - Its arguments.
   * @returns The whole result.
   */
  async callTool(name: string, args: Record<string, unknown> = {}) {
    const result = await this.client.callTool({ name, arguments: args });
    recordResult({ tool: name, result });
    return result;
  }

  /**
   * Reads a JSON resource, records it, and returns its body.
   *
   * @param uri - The resource's URI.
   * @returns The parsed body.
   */
  async readResource(uri: string): Promise<Record<string, unknown>> {
    const result = await this.client.readResource({ uri });
    recordResult({ resource: uri, result });
    const [content] = result.contents;
    return JSON.parse(content !== undefined && "text" in content ? content.text : "{}");
  }

  /** Closes the session. */
  async close(): Promise<void> {
    await this.client.close();
  }
}

/** Appends one received result to the results file. */
function recordResult(entry: Record<string, unknown>): void {
  mkdirSync(dirname(RESULTS_PATH), { recursive: true });
  appendFileSync(RESULTS_PATH, `${JSON.stringify(entry)}\n`);
}
