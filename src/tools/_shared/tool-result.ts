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

/** Measures the result an output would be sent as, in bytes; a test counts its calls. */
export type ResultMeasure = (output: Record<string, unknown>) => number;

/**
 * The size of the result for an output, as sent: {@link resultBytes} of {@link toolResult}. Each
 * call serialises the output twice, so a fitting step calls it a bounded number of times.
 *
 * @param output - A tool's output.
 * @returns The size of its result in bytes.
 */
export const measureResult: ResultMeasure = (output) => resultBytes(toolResult(output));
