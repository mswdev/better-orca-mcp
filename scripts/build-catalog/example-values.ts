/**
 * Refuses generated text that holds an address, an email-shaped string or a UUID that is not one
 * of Orca's own examples. The catalog copies Orca's help text verbatim and is committed to a public
 * repository, so a value that names a real machine, person or runtime would be published. Orca's
 * examples describe no real setup; each is allowed exactly, as the placeholder paths are.
 */

/** One example value Orca's specs hold at the pin, and the spec file it comes from. */
export interface OrcaExampleValue {
  /** The exact string. */
  readonly value: string;
  /** The Orca spec file that holds it, relative to the Orca repository. */
  readonly source: string;
}

/** Example addresses in Orca's specs at the pin. */
export const ORCA_EXAMPLE_ADDRESSES: readonly OrcaExampleValue[] = [
  { value: "100.64.1.20", source: "src/cli/specs/pair.ts, src/cli/specs/serve.ts" },
];

/** Example email addresses and SSH remotes in Orca's specs at the pin. */
export const ORCA_EXAMPLE_EMAILS: readonly OrcaExampleValue[] = [
  { value: "ada@acme.dev", source: "src/cli/specs/google-files.ts" },
  { value: "ana@acme.dev", source: "src/cli/specs/google-write.ts" },
  { value: "sam@acme.dev", source: "src/cli/specs/google-files.ts, src/cli/specs/google-write.ts" },
  { value: "me@example.com", source: "src/cli/specs/google.ts" },
  { value: "me@gmail.com", source: "src/cli/specs/google.ts" },
  { value: "me@work.com", source: "src/cli/specs/google.ts" },
  { value: "me@gmail.example", source: "src/cli/specs/account.ts" },
  { value: "me@work.example", source: "src/cli/specs/account.ts" },
  { value: "git@github.com", source: "src/cli/specs/plugin-install.ts" },
  { value: "git@gitlab.com", source: "src/cli/specs/plugin-install.ts" },
];

/** Example UUIDs in Orca's specs at the pin. */
export const ORCA_EXAMPLE_UUIDS: readonly OrcaExampleValue[] = [
  {
    value: "03ef704c-b180-4b10-998d-e28fbd5de9a3",
    source: "src/cli/specs/project.ts, src/cli/specs/worktree-create.ts",
  },
  { value: "0d6f3f0e-6b0d-4b8e-9d4c-3f2a1b0c9d8e", source: "src/cli/specs/agent-conversations.ts" },
  { value: "3540ecf3-47c3-4876-b825-81bf5d6b3595", source: "src/cli/specs/agent-conversations.ts" },
  { value: "497bafa9-5a97-4f85-9e48-2b211b8f31fa", source: "src/cli/specs/automations.ts" },
  { value: "923e0ba3-43e8-4c3e-ba7c-086dbdc554ce", source: "src/cli/specs/linear-mcp.ts" },
];

/**
 * A dotted-quad IPv4 address that is not part of a longer dotted number (a version such as
 * `1.4.302.1`). Orca's prose names private ranges in shorthand (`10/8`, `172.16/12`), which has no
 * four octets and so never matches.
 */
const IPV4_ADDRESS = /(?<![\d.])\d{1,3}(?:\.\d{1,3}){3}(?![\d.]*\d)/g;
/** The largest value of one IPv4 octet. */
const MAX_OCTET = 255;
/** Addresses that name no machine: `0.0.0.0` (every interface) and loopback, `127.0.0.0/8`. */
const NON_IDENTIFYING_ADDRESS = /^(?:0\.0\.0\.0|127\.\d{1,3}\.\d{1,3}\.\d{1,3})$/;
/** An email-shaped string: a local part, `@`, and a domain ending in a letters-only label. */
const EMAIL_SHAPED = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}\b/g;
/** A UUID in its usual 8-4-4-4-12 hexadecimal form. */
const UUID = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;

/**
 * True for a dotted quad that is an IPv4 address naming a machine: every octet at most 255 (so not
 * a version such as `1.4.302.1`), and neither `0.0.0.0` nor loopback.
 */
function isIdentifyingAddress(found: string): boolean {
  const isAddress = found.split(".").every((octet) => Number(octet) <= MAX_OCTET);
  return isAddress && !NON_IDENTIFYING_ADDRESS.test(found);
}

/**
 * UUIDs that name nothing: the nil and max UUIDs (RFC 9562), which Zod writes into the pattern of
 * every `z.uuid()` parameter in the runtime-method catalog.
 */
const NON_IDENTIFYING_UUID = /^(?:0{8}-0{4}-0{4}-0{4}-0{12}|f{8}-f{4}-f{4}-f{4}-f{12})$/i;

/** True for a UUID that could name something: any but the nil and max UUIDs. */
function isIdentifyingUuid(found: string): boolean {
  return !NON_IDENTIFYING_UUID.test(found);
}

/** Every email-shaped string is checked against its list. */
function isAlwaysChecked(): boolean {
  return true;
}

/** The kinds of value checked: each pattern, which matches need a listing, and the list. */
const CHECKS = [
  {
    kind: "an address",
    pattern: IPV4_ADDRESS,
    needsListing: isIdentifyingAddress,
    allowed: ORCA_EXAMPLE_ADDRESSES,
  },
  {
    kind: "an email-shaped string",
    pattern: EMAIL_SHAPED,
    needsListing: isAlwaysChecked,
    allowed: ORCA_EXAMPLE_EMAILS,
  },
  { kind: "a UUID", pattern: UUID, needsListing: isIdentifyingUuid, allowed: ORCA_EXAMPLE_UUIDS },
] as const;

/** True when a found value is one of the listed examples, exactly. */
function isListed(found: string, allowed: readonly OrcaExampleValue[]): boolean {
  return allowed.some((example) => example.value === found);
}

/**
 * Throws when the text holds an IPv4 address other than `0.0.0.0`, loopback and the listed
 * examples, an email-shaped string that is not listed, or a UUID other than the nil and max UUIDs
 * that is not listed. The message names the kind of
 * value and the rule, never the value found.
 *
 * @param text - The generated text.
 * @throws Error naming the kind of value that is not allowed.
 */
export function assertOnlyExampleValues(text: string): void {
  for (const check of CHECKS) {
    const found = text.match(check.pattern) ?? [];
    const unlisted = found.filter(
      (value) => check.needsListing(value) && !isListed(value, check.allowed),
    );
    if (unlisted.length > 0) {
      throw new Error(
        `The generated catalog holds ${check.kind} that is not one of Orca's listed examples; review it and list it in scripts/build-catalog/example-values.ts if it is one.`,
      );
    }
  }
}
