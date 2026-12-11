import { generateKeyPair, randomBytes, randomUUID } from "node:crypto";
import { access, chmod, link, readFile, rm, writeFile } from "node:fs/promises";
import { promisify } from "node:util";
import type { JWKS } from "oidc-provider";
import { z } from "zod";
import { DATA_FILE_MODE } from "../../config/data-layout.js";

/**
 * The OAuth server's own secrets, kept in one JSON file (`DataLayout.oauthKeys`, mode 0600):
 *
 * - cookie keys, which sign the provider's cookies (oidc-provider's `cookies.keys`, a keygrip
 *   list), so a login or consent in progress survives a restart;
 * - one RS256 signing key (oidc-provider's `jwks`). Access tokens are opaque and no ID token is
 *   issued, but the provider still needs a key for the algorithms clients may register: a
 *   client's `id_token_signed_response_alg` defaults to RS256 (`lib/helpers/defaults.js`) and is
 *   validated against the keys present (`lib/helpers/client_schema.js`). Without this file the
 *   provider would fall back to its published development keys.
 *
 * Keys are created once, on first start, and never rotated by this build.
 */

const KEY_FILE_VERSION = 1;
/** Bytes of randomness in one cookie key. */
const COOKIE_KEY_BYTES = 32;
/** A cookie key's base64url length: 32 bytes. */
const MIN_COOKIE_KEY_LENGTH = 43;
/** Bytes of randomness in a key id. */
const KEY_ID_BYTES = 16;
/** RSA modulus size of the signing key. */
const RSA_MODULUS_BITS = 2048;

/** What the OAuth server signs with. */
export interface OAuthKeys {
  /** For oidc-provider's `cookies.keys`. */
  readonly cookieKeys: readonly string[];
  /** For oidc-provider's `jwks`: private keys. */
  readonly jwks: JWKS;
}

/** One base64url field of an RSA private key. */
const KeyPart = z.string().min(1);

/** A private RSA signing key as `KeyObject.export({ format: "jwk" })` writes it, plus its use. */
const RsaSigningKeySchema = z.strictObject({
  kty: z.literal("RSA"),
  alg: z.literal("RS256"),
  use: z.literal("sig"),
  kid: KeyPart,
  n: KeyPart,
  e: KeyPart,
  d: KeyPart,
  p: KeyPart,
  q: KeyPart,
  dp: KeyPart,
  dq: KeyPart,
  qi: KeyPart,
});

/** The key file. */
const KeyFileSchema = z.strictObject({
  version: z.literal(KEY_FILE_VERSION),
  cookieKeys: z.array(z.string().min(MIN_COOKIE_KEY_LENGTH)).min(1),
  jwks: z.strictObject({ keys: z.array(RsaSigningKeySchema).min(1) }),
});

const generateRsaKeyPair = promisify(generateKeyPair);

/**
 * Reads the key file, creating it with new keys when it does not exist. Creation is atomic and
 * safe against a second process doing the same: the keys are written to a private temporary
 * file and linked into place, and whoever links second reads the first one's keys.
 *
 * @param path - Absolute path of the key file; its directory must exist.
 * @returns The keys.
 * @throws Error naming the file, never its contents, when it cannot be created or read, or is
 *   not a valid key file.
 */
export async function loadOrCreateOAuthKeys(path: string): Promise<OAuthKeys> {
  if (!(await isPresent(path))) {
    await linkNewKeyFile(path, await generateKeys());
  }
  return parseKeyFile(path, await readKeyText(path));
}

/** New cookie keys and a new signing key. */
async function generateKeys(): Promise<z.infer<typeof KeyFileSchema>> {
  const { privateKey } = await generateRsaKeyPair("rsa", { modulusLength: RSA_MODULUS_BITS });
  const signingKey = {
    ...privateKey.export({ format: "jwk" }),
    kid: randomBytes(KEY_ID_BYTES).toString("base64url"),
    alg: "RS256",
    use: "sig",
  };
  return {
    version: KEY_FILE_VERSION,
    cookieKeys: [randomBytes(COOKIE_KEY_BYTES).toString("base64url")],
    jwks: { keys: [RsaSigningKeySchema.parse(signingKey)] },
  };
}

/**
 * Links a new key file into place unless one is already there. A failed link is not an error
 * here: either another process created the file first, and its keys are read next, or the file
 * is still missing, and reading it fails with an error that names it.
 */
async function linkNewKeyFile(path: string, keys: z.infer<typeof KeyFileSchema>): Promise<void> {
  const temporary = `${path}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, JSON.stringify(keys), {
      mode: DATA_FILE_MODE,
      flag: "wx",
      flush: true,
    });
    await chmod(temporary, DATA_FILE_MODE);
    await link(temporary, path).catch(() => undefined);
  } finally {
    await rm(temporary, { force: true });
  }
}

/** False only when the file certainly does not exist; any other doubt is left to the read. */
async function isPresent(path: string): Promise<boolean> {
  return access(path).then(
    () => true,
    (error: NodeJS.ErrnoException) => error.code !== "ENOENT",
  );
}

/** The file's text, after tightening its mode to 0600. */
async function readKeyText(path: string): Promise<string> {
  try {
    const text = await readFile(path, "utf8");
    await chmod(path, DATA_FILE_MODE);
    return text;
  } catch {
    throw new Error(`The OAuth key file ${path} could not be read`);
  }
}

/** Validates the file's text; the errors name the file, never quote it. */
function parseKeyFile(path: string, text: string): OAuthKeys {
  let parsed: z.infer<typeof KeyFileSchema>;
  try {
    parsed = KeyFileSchema.parse(JSON.parse(text));
  } catch {
    throw new Error(
      `The OAuth key file ${path} is not valid. Remove it to create new keys; logins in progress then start again.`,
    );
  }
  return { cookieKeys: parsed.cookieKeys, jwks: parsed.jwks };
}
