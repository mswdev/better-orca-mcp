import { describe, expect, it } from "vitest";
import { createStdioAuthContext, STDIO_CLIENT_ID } from "./auth-context.js";

describe("createStdioAuthContext", () => {
  it("gives the stdio client the server's tier", () => {
    expect(createStdioAuthContext("message")).toEqual({
      scheme: "stdio",
      clientId: STDIO_CLIENT_ID,
      tier: "message",
    });
  });
});
