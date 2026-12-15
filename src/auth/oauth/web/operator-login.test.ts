import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  openTemporaryOAuthStore,
  type TemporaryOAuthStore,
} from "../../../test-support/oauth-storage.js";
import {
  EMPTY_LOGIN_COUNTER,
  readServerCounter,
  readSourceCounter,
  writeServerCounter,
  writeSourceCounter,
} from "../login-state.js";
import { openOAuthDatabase } from "../oauth-database.js";
import { MAX_INTERACTIONS } from "../storage-limits.js";
import {
  type LoginOutcome,
  MAX_COUNTED_LOGIN_SOURCES,
  MAX_FAILED_LOGINS_PER_SERVER,
  MAX_FAILED_LOGINS_PER_SOURCE,
  MAX_PASSWORDS_PER_SIGN_IN,
  OperatorLogin,
  SERVER_LOCKOUT_MS,
  SERVER_WINDOW_MS,
  SHARED_LOGIN_SOURCE,
  SOURCE_LOCKOUT_MS,
  SOURCE_WINDOW_MS,
} from "./operator-login.js";

const PASSWORD = "fake-operator-password";
const WRONG = "fake-wrong-password";
const START_MS = 1_800_000_000_000;
const SIGN_IN_LIFETIME_MS = 10 * 60_000;
const STRANGER = "203.0.113.7";
const OPERATOR = "198.51.100.20";

