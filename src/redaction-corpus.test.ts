import { afterEach, describe, expect, it } from "vitest";
import {
  clearSecretValues,
  REDACTED,
  redactContentText,
  redactLines,
  redactText,
  registerSecretValues,
} from "./redaction.js";
import {
  fixedBytes,
  LARGE_TEXTS,
  MUST_GO,
  MUST_SURVIVE,
  SHORT_ROWS,
} from "./test-support/redaction/corpus.js";
import {
  FAKE_REGISTERED_SECRETS,
  randomRedactionInput,
  seededRandom,
} from "./test-support/redaction/random-text.js";

/** How many random texts the property tests read, and their seed. */
const RANDOM_TEXTS = 4_000;
const RANDOM_SEED = 1;
/** How many consecutive random texts are read together as rows. */
const ROWS_PER_GROUP = 8;
/** Time for the random texts on a slow runner. */
const RANDOM_TEXTS_TIMEOUT_MS = 30_000;

describe("ordinary output", () => {
  it.each(MUST_SURVIVE)("keeps %s at the content level", (_name, line) => {
    expect(redactContentText(line)).toBe(line);
  });

  it.each(MUST_SURVIVE)("keeps %s at the strict level", (_name, line) => {
    expect(redactText(line)).toBe(line);
  });

  it("keeps every line when they are read together as rows", () => {
    const lines = MUST_SURVIVE.map(([, line]) => line);

    expect(redactLines(lines, "content")).toEqual(lines);
  });
});

describe("secrets among ordinary output", () => {
  it.each(MUST_GO)("removes %s at both levels", (_name, line, gone) => {
    for (const redacted of [redactText(line), redactContentText(line)]) {
      expect(redacted).toContain(REDACTED);
      expect(redacted.replaceAll(REDACTED, "")).not.toContain(gone);
    }
  });
});

describe("redaction time on rows", () => {
  afterEach(() => {
    clearSecretValues();
  });

  /** The same limit as the redactor's other timing tests: see their note. */
  const CPU_TIME_LIMIT_MS = 2_000;
  const MICROSECONDS_PER_MILLISECOND = 1_000;
  const ONE_MEBIBYTE = 1_048_576;

  it.each(LARGE_TEXTS)("redacts %s within the CPU-time limit at both levels", (_name, text) => {
    for (const level of ["strict", "content"] as const) {
      const before = process.threadCpuUsage();

      redactLines([text], level);

      expect(threadCpuMillisecondsSince(before)).toBeLessThan(CPU_TIME_LIMIT_MS);
    }
  });

  it("redacts 1 MiB of one-character rows with 100 long secrets registered, within the limit", () => {
    const secretCount = 100;
    const secretBytes = 525;
    registerSecretValues(
      Array.from({ length: secretCount }, (_unused, index) =>
        fixedBytes(secretBytes + index).toString("base64url"),
      ),
    );
    const rows = "a\nb ".repeat(ONE_MEBIBYTE / 4);

    for (const level of ["strict", "content"] as const) {
      const before = process.threadCpuUsage();

      redactLines([rows], level);

      expect(threadCpuMillisecondsSince(before)).toBeLessThan(CPU_TIME_LIMIT_MS);
    }
  });

  it("redacts 10,000 short rows as a list within the CPU-time limit at both levels", () => {
    for (const level of ["strict", "content"] as const) {
      const before = process.threadCpuUsage();

      redactLines(SHORT_ROWS, level);

      expect(threadCpuMillisecondsSince(before)).toBeLessThan(CPU_TIME_LIMIT_MS);
    }
  });

  /** The user and system CPU time this thread has used since `before`, in milliseconds. */
  function threadCpuMillisecondsSince(before: NodeJS.CpuUsage): number {
    const used = process.threadCpuUsage(before);
    return (used.user + used.system) / MICROSECONDS_PER_MILLISECOND;
  }
});

describe("random text", () => {
  afterEach(() => {
    clearSecretValues();
  });

  it(
    "is redacted the same way a second time, at both levels, alone and as rows",
    () => {
      registerSecretValues(FAKE_REGISTERED_SECRETS);
      const random = seededRandom(RANDOM_SEED);
      const texts = Array.from({ length: RANDOM_TEXTS }, () => randomRedactionInput(random));

      for (const level of ["strict", "content"] as const) {
        for (let start = 0; start < texts.length; start += ROWS_PER_GROUP) {
          const once = redactLines(texts.slice(start, start + ROWS_PER_GROUP), level);
          expect(redactLines(once, level), `${level}, texts from ${start}`).toEqual(once);
        }
      }
    },
    RANDOM_TEXTS_TIMEOUT_MS,
  );
});
