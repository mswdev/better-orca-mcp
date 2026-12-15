import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  openTemporaryOAuthStore,
  type TemporaryOAuthStore,
} from "../../test-support/oauth-storage.js";
import {
  clearLoginState,
  countSourceCounters,
  EMPTY_LOGIN_COUNTER,
  readServerCounter,
  readSourceCounter,
  removeIdleSourceCounters,
  removeSourceCounter,
  writeServerCounter,
  writeSourceCounter,
} from "./login-state.js";
import { openOAuthDatabase } from "./oauth-database.js";

const NOW = 1_800_000_000_000;
const LATER = NOW + 60_000;
const SOURCE = "192.0.2.1";
const OTHER_SOURCE = "2001:db8:0:1::/64";

describe("login state", () => {
  let store: TemporaryOAuthStore;

  beforeEach(() => {
    store = openTemporaryOAuthStore();
  });

  afterEach(() => {
    store.remove();
  });

  it("starts with no failure, no lock and no source", () => {
    expect(readServerCounter(store.database)).toEqual(EMPTY_LOGIN_COUNTER);
    expect(readSourceCounter(store.database, SOURCE)).toBeUndefined();
    expect(countSourceCounters(store.database, "*")).toBe(0);
  });

  it("replaces the server-wide counter, leaving out what is not set", () => {
    writeServerCounter(store.database, { failures: 2, windowStartedAt: NOW });
    writeServerCounter(store.database, { failures: 0, lockedUntil: LATER });

    expect(readServerCounter(store.database)).toEqual({ failures: 0, lockedUntil: LATER });
  });

  it("keeps a source's counter apart from every other", () => {
    writeSourceCounter(store.database, SOURCE, { failures: 1, windowStartedAt: NOW });
    writeSourceCounter(store.database, SOURCE, { failures: 2, windowStartedAt: NOW });
    writeSourceCounter(store.database, OTHER_SOURCE, { failures: 0, lockedUntil: LATER });

    expect(readSourceCounter(store.database, SOURCE)).toEqual({
      failures: 2,
      windowStartedAt: NOW,
    });
    expect(readSourceCounter(store.database, OTHER_SOURCE)).toEqual({
      failures: 0,
      lockedUntil: LATER,
    });
    expect(countSourceCounters(store.database, "*")).toBe(2);
  });

  it("counts sources without the one left out", () => {
    writeSourceCounter(store.database, SOURCE, { failures: 1, windowStartedAt: NOW });
    writeSourceCounter(store.database, "*", { failures: 1, windowStartedAt: NOW });

    expect(countSourceCounters(store.database, "*")).toBe(1);
  });

  it("forgets one source", () => {
    writeSourceCounter(store.database, SOURCE, { failures: 1, windowStartedAt: NOW });

    removeSourceCounter(store.database, SOURCE);

    expect(readSourceCounter(store.database, SOURCE)).toBeUndefined();
  });

  it("forgets only sources whose window has ended and whose lock does not hold", () => {
    writeSourceCounter(store.database, "ended", { failures: 2, windowStartedAt: NOW });
    writeSourceCounter(store.database, "open", { failures: 2, windowStartedAt: LATER });
    writeSourceCounter(store.database, "locked", { failures: 0, lockedUntil: LATER + 1 });
    writeSourceCounter(store.database, "unlocked", { failures: 0, lockedUntil: LATER });

    removeIdleSourceCounters(store.database, { windowEndedBy: NOW, now: LATER });

    expect(readSourceCounter(store.database, "ended")).toBeUndefined();
    expect(readSourceCounter(store.database, "unlocked")).toBeUndefined();
    expect(readSourceCounter(store.database, "open")).toBeDefined();
    expect(readSourceCounter(store.database, "locked")).toBeDefined();
  });

  it("clears every count and lock, server-wide and per source, returning what it cleared", () => {
    writeServerCounter(store.database, { failures: 0, lockedUntil: LATER });
    writeSourceCounter(store.database, SOURCE, { failures: 0, lockedUntil: LATER });
    writeSourceCounter(store.database, OTHER_SOURCE, { failures: 3, windowStartedAt: NOW });

    const cleared = clearLoginState(store.database);

    expect(cleared).toEqual({
      server: { failures: 0, lockedUntil: LATER },
      sources: expect.arrayContaining([
        { failures: 0, lockedUntil: LATER },
        { failures: 3, windowStartedAt: NOW },
      ]),
    });
    expect(readServerCounter(store.database)).toEqual(EMPTY_LOGIN_COUNTER);
    expect(countSourceCounters(store.database, "*")).toBe(0);
  });

  it("keeps the counts across a restart", () => {
    writeServerCounter(store.database, { failures: 4, windowStartedAt: NOW });
    writeSourceCounter(store.database, SOURCE, { failures: 0, lockedUntil: LATER });
    store.database.close();

    const reopened = openOAuthDatabase(store.databasePath);

    expect(readServerCounter(reopened)).toEqual({ failures: 4, windowStartedAt: NOW });
    expect(readSourceCounter(reopened, SOURCE)).toEqual({ failures: 0, lockedUntil: LATER });
    reopened.close();
  });
});