describe("OperatorLogin", () => {
  let store: TemporaryOAuthStore;
  let now: number;
  let signIns: number;

  beforeEach(() => {
    store = openTemporaryOAuthStore();
    now = START_MS;
    signIns = 0;
  });

  afterEach(() => {
    store.remove();
  });

  /** A check on the store's database, on the test clock. */
  function login(database = store.database): OperatorLogin {
    return new OperatorLogin({ database, password: PASSWORD, now: () => now });
  }

  /** A new sign-in, alive for the library's interaction lifetime. */
  function newSignIn() {
    signIns += 1;
    return { id: `sign-in-${signIns}`, expiresAt: now + SIGN_IN_LIFETIME_MS };
  }

  /** One attempt in a sign-in from a source. */
  function attempt(
    check: OperatorLogin,
    password: string,
    from: { source: string; signIn: ReturnType<typeof newSignIn> },
  ): LoginOutcome {
    return check.check({ password, ...from });
  }

  /** Wrong passwords from a source, each sign-in taking as many as it accepts before the last. */
  function wrongPasswords(check: OperatorLogin, source: string, count: number): LoginOutcome[] {
    const outcomes: LoginOutcome[] = [];
    let signIn = newSignIn();
    for (let made = 0; made < count; made += 1) {
      if (made > 0 && made % (MAX_PASSWORDS_PER_SIGN_IN - 1) === 0) {
        signIn = newSignIn();
      }
      outcomes.push(attempt(check, WRONG, { source, signIn }));
    }
    return outcomes;
  }

  describe("one sign-in", () => {
    it("accepts the right password", () => {
      const outcome = attempt(login(), PASSWORD, { source: OPERATOR, signIn: newSignIn() });

      expect(outcome).toEqual({ kind: "accepted" });
    });

    it("counts down what the sign-in and the source still accept", () => {
      const outcome = attempt(login(), WRONG, { source: OPERATOR, signIn: newSignIn() });

      expect(outcome).toEqual({
        kind: "refused",
        signInAttemptsLeft: MAX_PASSWORDS_PER_SIGN_IN - 1,
        sourceAttemptsLeft: MAX_FAILED_LOGINS_PER_SOURCE - 1,
      });
    });

    it("ends at its third wrong password, then refuses even the right one without counting it", () => {
      const check = login();
      const from = { source: OPERATOR, signIn: newSignIn() };

      const outcomes = [1, 2, 3].map(() => attempt(check, WRONG, from));
      const counted = readSourceCounter(store.database, OPERATOR);
      const afterwards = [attempt(check, PASSWORD, from), attempt(check, WRONG, from)];

      expect(outcomes.map((outcome) => outcome.kind)).toEqual(["refused", "refused", "ended"]);
      expect(afterwards).toEqual([{ kind: "ended" }, { kind: "ended" }]);
      expect(readSourceCounter(store.database, OPERATOR)).toEqual(counted);
    });

    it("treats a missing password as a wrong one", () => {
      const outcome = attempt(login(), "", { source: OPERATOR, signIn: newSignIn() });

      expect(outcome.kind).toBe("refused");
    });
  });

  describe("per source", () => {
    it("locks a stranger's address after five wrong passwords; the operator elsewhere signs in", () => {
      const check = login();

      const outcomes = wrongPasswords(check, STRANGER, MAX_FAILED_LOGINS_PER_SOURCE);
      const operator = attempt(check, PASSWORD, { source: OPERATOR, signIn: newSignIn() });

      expect(outcomes.at(-1)).toEqual({
        kind: "locked",
        scope: "source",
        lockedUntil: START_MS + SOURCE_LOCKOUT_MS,
      });
      expect(operator).toEqual({ kind: "accepted" });
    });

    it("answers a locked source the same whether its password is right or wrong", () => {
      const check = login();
      wrongPasswords(check, STRANGER, MAX_FAILED_LOGINS_PER_SOURCE);

      const right = attempt(check, PASSWORD, { source: STRANGER, signIn: newSignIn() });
      const wrong = attempt(check, WRONG, { source: STRANGER, signIn: newSignIn() });

      expect(right).toEqual(wrong);
      expect(right).toMatchObject({ kind: "locked", scope: "source" });
    });

    it("ends a lock on time however many attempts are made while it holds", () => {
      const check = login();
      wrongPasswords(check, STRANGER, MAX_FAILED_LOGINS_PER_SOURCE);
      const serverCount = readServerCounter(store.database);

      for (let minute = 1; minute < SOURCE_LOCKOUT_MS / 60_000; minute += 1) {
        now = START_MS + minute * 60_000;
        wrongPasswords(check, STRANGER, MAX_FAILED_LOGINS_PER_SOURCE);
      }
      now = START_MS + SOURCE_LOCKOUT_MS;

      expect(readServerCounter(store.database)).toEqual(serverCount);
      expect(check.lockFor(STRANGER)).toBeUndefined();
      expect(attempt(check, PASSWORD, { source: STRANGER, signIn: newSignIn() })).toEqual({
        kind: "accepted",
      });
    });

    it("starts a new count when the window ends before the limit", () => {
      const check = login();
      wrongPasswords(check, STRANGER, MAX_FAILED_LOGINS_PER_SOURCE - 1);
      now += SOURCE_WINDOW_MS;

      const outcome = attempt(check, WRONG, { source: STRANGER, signIn: newSignIn() });

      expect(outcome).toMatchObject({
        kind: "refused",
        sourceAttemptsLeft: MAX_FAILED_LOGINS_PER_SOURCE - 1,
      });
    });

    it("forgets a source's count when its right password is given", () => {
      const check = login();
      wrongPasswords(check, OPERATOR, MAX_FAILED_LOGINS_PER_SOURCE - 1);

      attempt(check, PASSWORD, { source: OPERATOR, signIn: newSignIn() });

      expect(readSourceCounter(store.database, OPERATOR)).toBeUndefined();
    });

    it("tells the page which lock holds before anything is typed", () => {
      const check = login();
      wrongPasswords(check, STRANGER, MAX_FAILED_LOGINS_PER_SOURCE);

      expect(check.lockFor(STRANGER)).toEqual({
        scope: "source",
        lockedUntil: START_MS + SOURCE_LOCKOUT_MS,
      });
      expect(check.lockFor(OPERATOR)).toBeUndefined();
    });

    it("keeps a source's lock across a restart", () => {
      wrongPasswords(login(), STRANGER, MAX_FAILED_LOGINS_PER_SOURCE);
      store.database.close();
      const reopened = openOAuthDatabase(store.databasePath);

      const outcome = login(reopened).check({
        password: PASSWORD,
        source: STRANGER,
        signIn: newSignIn(),
      });

      reopened.close();
      expect(outcome).toMatchObject({ kind: "locked", scope: "source" });
    });
  });

  describe("server-wide backstop", () => {
    /** Wrong passwords from many sources, four each so that no source locks. */
    function spreadWrongPasswords(check: OperatorLogin, count: number): LoginOutcome[] {
      const perSource = MAX_FAILED_LOGINS_PER_SOURCE - 1;
      const outcomes: LoginOutcome[] = [];
      for (let source = 0; outcomes.length < count; source += 1) {
        const left = Math.min(perSource, count - outcomes.length);
        outcomes.push(...wrongPasswords(check, `192.0.2.${source}`, left));
      }
      return outcomes;
    }

    it("locks sign-in for everyone after a hundred wrong passwords from many sources", () => {
      const check = login();

      const outcomes = spreadWrongPasswords(check, MAX_FAILED_LOGINS_PER_SERVER);
      const operator = attempt(check, PASSWORD, { source: OPERATOR, signIn: newSignIn() });

      const lock = { kind: "locked", scope: "server", lockedUntil: START_MS + SERVER_LOCKOUT_MS };
      expect(outcomes.at(-1)).toEqual(lock);
      expect(operator).toEqual(lock);
      expect(check.lockFor(OPERATOR)).toEqual({ scope: "server", lockedUntil: lock.lockedUntil });
    });

    /**
     * Wrong passwords from `count` addresses, each spending its five as soon as its own lock ends,
     * every 15 minutes for an hour. Returns the last outcome of each round.
     */
    function roundsFromAddresses(check: OperatorLogin, count: number): LoginOutcome[] {
      const rounds: LoginOutcome[] = [];
      for (let round = 0; round * SOURCE_LOCKOUT_MS < SERVER_WINDOW_MS; round += 1) {
        now = START_MS + round * SOURCE_LOCKOUT_MS;
        for (let source = 0; source < count; source += 1) {
          const outcomes = wrongPasswords(check, `192.0.2.${source}`, MAX_FAILED_LOGINS_PER_SOURCE);
          rounds[round] = outcomes.at(-1) as LoginOutcome;
        }
      }
      return rounds;
    }

    it("is reached in 45 minutes by five addresses that each lock every 15 minutes", () => {
      const rounds = roundsFromAddresses(login(), 5);

      expect(rounds.map((outcome) => outcome.kind === "locked" && outcome.scope)).toEqual([
        "source",
        "source",
        "source",
        "server",
      ]);
      expect(rounds.at(-1)).toMatchObject({
        lockedUntil: START_MS + 3 * SOURCE_LOCKOUT_MS + SERVER_LOCKOUT_MS,
      });
    });

    it("is never reached by four addresses, whose count starts again each hour", () => {
      const check = login();

      const rounds = roundsFromAddresses(check, 4);
      now = START_MS + SERVER_WINDOW_MS;
      wrongPasswords(check, "192.0.2.0", 1);

      expect(
        rounds.every((outcome) => outcome.kind === "locked" && outcome.scope === "source"),
      ).toBe(true);
      expect(readServerCounter(store.database)).toEqual({ failures: 1, windowStartedAt: now });
    });

    it("stays open below the limit", () => {
      const check = login();

      spreadWrongPasswords(check, MAX_FAILED_LOGINS_PER_SERVER - 1);

      expect(attempt(check, PASSWORD, { source: OPERATOR, signIn: newSignIn() })).toEqual({
        kind: "accepted",
      });
    });

    it("counts nothing for a locked source, so one stranger never reaches it", () => {
      const check = login();

      wrongPasswords(check, STRANGER, MAX_FAILED_LOGINS_PER_SERVER * 2);

      expect(readServerCounter(store.database).failures).toBe(MAX_FAILED_LOGINS_PER_SOURCE);
      expect(check.lockFor(OPERATOR)).toBeUndefined();
    });

    it("ends on time under continued attempts, and starts a new window after its own", () => {
      const check = login();
      spreadWrongPasswords(check, MAX_FAILED_LOGINS_PER_SERVER);

      now += SERVER_LOCKOUT_MS - 1;
      spreadWrongPasswords(check, MAX_FAILED_LOGINS_PER_SERVER);
      now += 1;

      expect(check.lockFor(OPERATOR)).toBeUndefined();
      expect(readServerCounter(store.database)).toEqual({
        failures: 0,
        lockedUntil: START_MS + SERVER_LOCKOUT_MS,
      });
    });

    it("starts a new server-wide window once the last one has ended", () => {
      const check = login();
      spreadWrongPasswords(check, MAX_FAILED_LOGINS_PER_SERVER - 1);
      now += SERVER_WINDOW_MS;

      attempt(check, WRONG, { source: OPERATOR, signIn: newSignIn() });

      expect(readServerCounter(store.database)).toEqual({ failures: 1, windowStartedAt: now });
    });
  });

  describe("the table of sources at its maximum", () => {
    /** Fills the table with sources whose window is still open. */
    function fillTable(): void {
      for (let index = 0; index < MAX_COUNTED_LOGIN_SOURCES; index += 1) {
        writeSourceCounter(store.database, `source-${index}`, {
          failures: 1,
          windowStartedAt: now,
        });
      }
    }

    it("counts a new source in the shared count, which locks every new source together", () => {
      const check = login();
      fillTable();

      const outcomes = wrongPasswords(check, "new-1", MAX_FAILED_LOGINS_PER_SOURCE);

      expect(readSourceCounter(store.database, "new-1")).toBeUndefined();
      expect(outcomes.at(-1)).toMatchObject({ kind: "locked", scope: "source" });
      expect(check.lockFor("new-2")).toMatchObject({ scope: "source" });
      expect(check.lockFor("source-0")).toBeUndefined();
      expect(readSourceCounter(store.database, SHARED_LOGIN_SOURCE)).toMatchObject({
        lockedUntil: now + SOURCE_LOCKOUT_MS,
      });
    });

    it("keeps counting a source already in the table on its own", () => {
      const check = login();
      fillTable();

      attempt(check, WRONG, { source: "source-0", signIn: newSignIn() });

      expect(readSourceCounter(store.database, "source-0")?.failures).toBe(2);
    });

    it("never evicts a source whose window is open, and makes room once windows end", () => {
      const check = login();
      fillTable();
      now += SOURCE_WINDOW_MS;

      attempt(check, WRONG, { source: "new-1", signIn: newSignIn() });

      expect(readSourceCounter(store.database, "new-1")?.failures).toBe(1);
      expect(readSourceCounter(store.database, "source-0")).toBeUndefined();
    });
  });

  describe("the table of sign-ins at its maximum", () => {
    /** One wrong password in each of as many sign-ins as the table holds, each its own source. */
    function fillSignIns(check: OperatorLogin): void {
      for (let index = 0; index < MAX_INTERACTIONS; index += 1) {
        attempt(check, WRONG, { source: `source-${index}`, signIn: newSignIn() });
        writeServerCounter(store.database, EMPTY_LOGIN_COUNTER);
      }
    }

    it("ends a sign-in it cannot count at its first wrong password", () => {
      const check = login();
      fillSignIns(check);

      const outcome = attempt(check, WRONG, { source: OPERATOR, signIn: newSignIn() });

      expect(outcome).toEqual({ kind: "ended" });
    });

    it("counts new sign-ins again once old ones have expired", () => {
      const check = login();
      fillSignIns(check);
      now += SIGN_IN_LIFETIME_MS;

      const outcome = attempt(check, WRONG, { source: OPERATOR, signIn: newSignIn() });

      expect(outcome).toMatchObject({ kind: "refused", signInAttemptsLeft: 2 });
    });
  });

  it("uses the real clock by default", () => {
    const check = new OperatorLogin({ database: store.database, password: PASSWORD });

    const outcome = check.check({
      password: PASSWORD,
      source: OPERATOR,
      signIn: { id: "real-clock", expiresAt: Date.now() + SIGN_IN_LIFETIME_MS },
    });

    expect(outcome).toEqual({ kind: "accepted" });
  });
});
