import type { IncomingMessage, ServerResponse } from "node:http";
import { Readable } from "node:stream";
import { describe, expect, it } from "vitest";
import {
  BODY_REFUSALS,
  findBodyRefusal,
  MAX_OAUTH_REQUEST_BODY_BYTES,
  readBoundedBody,
  writeOAuthRefusal,
} from "./request-body.js";

/** A request with the given headers and body chunks. */
function request(headers: Record<string, string>, chunks: Buffer[] = []): IncomingMessage {
  return Object.assign(Readable.from(chunks), { headers }) as unknown as IncomingMessage;
}

describe("findBodyRefusal", () => {
  it("accepts a declared length within the bound", () => {
    const within = request({ "content-length": String(MAX_OAUTH_REQUEST_BODY_BYTES) });

    expect(findBodyRefusal(within)).toBeUndefined();
  });

  it("refuses a declared length over the bound", () => {
    const over = request({ "content-length": String(MAX_OAUTH_REQUEST_BODY_BYTES + 1) });

    expect(findBodyRefusal(over)).toBe(BODY_REFUSALS.tooLarge);
  });

  it.each([
    ["no declared length", {}],
    ["a chunked body", { "content-length": "10", "transfer-encoding": "chunked" }],
  ])("refuses %s", (_label, headers) => {
    expect(findBodyRefusal(request(headers))).toBe(BODY_REFUSALS.lengthRequired);
  });
});

describe("readBoundedBody", () => {
  it("reads a body within the bound, in chunks", async () => {
    const body = request({}, [Buffer.from("password="), Buffer.from("x")]);

    expect((await readBoundedBody(body))?.toString()).toBe("password=x");
  });

  it("stops at the bound without reading the rest", async () => {
    const chunk = Buffer.alloc(MAX_OAUTH_REQUEST_BODY_BYTES);
    const chunks = [chunk, Buffer.from("x"), Buffer.from("never read")];
    const body = request({}, chunks);

    const read = await readBoundedBody(body);

    expect(read).toBeUndefined();
    expect(body.destroyed).toBe(false);
  });
});

describe("writeOAuthRefusal", () => {
  it("answers an OAuth error and closes the connection", () => {
    const written: { status?: number; headers?: Record<string, string>; body?: string } = {};
    const response = {
      writeHead: (status: number, headers: Record<string, string>) =>
        Object.assign(written, { status, headers }),
      end: (body: string) => Object.assign(written, { body }),
    } as unknown as ServerResponse;

    writeOAuthRefusal(response, BODY_REFUSALS.tooLarge);

    expect(written.status).toBe(413);
    expect(written.headers?.connection).toBe("close");
    expect(JSON.parse(written.body ?? "")).toEqual({
      error: "invalid_request",
      error_description: BODY_REFUSALS.tooLarge.description,
    });
  });
});
