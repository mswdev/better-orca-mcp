import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  openTemporaryOAuthStore,
  type TemporaryOAuthStore,
} from "../../test-support/oauth-storage.js";
import {
  clearLoginState,
  INITIAL_LOGIN_STATE,
  readLoginState,
  writeLoginState,
} from "./login-state.js";
import { openOAuthDatabase } from "./oauth-database.js";

const LOCKED_UNTIL_MS = 1_800_000_000_000;

describe("login state", () => {
  let store: TemporaryOAuthStore;

  beforeEach(() => {
    store = openTemporaryOAuthStore();
  });

  afterEach(() => {
    store.remove();
  });

  it("clears the count and the lockout, returning what it replaced", () => {
    writeLoginState(store.database, { failures: 2, lockedUntil: LOCKED_UNTIL_MS });

    const previous = clearLoginState(store.database);

    expect(previous).toEqual({ failures: 2, lockedUntil: LOCKED_UNTIL_MS });
    expect(readLoginState(store.database)).toEqual(INITIAL_LOGIN_STATE);
  });

  it("starts with no failure and no lockout", () => {
    expect(readLoginState(store.database)).toEqual(INITIAL_LOGIN_STATE);
  });

  it("keeps a lockout across a restart", () => {
    writeLoginState(store.database, { failures: 5, lockedUntil: LOCKED_UNTIL_MS });
    store.database.close();

    const reopened = openOAuthDatabase(store.databasePath);
    const state = readLoginState(reopened);
    reopened.close();

    expect(state).toEqual({ failures: 5, lockedUntil: LOCKED_UNTIL_MS });
  });

  it("replaces the state, clearing the lockout", () => {
    writeLoginState(store.database, { failures: 5, lockedUntil: LOCKED_UNTIL_MS });

    writeLoginState(store.database, { failures: 0 });

    expect(readLoginState(store.database)).toEqual({ failures: 0 });
  });
});
