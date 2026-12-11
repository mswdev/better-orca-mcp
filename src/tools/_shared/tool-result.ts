import type { CallToolResult } from "@modelcontextprotocol/server";

/**
 * The successful result of a tool: its output as `structuredContent`, and the same output as one
 * compact JSON text block for clients that read only text.
 *
 * @param output - The tool's output, which matches its output schema.
 * @returns The result to send.
 */
export function toolResult(output: Record<string, unknown>): CallToolResult {
  return { structuredContent: output, content: [{ type: "text", text: JSON.stringify(output) }] };
}

/**
 * The size of a result as sent: both copies of the output and the result's own fields.
 *
 * @param result - A tool result.
 * @returns Its UTF-8 JSON length in bytes.
 */
export function resultBytes(result: CallToolResult): number {
  return Buffer.byteLength(JSON.stringify(result), "utf8");
}
