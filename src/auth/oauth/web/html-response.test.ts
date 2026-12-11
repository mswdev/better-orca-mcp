import type { ServerResponse } from "node:http";
import { describe, expect, it } from "vitest";
import { escapeHtml, pageHeaders, renderPage, writeHtmlPage } from "./html-response.js";

describe("escapeHtml", () => {
  it("escapes every character that could end text or an attribute", () => {
    expect(escapeHtml(`<script>"x" & 'y'</script>`)).toBe(
      "&lt;script&gt;&quot;x&quot; &amp; &#39;y&#39;&lt;/script&gt;",
    );
  });
});

describe("pageHeaders", () => {
  it("allows no script, no remote resource, no framing, no caching and no referrer", () => {
    const headers = pageHeaders();

    expect(headers["content-security-policy"]).toMatch(/^default-src 'none'; style-src 'sha256-/);
    expect(headers["content-security-policy"]).toContain("form-action 'none'");
    expect(headers["content-security-policy"]).toContain("frame-ancestors 'none'");
    expect(headers["x-frame-options"]).toBe("DENY");
    expect(headers["cache-control"]).toBe("no-store");
    expect(headers["referrer-policy"]).toBe("no-referrer");
  });

  it("lets a form submit only to the targets given", () => {
    const headers = pageHeaders(["'self'", "https://claude.ai"]);

    expect(headers["content-security-policy"]).toContain("form-action 'self' https://claude.ai;");
  });
});

describe("renderPage", () => {
  it("escapes the title and keeps the body as given", () => {
    const html = renderPage("<Title>", "<p>body</p>");

    expect(html).toContain("<title>&lt;Title&gt;</title>");
    expect(html).toContain("<main><p>body</p></main>");
    expect(html).not.toMatch(/<script|src=|href=/);
  });
});

describe("writeHtmlPage", () => {
  it("writes the status, the page headers and the document", () => {
    const written: { status?: number; headers?: Record<string, string>; body?: string } = {};
    const response = {
      writeHead: (status: number, headers: Record<string, string>) =>
        Object.assign(written, { status, headers }),
      end: (body: string) => Object.assign(written, { body }),
    } as unknown as ServerResponse;

    writeHtmlPage(response, { status: 400, html: "<p>x</p>", formTargets: ["'self'"] });

    expect(written.status).toBe(400);
    expect(written.headers?.["content-security-policy"]).toContain("form-action 'self';");
    expect(written.body).toBe("<p>x</p>");
  });
});
