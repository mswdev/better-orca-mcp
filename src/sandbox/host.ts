/**
 * What a sandbox script can ask of the server: four functions and nothing more. The engine copies
 * the script's arguments out as data, checks their shape, and calls the {@link SandboxHost} it was
 * given; the host is where the policy gate, the catalog and the targets live. A host never hands
 * the script an object: whatever it answers is copied in as JSON data.
 */
import type { JsonObject, JsonValue } from "./json-data.js";

/** The functions a script sees on `orca`, in the order the documentation lists them. */
export const SANDBOX_HOST_FUNCTIONS = ["targets", "search", "describe", "run"] as const;

/** One of {@link SANDBOX_HOST_FUNCTIONS}. */
export type SandboxHostFunction = (typeof SANDBOX_HOST_FUNCTIONS)[number];

/** `orca.search(query, options?)`: operations matching the keywords. */
export interface SearchRequest {
  readonly query: string;
  /** Options for the search, as the script wrote them; the host reads what it knows. */
  readonly options?: JsonObject;
}

/** `orca.describe(operation)`: one operation in full. */
export interface DescribeRequest {
  readonly operation: string;
}

/** `orca.run(target, operation, args?)`: one call to Orca. */
export interface RunRequest {
  readonly target: string;
  readonly operation: string;
  /** The operation's arguments, as the script wrote them; absent when the script gave none. */
  readonly args?: JsonValue;
}

/** What the host gets with every call besides the request. */
export interface HostCallContext {
  /** Aborts when the script ends (finished, stopped, out of time or cancelled). */
  readonly signal: AbortSignal;
  /** Milliseconds left before the script's deadline: a call should not take longer. */
  readonly remainingMs: number;
}

/**
 * Facts about a call that the host wants in the call record and the script never sees, such as
 * the class the gate applied and its decision. Flat: names to short strings, numbers or booleans.
 */
export type HostCallNote = Readonly<Record<string, string | number | boolean>>;

/**
 * The host's answer to one call. It is never thrown: a host that throws, or answers anything
 * else, is reported to the script as an `internal` failure with fixed words.
 */
export type HostAnswer =
  | {
      readonly status: "succeeded";
      /** Copied to the script as JSON data. */
      readonly value: unknown;
      readonly note?: HostCallNote;
    }
  | {
      /** `refused`: the call was not allowed (by the policy gate, for example); nothing ran. */
      readonly status: "refused" | "failed";
      /** A short code in lower case with underscores, such as `policy_denied`. */
      readonly code: string;
      /**
       * Client-safe words, shown to the script and kept in the record. The engine redacts and
       * bounds them again, but cannot tell a path or a host detail from ordinary words: keeping
       * those out is the host's duty. A host that throws instead gets fixed words.
       */
      readonly message: string;
      /**
       * The target's own explanation of a failure (Orca's message), when it gave one. A target
       * chooses this text, so it never goes in `message`: the script sees it as
       * `error.untrusted.message`, and the call record keeps it apart from the host's words.
       */
      readonly untrusted?: { readonly message: string };
      readonly note?: HostCallNote;
    };

/** The server side of the four functions. Every method resolves; none should reject. */
export interface SandboxHost {
  /** `orca.targets()`: the targets the caller may see. */
  targets(context: HostCallContext): Promise<HostAnswer>;
  /** `orca.search(query, options?)`. */
  search(request: SearchRequest, context: HostCallContext): Promise<HostAnswer>;
  /** `orca.describe(operation)`. */
  describe(request: DescribeRequest, context: HostCallContext): Promise<HostAnswer>;
  /** `orca.run(target, operation, args?)`. */
  run(request: RunRequest, context: HostCallContext): Promise<HostAnswer>;
}
