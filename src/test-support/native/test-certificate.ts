/**
 * TEST SUPPORT ONLY: a self-signed certificate for `127.0.0.1`, made for one test run with the
 * `openssl` command, and a way to make Node's TLS clients trust it until the test is done. No key
 * is kept in the repository: the key lives in a temporary directory only until it is read back.
 */
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getCACertificates, setDefaultCACertificates } from "node:tls";
import { promisify } from "node:util";
import type { StandInCertificate } from "./paired-runtime-stand-in.js";

const run = promisify(execFile);

/** Days the certificate is valid: it lives for one test run. */
const VALID_DAYS = "1";

/**
 * Makes a P-384 key and a certificate for `127.0.0.1` that signs itself.
 *
 * @returns The key and certificate, in PEM.
 * @throws {Error} When `openssl` is missing or fails: a test that needs `wss:` fails rather than skips.
 */
export async function createTestCertificate(): Promise<StandInCertificate> {
  const directory = await mkdtemp(join(tmpdir(), "stand-in-certificate-"));
  const keyPath = join(directory, "key.pem");
  const certPath = join(directory, "cert.pem");
  try {
    await run("openssl", opensslArguments(keyPath, certPath));
    return { key: await readFile(keyPath, "utf8"), cert: await readFile(certPath, "utf8") };
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

/** `openssl req`'s arguments for a self-signed P-384 certificate for `127.0.0.1`. */
function opensslArguments(keyPath: string, certPath: string): string[] {
  return [
    "req",
    "-x509",
    "-newkey",
    "ec",
    "-pkeyopt",
    "ec_paramgen_curve:secp384r1",
    "-nodes",
    "-keyout",
    keyPath,
    "-out",
    certPath,
    "-days",
    VALID_DAYS,
    "-subj",
    "/CN=127.0.0.1",
    "-addext",
    "subjectAltName=IP:127.0.0.1",
  ];
}

/**
 * Adds a certificate to the authorities Node's TLS clients trust by default.
 *
 * @param cert - The certificate, in PEM.
 * @returns A function that puts the default authorities back as they were.
 */
export function trustTestCertificate(cert: string): () => void {
  const before = getCACertificates("default");
  setDefaultCACertificates([...before, cert]);
  return () => setDefaultCACertificates(before);
}
