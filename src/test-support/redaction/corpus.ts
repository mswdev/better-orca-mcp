import { createHash } from "node:crypto";
import {
  FAKE_OFFERS,
  FOREIGN_CHARACTER_OFFERS,
  fakePairingCode,
  fakePairingLink,
  wrapRows,
} from "./fake-offers.js";
import { FAKE_QR_UTF8_ROWS } from "./fake-qr.js";

/**
 * The redactor's corpus: ordinary output it must keep, secrets it must remove, and large inputs
 * its timing tests read. Every value is fake and built from fixed text, the same on every run.
 */

/** A digest of a fixed text, so every value below is the same on every run. */
function digest(algorithm: string, text: string): Buffer {
  return createHash(algorithm).update(text).digest();
}

/**
 * Deterministic bytes of any length: a chain of SHA-512 digests.
 *
 * @param length - How many bytes.
 * @returns The same bytes on every run.
 */
export function fixedBytes(length: number): Buffer {
  const blocks: Buffer[] = [];
  let total = 0;
  for (let index = 0; total < length; index += 1) {
    const block = digest("sha512", `fixed bytes ${index}`);
    blocks.push(block);
    total += block.length;
  }
  return Buffer.concat(blocks).subarray(0, length);
}

/** A length-prefixed field of an SSH public key. */
function sshField(value: Buffer): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(value.length);
  return Buffer.concat([length, value]);
}

/** An SSH public key line of a key type, with a body of fixed bytes. */
function sshKeyLine(type: string, body: Buffer): string {
  const blob = Buffer.concat([sshField(Buffer.from(type)), sshField(body)]);
  return `${type} ${blob.toString("base64")} dev@example.com`;
}

const RSA_MODULUS_BYTES = 257;
const ED25519_KEY_BYTES = 32;

/** Lines of ordinary output that every level must keep exactly as they are: a name and a line. */
export const MUST_SURVIVE: readonly (readonly [string, string])[] = [
  ["a git log header", `commit ${digest("sha1", "first commit").toString("hex")}`],
  ["a git log date", "Date:   Mon Dec 14 10:00:00 2026 +0000"],
  ["a one-line git log entry", "3f2a9c1 feat(catalog): classify the rest of Orca's methods (#34)"],
  ["a merge line", "Merge: 6ce5645 84ff3f6"],
  ["a UUID in a sentence", "session 7c9e6679-7425-40de-944b-e07fc1f90ae7 resumed"],
  ["a file path with a position", "src/backend/native/backend/request-pinning.ts:42:7"],
  [
    "a long file path",
    "/path/to/data/node_modules/.pnpm/@biomejs+cli-darwin-arm64@2.3.0/node_modules/@biomejs/cli-darwin-arm64/biome",
  ],
  ["a long identifier", "registerCredentialSecretsFromPairedRuntimeConnectionMetadata"],
  ["a long constant name", "ORCA_ORCHESTRATION_COMPATIBILITY_HOST_INCARNATION"],
  [
    "a sha512 integrity string",
    `"integrity": "sha512-${digest("sha512", "pkg").toString("base64")}"`,
  ],
  [
    "a sha256 integrity string",
    `integrity="sha256-${digest("sha256", "script").toString("base64")}"`,
  ],
  ["a sha256 in hex", digest("sha256", "file").toString("hex")],
  ["a sha256 in base64url", digest("sha256", "blob").toString("base64url")],
  ["an md5 in base64", `Content-MD5: ${digest("md5", "body").toString("base64")}`],
  ["an image digest", `image@sha256:${digest("sha256", "image").toString("hex")}`],
  ["an ed25519 public key", sshKeyLine("ssh-ed25519", fixedBytes(ED25519_KEY_BYTES))],
  ["an RSA public key", sshKeyLine("ssh-rsa", fixedBytes(RSA_MODULUS_BYTES))],
  [
    "a URL with a long query",
    "https://search.example.com/results?q=redaction+rows&page=2&sort=desc&filter=lang%3Aen&utm_source=newsletter&hint=abc123def456ghi789",
  ],
  [
    "a minified source line",
    '!function(e,t){"object"==typeof exports&&"undefined"!=typeof module?module.exports=t():(e=e||self).Example=t()}(this,function(){"use strict";return Object.freeze({__proto__:null})});',
  ],
  ["a Markdown table header", "| Name | Value | Notes |"],
  ["a Markdown table rule", "|------|-------|-------|"],
  ["a Markdown table row", "| inputTokens | 1200 | counted per turn |"],
  ["a progress bar", "████████████░░░░░░░░ 60% (1200/2000)"],
  ["an ASCII progress bar", "[=========>          ] 45%"],
  ["a PNG data address", `data:image/png;base64,${fixedBytes(48).toString("base64")}`],
  ["an ISO timestamp", "2026-12-14T10:00:00.000Z info started"],
  ["base64 of text with spaces", Buffer.from("hello there, world").toString("base64")],
];

