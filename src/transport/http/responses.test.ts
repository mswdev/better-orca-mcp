import type { ServerResponse } from "node:http";
import { describe, expect, it } from "vitest";
import { writeChallenge, writeInternalError, writeRefusal } from "./responses.js";

/** A response that records what was written to it. */
class RecordingResponse {
  headersSent = false;
  status?: number;
  headers?: Record<string, string>;
  body?: string;
  ended = false;

  writeHead(status: number, headers: Record<string, string>): this {
    this.status = status;
    this.headers = headers;
    this.headersSent = true;
    return this;
  }

  end(body?: string): this {
    this.body = body;
    this.ended = true;
    return this;
  }

  asResponse(): ServerResponse {
    return this as unknown as ServerResponse;
  }
}

describe("writeRefusal", () => {
  it("answers a JSON-RPC error with the status and headers given", () => {
    const response = new RecordingResponse();

    writeRefusal(response.asResponse(), {
      status: 405,
      message: "Method not allowed",
      headers: { allow: "POST" },
    });

    expect(response.status).toBe(405);
    expect(response.headers).toEqual({ allow: "POST", "content-type": "application/json" });
    expect(JSON.parse(response.body ?? "")).toEqual({
      jsonrpc: "2.0",
      error: { code: -32000, message: "Method not allowed" },
      id: null,
    });
  });
});

describe("writeChallenge", () => {
  it("sends WWW-Authenticate with a 401", () => {
    const response = new RecordingResponse();

    writeChallenge(response.asResponse(), {
      status: 401,
      wwwAuthenticate: 'Bearer realm="test"',
      message: "Authentication required",
    });

    expect(response.status).toBe(401);
    expect(response.headers?.["www-authenticate"]).toBe('Bearer realm="test"');
  });

  it("sends no WWW-Authenticate when the challenge has none", () => {
    const response = new RecordingResponse();

    writeChallenge(response.asResponse(), { status: 403, message: "Forbidden" });

    expect(response.status).toBe(403);
    expect(response.headers).toEqual({ "content-type": "application/json" });
  });
});

describe("writeInternalError", () => {
  it("answers 500 with JSON-RPC's internal error", () => {
    const response = new RecordingResponse();

    writeInternalError(response.asResponse());

    expect(response.status).toBe(500);
    expect(JSON.parse(response.body ?? "").error.code).toBe(-32603);
  });

  it("only ends a response that has already started", () => {
    const response = new RecordingResponse();
    response.headersSent = true;

    writeInternalError(response.asResponse());

    expect(response.status).toBeUndefined();
    expect(response.ended).toBe(true);
  });
});
