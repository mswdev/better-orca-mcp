import type { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  addConsumedRefreshTokens,
  openMemoryOAuthDatabase,
} from "../../test-support/oauth-storage.js";
import { createModelAdapterFactory } from "./model-adapter.js";
import { MAX_CONSUMED_REFRESH_TOKENS_PER_GRANT } from "./storage-limits.js";

/**
 * What one refresh costs the used-token store, read from SQLite's query plans rather than timed:
 * the statements the adapter runs for the library's `find` and `consume` of a live refresh
 * token, and those of the triggers they fire, each reading at most one row of each table it
 * touches, however many used tokens the grant and the store hold.
 */

const START_MS = 1_800_000_000_000;
const THIRTY_DAYS_S = 30 * 24 * 60 * 60;
const MILLISECONDS_PER_SECOND = 1000;
const GRANT = "grant-a";
const OTHER_GRANT = "grant-b";
const CLIENT_ID = "https://client.example.com/oauth/client.json";
/** Used tokens of other grants in the full store: enough to show nothing reads them. */
const OTHER_GRANTS_USED = 100_000;
/**
 * A plan step that reads at most one row: a search by a whole primary key. `oauth_record`'s is
 * (model, record_key), which SQLite keeps as an index of its own; every other table's is one
 * column. A count or a range read, such as one over a grant's used tokens, is not one of these.
 */
const ONE_ROW_STEP =
  /^SEARCH \w+ USING ((INTEGER )?PRIMARY KEY \(\w+=\?\)|(COVERING )?INDEX sqlite_autoindex_oauth_record_1 \(model=\? AND record_key=\?\))$/;
/** A trigger's body: its statements between BEGIN and END. */
const TRIGGER_BODY = /\bBEGIN\b([\s\S]*)\bEND$/;

/** A connection that records the text of every statement prepared on it. */
function recording(database: DatabaseSync): { database: DatabaseSync; statements: string[] } {
  const statements: string[] = [];
  const proxy = new Proxy(database, {
    get(target, property) {
      if (property === "prepare") {
        return (sql: string) => {
          statements.push(sql);
          return target.prepare(sql);
        };
      }
      const value: unknown = Reflect.get(target, property, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  return { database: proxy, statements };
}

/** The steps of a statement's query plan. */
function planOf(database: DatabaseSync, sql: string): string[] {
  return database
    .prepare(`EXPLAIN QUERY PLAN ${sql}`)
    .all()
    .map((row) => String(row.detail));
}

/** The statements of a trigger's body, with its `new.` and `old.` values as parameters. */
function triggerStatements(database: DatabaseSync, name: string): string[] {
  const row = database.prepare("SELECT sql FROM sqlite_schema WHERE name = ?").get(name) as {
    sql: string;
  };
  const body = TRIGGER_BODY.exec(row.sql)?.[1] ?? "";
  return body
    .split(";")
    .map((statement) => statement.trim().replace(/\b(new|old)\.\w+/g, "?"))
    .filter((statement) => statement.length > 0);
}

describe("what one refresh costs the store of used tokens", () => {
  let database: DatabaseSync;

  beforeEach(() => {
    database = openMemoryOAuthDatabase();
  });

  afterEach(() => {
    database.close();
  });

  /** Approves a grant with one live refresh token, and gives it and others used tokens. */
  async function approveWithUsed(used: number, othersUsed: number): Promise<void> {
    const factory = createModelAdapterFactory({ database, now: () => START_MS });
    const grant = { accountId: "operator", clientId: CLIENT_ID, openid: { scope: "" } };
    await factory("Grant").upsert(GRANT, grant, THIRTY_DAYS_S);
    await factory("Grant").upsert(OTHER_GRANT, grant, THIRTY_DAYS_S);
    const payload = { grantId: GRANT, clientId: CLIENT_ID, accountId: "operator" };
    await factory("RefreshToken").upsert("live-token", payload, THIRTY_DAYS_S);
    const expiresAt = START_MS + THIRTY_DAYS_S * MILLISECONDS_PER_SECOND;
    addConsumedRefreshTokens(database, { grantId: GRANT, count: used, expiresAt });
    addConsumedRefreshTokens(database, { grantId: OTHER_GRANT, count: othersUsed, expiresAt });
  }

  /** The statements the adapter prepares to find the live token and use it up. */
  async function statementsOfOneRefresh(): Promise<string[]> {
    const recorder = recording(database);
    const factory = createModelAdapterFactory({ database: recorder.database, now: () => START_MS });
    const tokens = factory("RefreshToken");

    await tokens.find("live-token");
    await tokens.consume("live-token");
    return recorder.statements;
  }

  it("runs the same statements for an empty store and for one at the bounds", async () => {
    await approveWithUsed(0, 0);
    const empty = await statementsOfOneRefresh();
    database.close();
    database = openMemoryOAuthDatabase();
    await approveWithUsed(MAX_CONSUMED_REFRESH_TOKENS_PER_GRANT - 2, OTHER_GRANTS_USED);

    const full = await statementsOfOneRefresh();

    expect(full).toEqual(empty);
    expect(full).toHaveLength(7);
  });

  it("reads at most one row of each table in every statement it runs", async () => {
    await approveWithUsed(MAX_CONSUMED_REFRESH_TOKENS_PER_GRANT - 2, OTHER_GRANTS_USED);

    const plans = (await statementsOfOneRefresh()).flatMap((sql) => planOf(database, sql));

    expect(plans.length).toBeGreaterThan(0);
    expect(plans.filter((step) => !ONE_ROW_STEP.test(step))).toEqual([]);
  });

  it.each(["consumed_refresh_token_counted_in", "consumed_refresh_token_counted_out"])(
    "reads at most one row of each table in every statement of the trigger %s",
    (trigger) => {
      const statements = triggerStatements(database, trigger);

      const plans = statements.flatMap((sql) => planOf(database, sql));

      expect(statements.length).toBeGreaterThan(1);
      expect(plans.filter((step) => !ONE_ROW_STEP.test(step))).toEqual([]);
    },
  );
});
