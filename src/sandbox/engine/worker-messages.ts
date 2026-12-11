/**
 * Checks every message a sandbox worker sends. The worker runs code an attacker wrote, so the
 * server takes nothing on trust: each message must have exactly the shape the protocol gives it,
 * with every string bounded, or the run is stopped as broken.
 */
import { z } from "zod";
import { SANDBOX_HOST_FUNCTIONS } from "../host.js";
import { MAX_ERROR_DESCRIPTION_LENGTH, type WorkerMessage } from "../protocol.js";

/** The bounds a message's strings must fit, from the run's limits. */
export interface WorkerMessageBounds {
  /** Most UTF-16 code units of one call's arguments. */
  readonly argumentLength: number;
  /** Most UTF-16 code units of the result. */
  readonly resultLength: number;
  /** Most UTF-16 code units of one output line. */
  readonly lineLength: number;
}

const PROBLEM = z.enum(["not_data", "too_large"]);

/** Builds the schema of every message, for one run's bounds. */
function messageSchema(bounds: WorkerMessageBounds) {
  const call = z.strictObject({
    kind: z.literal("call"),
    sequence: z.number().int().positive(),
    function: z.enum(SANDBOX_HOST_FUNCTIONS),
    arguments: z.string().max(bounds.argumentLength).optional(),
    problem: PROBLEM.optional(),
  });
  const output = z.strictObject({
    kind: z.literal("output"),
    text: z.string().max(bounds.lineLength),
    truncated: z.boolean(),
  });
  const finished = z.strictObject({
    kind: z.literal("finished"),
    outcome: outcomeSchema(bounds.resultLength),
  });
  return z.discriminatedUnion("kind", [call, output, finished]);
}

/** Builds the schema of how a script ended, with the result bounded. */
function outcomeSchema(resultLength: number) {
  const description = z.string().max(MAX_ERROR_DESCRIPTION_LENGTH);
  return z.discriminatedUnion("status", [
    z.strictObject({
      status: z.literal("returned"),
      result: z.string().max(resultLength).optional(),
    }),
    z.strictObject({ status: z.literal("unreadable_result"), problem: PROBLEM }),
    z.strictObject({
      status: z.literal("threw"),
      error: description,
      limit: z.enum(["memory", "stack"]).optional(),
    }),
    z.strictObject({ status: z.literal("syntax_error"), error: description }),
    z.strictObject({ status: z.enum(["stopped", "unsettled", "setup_failed"]) }),
    z.strictObject({ status: z.literal("crashed"), cause: z.enum(["stack", "engine"]) }),
  ]);
}

/** Reads worker messages for one run. */
export class WorkerMessageReader {
  private readonly schema: ReturnType<typeof messageSchema>;

  /**
   * @param bounds - The run's bounds.
   */
  constructor(bounds: WorkerMessageBounds) {
    this.schema = messageSchema(bounds);
  }

  /**
   * Checks one message.
   *
   * @param message - What the worker posted.
   * @returns The message, or `undefined` when it does not fit the protocol. A call carries
   *   exactly one of `arguments` and `problem`.
   */
  read(message: unknown): WorkerMessage | undefined {
    const parsed = this.schema.safeParse(message);
    if (!parsed.success) {
      return undefined;
    }
    const checked = parsed.data as WorkerMessage;
    if (
      checked.kind === "call" &&
      (checked.arguments === undefined) === (checked.problem === undefined)
    ) {
      return undefined;
    }
    return checked;
  }
}
