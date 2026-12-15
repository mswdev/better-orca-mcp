import {
  FAKE_OFFERS,
  FOREIGN_CHARACTER_OFFERS,
  fakePairingCode,
  fakePairingLink,
} from "./fake-offers.js";
import { FAKE_QR_UTF8_ROWS } from "./fake-qr.js";

/**
 * Seeded random text for property tests of the redactor: prose, base64 runs of every length from 1 to
 * {@link LONGEST_RUN}, base64 JSON with and without credentials, runs around `eyJ`, pieces of
 * fake pairing codes, percent escapes, separators, web addresses, flags and registered secrets,
 * glued together or apart. Every value is fake.
 */

/** A source of numbers from 0 up to but not including 1. */
export type RandomSource = () => number;

/** The longest base64 run the generator writes on its own. */
export const LONGEST_RUN = 200;

/** Literal secrets a property test registers, all 12 characters or more. */
export const FAKE_REGISTERED_SECRETS: readonly string[] = [
  "fake-registered-secret-0001",
  "RmFrZVJlZ2lzdGVyZWRTZWNyZXQ",
  "fake-multi-line-secret-part-one\nfake-multi-line-secret-part-two",
];

/** Constants of mulberry32, a small seeded generator. */
const MULBERRY_INCREMENT = 0x6d2b79f5;
const MULBERRY_SHIFTS = [15, 7, 14] as const;
const MULBERRY_ODD = 61;
const UINT32_RANGE = 2 ** 32;

/**
 * A seeded source of random numbers (mulberry32), so every run sees the same text.
 *
 * @param seed - Any 32-bit integer.
 * @returns A function that returns the next number from 0 up to but not including 1.
 */
export function seededRandom(seed: number): RandomSource {
  let state = seed >>> 0;
  return () => {
    state = (state + MULBERRY_INCREMENT) >>> 0;
    let mixed = Math.imul(state ^ (state >>> MULBERRY_SHIFTS[0]), state | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> MULBERRY_SHIFTS[1]), mixed | MULBERRY_ODD);
    return ((mixed ^ (mixed >>> MULBERRY_SHIFTS[2])) >>> 0) / UINT32_RANGE;
  };
}

/** The characters of a base64 or base64url run. */
const RUN_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/_-";

/** Words of prose, short and long, some of them base64-looking. */
const WORDS = [
  "the",
  "of",
  "a",
  "rows",
  "redaction",
  "internationalization",
  "configuration",
  "responsibility",
  "eyJ",
  "owr1",
  "ss2",
  "orca",
  "token",
  "pairing",
  "Bearer",
  "naïve",
  "日本語",
  "x",
  "AAAAAAAAAAAA",
];

/** What may sit between two fragments; the empty string glues them together. */
const SEPARATORS = [
  ...[" ", " ", " ", "", "", "\n", "\r\n", "\t", ".", ",", ":", ";", "=", "==", "&", "?", "#"],
  ...['"', "'", "/", "-", "_", "+", "%", "(", ")", "[", "]", "{", "}", "<", ">", "|", "\\", "é"],
  "😀",
];

/** Percent escapes and things that look like them. */
const PERCENT_ESCAPES = ["%3D", "%3d", "%2F", "%2B", "%41", "%ee", "%e", "%4G", "%%", "%3"];

/** What may come just before base64 JSON. */
const JSON_LEADS = [
  ...["", "x-", "x_", "x", "A", "9", "+", "/", "-", "_", "=", ".", "%3D", "%41", "%ee", "%4G"],
  ...["owr1_", "ss2.", "orca.linear.v1."],
];

/** Keys of the JSON objects the generator encodes: ordinary, cursor and credential names. */
const JSON_KEYS = [
  ...["page", "cursor", "id", "v", "d", "s", "i", "p", "c", "workspaceId", "note", "endpoint"],
  ...["token", "accessToken", "password", "pairingCode", "publicKeyB64", "deviceToken"],
];

/** Values of those keys. */
const JSON_VALUES: readonly unknown[] = [
  ...[1, 2, 1200, true, null, "run-1", "checkpoint-1", "workspace-1", "provider-cursor"],
  ...["fake-token-value-0001", "wss://orca.example.com:6768", "hello there, world"],
];

/** Credential-free JSON for the base64 text of a header in a fake JWT. */
const FAKE_JWT_HEADER = { alg: "HS256", typ: "JWT" };

/** The most fragments in one string. */
const MOST_FRAGMENTS = 8;

/** The longest run after a percent escape. */
const LONGEST_RUN_AFTER_ESCAPE = 30;

/** The most keys in one encoded JSON object. */
const MOST_JSON_KEYS = 3;

/** The longest extra segment after a fake JWT's payload. */
const LONGEST_EXTRA_SEGMENT = 8;

/** A credential value in a flag, header or address: its shortest length, and how much longer. */
const SHORTEST_CREDENTIAL = 8;
const CREDENTIAL_LENGTH_SPREAD = 40;

/** The two encodings of base64 JSON. */
const ENCODINGS = ["base64", "base64url"] as const;

