import { measureResult } from "../../tools/_shared/tool-result.js";

/**
 * A result measure that counts its calls and the bytes it measured, so a test can show how many
 * results a fitting step serialised (each measure serialises its output twice, as a result does).
 */
export class CountingMeasure {
  /** Results measured so far. */
  calls = 0;
  /** The sum of their sizes, in bytes. */
  bytes = 0;

  /** Measures a result as the server does, counting the call. */
  readonly measure = (output: Record<string, unknown>): number => {
    const size = measureResult(output);
    this.calls += 1;
    this.bytes += size;
    return size;
  };
}
