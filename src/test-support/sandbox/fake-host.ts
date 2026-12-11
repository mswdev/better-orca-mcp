/**
 * A hand-written {@link SandboxHost} for tests: it records every call it gets and answers with a
 * function the test chooses.
 */
import type {
  DescribeRequest,
  HostAnswer,
  HostCallContext,
  RunRequest,
  SandboxHost,
  SandboxHostFunction,
  SearchRequest,
} from "../../sandbox/host.js";

/** One call the fake host got. */
export interface FakeHostCall {
  readonly function: SandboxHostFunction;
  readonly request?: SearchRequest | DescribeRequest | RunRequest;
  readonly context: HostCallContext;
}

/** How the fake host answers a call. */
export type FakeHostResponder = (call: FakeHostCall) => Promise<HostAnswer> | HostAnswer;

/** An answer with a value. */
export function succeed(value: unknown): HostAnswer {
  return { status: "succeeded", value };
}

/** Echoes each call back as its value: the function and the request. */
export const ECHO: FakeHostResponder = (call) =>
  succeed({ function: call.function, request: call.request ?? null });

/** Never answers, like a host call that hangs. */
export const NEVER: FakeHostResponder = () => new Promise<HostAnswer>(() => undefined);

/** A fake host that records its calls. */
export class FakeSandboxHost implements SandboxHost {
  readonly calls: FakeHostCall[] = [];

  /**
   * @param respond - How each call is answered; echoes by default.
   */
  constructor(private readonly respond: FakeHostResponder = ECHO) {}

  targets(context: HostCallContext): Promise<HostAnswer> {
    return this.answer({ function: "targets", context });
  }

  search(request: SearchRequest, context: HostCallContext): Promise<HostAnswer> {
    return this.answer({ function: "search", request, context });
  }

  describe(request: DescribeRequest, context: HostCallContext): Promise<HostAnswer> {
    return this.answer({ function: "describe", request, context });
  }

  run(request: RunRequest, context: HostCallContext): Promise<HostAnswer> {
    return this.answer({ function: "run", request, context });
  }

  private async answer(call: FakeHostCall): Promise<HostAnswer> {
    this.calls.push(call);
    return this.respond(call);
  }
}
