import { describe, expect, it } from "vitest";
import {
  MAX_CLIENT_ID_LENGTH,
  MAX_RECORD_ID_LENGTH,
  MODEL_STORAGE_RULES,
  OAuthStorageLimitError,
} from "./storage-limits.js";
import { fromStoredPayload, hashCredential, recordKey, toStoredRecord } from "./stored-record.js";

const ISSUER = "https://orca.example.com";
const INTERACTION_ID = "fake-interaction-uid-0123456789";
const SESSION_ID = "fake-session-cookie-value-0123456789";

/** An interaction payload that repeats its own id and carries its session's cookie value. */
function interactionPayload() {
  return {
    jti: INTERACTION_ID,
    kind: "Interaction",
    returnTo: `${ISSUER}/oauth/authorize/${INTERACTION_ID}`,
    session: { accountId: "operator", uid: "session-uid", cookie: SESSION_ID },
    params: { client_id: "client", state: "state-value" },
  };
}

describe("hashCredential", () => {
  it("is the SHA-256 of the value as lowercase hex", () => {
    expect(hashCredential("abc")).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
  });
});

describe("recordKey", () => {
  it("hashes the id of a credential model and keeps any other id", () => {
    expect(recordKey("AccessToken", "token-value")).toBe(hashCredential("token-value"));
    expect(recordKey("Grant", "grant-id")).toBe("grant-id");
  });
});

describe("toStoredRecord", () => {
  it("stores an interaction under its hash with no copy of its id or its session's cookie", () => {
    const record = toStoredRecord("Interaction", INTERACTION_ID, interactionPayload());

    expect(record.key).toBe(hashCredential(INTERACTION_ID));
    expect(record.payload).not.toContain(INTERACTION_ID);
    expect(record.payload).not.toContain(SESSION_ID);
    expect(record.payload).toContain("state-value");
  });

  it("restores the interaction's id, and only that, when found by it", () => {
    const record = toStoredRecord("Interaction", INTERACTION_ID, interactionPayload());

    const payload = fromStoredPayload("Interaction", record.payload, INTERACTION_ID);

    const { cookie: _dropped, ...sessionWithoutCookie } = interactionPayload().session;
    expect(payload).toEqual({ ...interactionPayload(), session: sessionWithoutCookie });
  });

  it("keeps a payload that holds the marker character exactly", () => {
    const payload = { jti: INTERACTION_ID, params: { state: "a\u0001b" } };
    const record = toStoredRecord("Interaction", INTERACTION_ID, payload);

    expect(fromStoredPayload("Interaction", record.payload, INTERACTION_ID)).toEqual(payload);
  });

  it("stores a grant as it is, under its own id", () => {
    const payload = { jti: "grant-id", kind: "Grant", clientId: "client", accountId: "operator" };

    const record = toStoredRecord("Grant", "grant-id", payload);

    expect(record).toEqual({
      key: "grant-id",
      grantId: undefined,
      clientId: "client",
      sessionUid: undefined,
      payload: JSON.stringify(payload),
    });
    expect(fromStoredPayload("Grant", record.payload, "grant-id")).toEqual(payload);
  });

  it("indexes a token by its grant and client, a client by its id and a session by its uid", () => {
    const token = toStoredRecord("AccessToken", "token", { grantId: "grant", clientId: "client" });
    const client = toStoredRecord("Client", "client-id", { client_id: "client-id" });
    const session = toStoredRecord("Session", SESSION_ID, { uid: "uid", jti: SESSION_ID });

    expect([token.grantId, token.clientId]).toEqual(["grant", "client"]);
    expect(client.clientId).toBe("client-id");
    expect(session.sessionUid).toBe("uid");
  });

  it("gives a session found by its uid no id", () => {
    const record = toStoredRecord("Session", SESSION_ID, { uid: "uid", jti: SESSION_ID });

    const payload = fromStoredPayload("Session", record.payload, undefined);

    expect(payload).toEqual({ uid: "uid" });
  });

  it.each([
    ["an empty id", ""],
    ["an id longer than the store keeps", "i".repeat(MAX_RECORD_ID_LENGTH + 1)],
  ])("refuses %s", (_case, id) => {
    expect(() => toStoredRecord("Grant", id, {})).toThrow(OAuthStorageLimitError);
  });

  it("refuses a client id longer than the policy layer accepts", () => {
    const clientId = `https://client.example.com/${"c".repeat(MAX_CLIENT_ID_LENGTH)}`;

    expect(() => toStoredRecord("Grant", "grant", { clientId })).toThrow(/client id is longer/);
  });

  it("refuses a payload larger than the model's limit without quoting it", () => {
    const large = "x".repeat(MODEL_STORAGE_RULES.Session.maxPayloadBytes);

    const store = () => toStoredRecord("Session", SESSION_ID, { uid: "uid", state: { large } });

    expect(store).toThrow(/A Session record is larger than the store keeps/);
  });
});

describe("fromStoredPayload", () => {
  it("refuses text that is not JSON without quoting it", () => {
    const read = () => fromStoredPayload("Grant", "{not json secret-looking", "grant");

    expect(read).toThrow("A stored Grant record could not be read");
  });
});
