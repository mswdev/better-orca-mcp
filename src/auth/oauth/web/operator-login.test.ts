import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  openTemporaryOAuthStore,
  type TemporaryOAuthStore,
} from "../../../test-support/oauth-storage.js";
import { openOAuthDatabase } from "../oauth-database.js";
import { LOGIN_LOCKOUT_MS, MAX_FAILED_LOGINS, OperatorLogin } from "./operator-login.js";

const PASSWORD = "fake-operator-password";
const START_MS = 1_800_000_000_000;

describe("OperatorLogin", () => {
  let store: TemporaryOAuthStore;
  let now: number;

  beforeEach(() => {
    store = openTemporaryOAuthStore();
    now = START_MS;
  });

  afterEach(() => {
    store.remove();
  });

  /** A check on the store's database, on the test clock. */
  function login(database = store.database): OperatorLogin {
    return new OperatorLogin({ database, password: PASSWORD, now: () => now });
  }

  /** Types wrong passwords. */
  function failTimes(check: OperatorLogin, times: number): void {
    for (let attempt = 0; attempt < times; attempt += 1) {
      check.check("wrong");
    }
  }

  it("accepts the password", () => {
    expect(login().check(PASSWORD)).toEqual({ kind: "accepted" });
  });

  it("counts down the attempts left after a wrong password", () => {
    const check = login();

    expect(check.check("wrong")).toEqual({ kind: "refused", attemptsLeft: MAX_FAILED_LOGINS - 1 });
    expect(check.check("")).toEqual({ kind: "refused", attemptsLeft: MAX_FAILED_LOGINS - 2 });
  });

  it("locks at the limit and refuses the right password while locked", () => {
    const check = login();
    failTimes(check, MAX_FAILED_LOGINS - 1);

    const last = check.check("wrong");
    const right = check.check(PASSWORD);

    const lockedUntil = START_MS + LOGIN_LOCKOUT_MS;
    expect(last).toEqual({ kind: "locked", lockedUntil });
    expect(right).toEqual({ kind: "locked", lockedUntil });
    expect(check.lockedUntil()).toBe(lockedUntil);
  });

  it("opens again when the lockout ends, with a fresh count", () => {
    const check = login();
    failTimes(check, MAX_FAILED_LOGINS);

    now = START_MS + LOGIN_LOCKOUT_MS;

    expect(check.lockedUntil()).toBeUndefined();
    expect(check.check("wrong")).toEqual({ kind: "refused", attemptsLeft: MAX_FAILED_LOGINS - 1 });
  });

  it("resets the count after the right password", () => {
    const check = login();
    failTimes(check, MAX_FAILED_LOGINS - 1);

    check.check(PASSWORD);

    expect(check.check("wrong")).toEqual({ kind: "refused", attemptsLeft: MAX_FAILED_LOGINS - 1 });
  });

  it("uses the real clock by default", () => {
    const check = new OperatorLogin({ database: store.database, password: PASSWORD });

    expect(check.check(PASSWORD)).toEqual({ kind: "accepted" });
  });

  it("keeps a lockout across a restart", () => {
    failTimes(login(), MAX_FAILED_LOGINS);
    store.database.close();

    const reopened = openOAuthDatabase(store.databasePath);
    const afterRestart = login(reopened).check(PASSWORD);
    reopened.close();

    expect(afterRestart).toEqual({ kind: "locked", lockedUntil: START_MS + LOGIN_LOCKOUT_MS });
  });
});