/** Lines that every level must remove: a name, the line, and the part of it that must go. */
export const MUST_GO: readonly (readonly [string, string, string])[] = [
  [
    "a JWT",
    "Authorization header: eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJmYWtlIn0.ZmFrZS1zaWduYXR1cmU",
    "eyJhbGciOiJIUzI1NiJ9",
  ],
  ["a whole pairing link", `pair: ${fakePairingLink(FAKE_OFFERS[0])}`, "orca://pair"],
  ["a piece of a pairing code", `…${fakePairingCode(FAKE_OFFERS[1]).slice(77, 140)}…`, "C"],
  [
    "a piece of a code with a word glued to it",
    `Waiting${fakePairingCode(FAKE_OFFERS[2]).slice(300, 340)} done`,
    fakePairingCode(FAKE_OFFERS[2]).slice(310, 322),
  ],
  ...FOREIGN_CHARACTER_OFFERS.flatMap((offer): (readonly [string, string, string])[] => [
    [`a whole link of ${offer.name}`, `pair: ${fakePairingLink(offer)}`, "orca://pair"],
    [
      `the rest of a link of ${offer.name}, cut just before its foreign character`,
      `…${fakePairingCode(offer).slice(50)}`,
      fakePairingCode(offer).slice(60, 72),
    ],
  ]),
  ["a row of a QR code", FAKE_QR_UTF8_ROWS[3], "█"],
  // Space-free base64 of text made of the offer's characters reads as a piece of a code: removed
  // too, on purpose (see the redactor's documentation).
  ["space-free base64 of text", Buffer.from("Hello,World:done").toString("base64"), "SGVsbG8"],
];

/** Rows in a list of short rows: see {@link SHORT_ROWS}. */
const MANY_ROWS = 10_000;

/** One mebibyte, the size of most large inputs. */
const ONE_MEBIBYTE = 1_048_576;

/** The offers whose links {@link SHORT_ROWS} wraps. */
const SHORT_ROW_OFFERS = [...FAKE_OFFERS, ...FOREIGN_CHARACTER_OFFERS];

/** Ten thousand short rows: a wrapped link, a QR code and output, over and over. */
export const SHORT_ROWS: readonly string[] = Array.from({ length: MANY_ROWS }, (_unused, index) => {
  const link = wrapRows(fakePairingLink(SHORT_ROW_OFFERS[index % SHORT_ROW_OFFERS.length]), 40);
  const pool = [...link, ...FAKE_QR_UTF8_ROWS.slice(0, 4), `line ${index} of output`];
  return pool[index % pool.length];
});

/** Large texts the timing tests redact within a CPU-time limit: a name and the text. */
export const LARGE_TEXTS: readonly (readonly [string, string])[] = [
  ["a 1 MiB base64url row", fixedBytes((ONE_MEBIBYTE * 3) / 4).toString("base64url")],
  ["1 MiB of runs at the longest judged length", `${"QUFB".repeat(32_768)} `.repeat(8)],
  [
    "1 MiB of 12-character pieces",
    `${fakePairingCode(FAKE_OFFERS[0]).slice(0, 12)} `.repeat(80_000),
  ],
  ["10,000 short rows in one string", SHORT_ROWS.join("\n")],
  ["1 MiB of one-character rows", "a\nb ".repeat(ONE_MEBIBYTE / 4)],
  [
    "a 1 MiB run that stops short of its row's end, then a narrow row",
    `${"A".repeat(ONE_MEBIBYTE)}=\nok`,
  ],
  [
    "1 MiB of 11-character base64 rows, one long chain",
    (
      fixedBytes((ONE_MEBIBYTE * 3) / 4)
        .toString("base64url")
        .match(/.{1,11}/g) ?? []
    ).join("\n"),
  ],
  [
    "a credential's double-quoted value left open over 120,000 row breaks",
    `token="${"\r\v\f\u0085\u2028\u2029".repeat(20_000)}`,
  ],
  [
    "a credential's single-quoted value left open over 120,000 row breaks",
    `password='${"\u2029\u2028\u0085\f\v\r".repeat(20_000)}`,
  ],
];
