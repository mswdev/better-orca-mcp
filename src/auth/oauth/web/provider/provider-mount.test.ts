import { request as httpRequest } from "node:http";
import { afterEach, describe, expect, it } from "vitest";
import { fakeRequest } from "../../../../test-support/oauth/fake-http.js";
import {
  type OAuthTestServer,
  startOAuthTestServer,
} from "../../../../test-support/oauth/oauth-test-server.js";
import { MAX_OAUTH_REQUEST_BODY_BYTES } from "../request-body.js";
import { pinPublicOrigin } from "./provider-mount.js";

const servers: OAuthTestServer[] = [];

afterEach(async () => {
  for (const server of servers.splice(0)) {
    await server.close();
  }
});

/** Posts to the token endpoint with the given headers and the first bytes of a body. */
async function postToken(
  server: OAuthTestServer,
  headers: Record<string, string>,
): Promise<{ status: number; body: string }> {
  return await new Promise((resolve, reject) => {
    const outgoing = httpRequest(
      new URL("/oauth/token", server.origin),
      { method: "POST", headers },
      (incoming) => {
        const chunks: Buffer[] = [];
        incoming.on("data", (chunk: Buffer) => chunks.push(chunk));
        incoming.on("end", () =>
          resolve({ status: incoming.statusCode ?? 0, body: Buffer.concat(chunks).toString() }),
        );
      },
    );
    outgoing.on("error", reject);
    outgoing.write("grant_type=refresh_token");
  });
}

describe("the library's endpoints", () => {
  it("refuse a body without a declared length", async () => {
    const server = await startOAuthTestServer();
    servers.push(server);

    const answer = await postToken(server, {
      "content-type": "application/x-www-form-urlencoded",
      "transfer-encoding": "chunked",
    });

    expect(answer.status).toBe(411);
    expect(JSON.parse(answer.body)).toMatchObject({ error: "invalid_request" });
  });

  it("refuse a body declared over the bound, before reading it", async () => {
    const server = await startOAuthTestServer();
    servers.push(server);
    const length = String(MAX_OAUTH_REQUEST_BODY_BYTES + 1);

    const answer = await postToken(server, {
      "content-type": "application/x-www-form-urlencoded",
      "content-length": length,
    });

    expect(answer.status).toBe(413);
  });
});

describe("pinPublicOrigin", () => {
  it("replaces what the request says about its host and scheme, and drops other forwarding headers", () => {
    const request = fakeRequest("/oauth/token", {
      host: "attacker.example",
      "x-forwarded-host": "attacker.example",
      "x-forwarded-proto": "http",
      "x-forwarded-for": "192.0.2.10",
      "x-forwarded-port": "8080",
      forwarded: "for=192.0.2.10;host=attacker.example",
    });

    pinPublicOrigin(request, new URL("https://orca.example.com"));

    expect(request.headers).toEqual({
      host: "orca.example.com",
      "x-forwarded-host": "orca.example.com",
      "x-forwarded-proto": "https",
    });
  });
});
