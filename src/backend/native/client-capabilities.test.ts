import { describe, expect, it } from "vitest";
import {
  clientCapabilitiesFor,
  NATIVE_CLIENT_CAPABILITIES,
  STRUCTURED_SESSION_CAPABILITY,
} from "./client-capabilities.js";

/** What every socket declared before chat methods were reached; nothing else may change. */
const DECLARED_FOR_EVERY_METHOD = ["rpc.staged-reply.v1", "caller.orca-cli.v1", "agent.launch.v2"];

describe("clientCapabilitiesFor", () => {
  it("declares exactly the native list for a method outside the chat family", () => {
    const methods = ["status.get", "worktree.list", "terminal.subscribe", "rpc.readStagedReply"];

    const declared = methods.map(clientCapabilitiesFor);

    expect(NATIVE_CLIENT_CAPABILITIES).toEqual(DECLARED_FOR_EVERY_METHOD);
    expect(declared).toEqual(methods.map(() => NATIVE_CLIENT_CAPABILITIES));
  });

  it("adds the structured-session capability for a chat call and a chat stream", () => {
    const methods = [
      "agentSession.history",
      "agentSession.respondToApproval",
      "agentSession.subscribe",
    ];

    const declared = methods.map(clientCapabilitiesFor);

    expect(STRUCTURED_SESSION_CAPABILITY).toBe("agent-session.structured.v1");
    expect(declared).toEqual(
      methods.map(() => [...DECLARED_FOR_EVERY_METHOD, STRUCTURED_SESSION_CAPABILITY]),
    );
  });

  it("keeps the native list for names that only start like the chat family", () => {
    const methods = ["agentSessionAttachment.read", "agentSession", "nativeChat.readSession"];

    const declared = methods.map(clientCapabilitiesFor);

    expect(declared).toEqual(methods.map(() => NATIVE_CLIENT_CAPABILITIES));
  });
});
