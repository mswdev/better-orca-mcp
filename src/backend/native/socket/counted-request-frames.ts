/**
 * The counted parse of Orca's request router: the second change the vendoring script makes to
 * Orca's code (`FRAMES_SUBSTITUTE` in `scripts/vendor-orca-client/client-bundle.ts`). The router's
 * import of `parseRemoteRuntimeJsonText` becomes what {@link countedRequestFrameParse} returns for
 * Orca's own function, so each frame a request socket carries is charged to its call before Orca
 * parses it. Streams keep Orca's function unchanged.
 *
 * The router parses inside its own `try` and turns anything it throws into an invalid response
 * frame (`remote-runtime-request-response-router.ts:140-147`, `handleRpcFrame`, at the pinned
 * commit), which ends that request and closes its socket. A refusal is therefore marked on the
 * account, and the paired channel reads it there.
 */
import { frameAccounts } from "../../_shared/answer-budget.js";

/** Orca's parse of a frame's text. */
export type FrameParse = (content: string) => unknown;

/** Thrown in the router's `try` for a frame that is not parsed; never seen outside it. */
export class FrameRefusedError extends Error {
  constructor() {
    super("The frame was not parsed: its call's memory for answers was refused or closed.");
    this.name = "FrameRefusedError";
  }
}

/**
 * Wraps Orca's parse: it reads the frame's length and its socket's account, charges the account,
 * and only then calls Orca's function, unchanged. It reads nothing else of the frame and logs
 * nothing. A frame with no account (its socket was built outside any dial), refused by the budget,
 * or on a socket whose call has closed is not parsed and takes nothing.
 *
 * @param parse - Orca's `parseRemoteRuntimeJsonText`.
 * @returns The parse the request router calls.
 * @throws FrameRefusedError from the returned parse, for a frame that is not parsed.
 */
export function countedRequestFrameParse(parse: FrameParse): FrameParse {
  return (content) => {
    const account = frameAccounts.getStore()?.account;
    if (account === undefined || !account.charge(content.length)) {
      throw new FrameRefusedError();
    }
    return parse(content);
  };
}
