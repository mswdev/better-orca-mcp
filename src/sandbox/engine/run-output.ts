/**
 * The console output of one run, kept by the server under the output limit. The worker bounds
 * its output too; the server counts again, because the worker runs the attacker's code.
 */
import { cutToBytes } from "../json-data.js";
import { OUTPUT_LINE_OVERHEAD_BYTES } from "../limits.js";
import type { SandboxOutput } from "./run-result.js";

/** Collects output lines until the byte budget is used up. */
export class RunOutput {
  private readonly lines: string[] = [];
  private usedBytes = 0;
  private isTruncated = false;

  /**
   * @param maxBytes - The budget, in UTF-8 bytes; each line also costs
   *   {@link OUTPUT_LINE_OVERHEAD_BYTES}.
   */
  constructor(private readonly maxBytes: number) {}

  /**
   * Adds one line, cut to what is left of the budget. Once anything is cut, nothing more is kept.
   *
   * @param text - The line.
   * @param wasTruncated - True when the worker already cut output here.
   */
  add(text: string, wasTruncated: boolean): void {
    if (this.isTruncated) {
      return;
    }
    const remaining = this.maxBytes - this.usedBytes - OUTPUT_LINE_OVERHEAD_BYTES;
    const cut = cutToBytes(text, remaining);
    this.lines.push(cut.text);
    this.usedBytes += Buffer.byteLength(cut.text, "utf8") + OUTPUT_LINE_OVERHEAD_BYTES;
    this.isTruncated = cut.truncated || wasTruncated || this.usedBytes >= this.maxBytes;
  }

  /**
   * The output so far.
   *
   * @returns A copy that later lines do not change.
   */
  snapshot(): SandboxOutput {
    return { lines: [...this.lines], truncated: this.isTruncated };
  }
}