/** The most characters after `eyJ` in a short JSON-looking run, around the 16 that count. */
const MOST_CHARACTERS_AFTER_JSON_START = 20;

/** The shortest and longest runs near the 12-character threshold. */
const THRESHOLD_RUN_LENGTHS = [10, 11, 12, 13, 14];

/** The fake pairing codes and links whose pieces the generator cuts. */
const CODES = [...FAKE_OFFERS, ...FOREIGN_CHARACTER_OFFERS].map(fakePairingCode);
const LINKS = [...FAKE_OFFERS, ...FOREIGN_CHARACTER_OFFERS].map(fakePairingLink);

/** Makes one fragment of a string. */
type FragmentMaker = (random: RandomSource) => string;

/** Every kind of fragment, each as likely as the others. */
const FRAGMENT_MAKERS: readonly FragmentMaker[] = [
  (random) => pick(random, WORDS),
  (random) => pick(random, WORDS),
  (random) => run(random, lengthUpTo(random, LONGEST_RUN)),
  (random) => run(random, pick(random, THRESHOLD_RUN_LENGTHS)),
  (random) => pick(random, JSON_LEADS) + encodedJson(random),
  (random) => pick(random, JSON_LEADS) + shortJsonLookalike(random),
  (random) =>
    `${pick(random, PERCENT_ESCAPES)}${run(random, lengthUpTo(random, LONGEST_RUN_AFTER_ESCAPE))}`,
  (random) => cut(random, pick(random, CODES)),
  (random) => cut(random, pick(random, LINKS)),
  (random) => cut(random, pick(random, FAKE_REGISTERED_SECRETS)),
  (random) => pick(random, FAKE_REGISTERED_SECRETS),
  (random) => structured(random),
  (random) => pick(random, FAKE_QR_UTF8_ROWS),
];

/**
 * One random string of a few fragments, each followed by a separator or glued to the next.
 *
 * @param random - The source of randomness.
 * @returns A string of fake text.
 */
export function randomRedactionInput(random: RandomSource): string {
  const count = 1 + Math.floor(random() * MOST_FRAGMENTS);
  let text = "";
  for (let index = 0; index < count; index += 1) {
    text += pick(random, FRAGMENT_MAKERS)(random) + pick(random, SEPARATORS);
  }
  return text;
}

/** A length from 1 to `most`, chosen at random. */
function lengthUpTo(random: RandomSource, most: number): number {
  return 1 + Math.floor(random() * most);
}

/** One item of a list, chosen at random. */
function pick<T>(random: RandomSource, items: ArrayLike<T>): T {
  return items[Math.floor(random() * items.length)];
}

/** A run of base64 and base64url characters. */
function run(random: RandomSource, length: number): string {
  let text = "";
  for (let index = 0; index < length; index += 1) {
    text += pick(random, RUN_ALPHABET);
  }
  return text;
}

/** A piece of a text from a random start to a random end. */
function cut(random: RandomSource, text: string): string {
  const start = Math.floor(random() * text.length);
  const end = start + 1 + Math.floor(random() * (text.length - start));
  return text.slice(start, end);
}

/** Base64 or base64url of a small JSON object, sometimes padded, cut short or made a JWT. */
function encodedJson(random: RandomSource): string {
  const entries = Array.from({ length: lengthUpTo(random, MOST_JSON_KEYS) }, () => [
    pick(random, JSON_KEYS),
    pick(random, JSON_VALUES),
  ]);
  const json = JSON.stringify(Object.fromEntries(entries));
  const encoded = Buffer.from(json).toString(pick(random, ENCODINGS));
  const shapes: readonly (() => string)[] = [
    () => encoded,
    () => encoded.replace(/=+$/, ""),
    () => cut(random, encoded),
    () => `${Buffer.from(JSON.stringify(FAKE_JWT_HEADER)).toString("base64url")}.${encoded}.c2ln`,
    () => `${encoded}.${run(random, lengthUpTo(random, LONGEST_EXTRA_SEGMENT))}.=`,
  ];
  return pick(random, shapes)();
}

/** `eyJ` and a few run characters: base64 JSON only from 16 characters after `eyJ`. */
function shortJsonLookalike(random: RandomSource): string {
  return `eyJ${run(random, Math.floor(random() * (MOST_CHARACTERS_AFTER_JSON_START + 1)))}`;
}

/** A credential in the shapes the strict level knows: flags, headers, addresses, keys. */
function structured(random: RandomSource): string {
  const value = run(random, SHORTEST_CREDENTIAL + Math.floor(random() * CREDENTIAL_LENGTH_SPREAD));
  const shapes = [
    `token=${value}`,
    `--pairing-code ${value}`,
    `Authorization: Bearer ${value}`,
    `"accessToken":"${value}"`,
    `https://orca.example.com/p?code=${value}&pageToken=${encodedJson(random)}#pairing=${value}`,
    `ws://127.0.0.1:9222/devtools/browser/${"0123456789abcdef".repeat(2)}`,
    `orca://pair?code=${value}`,
    `orca%3A%2F%2Fpair%3Fcode%3D${value}`,
    `{"pageToken":"${encodedJson(random)}"}`,
  ];
  return pick(random, shapes);
}
