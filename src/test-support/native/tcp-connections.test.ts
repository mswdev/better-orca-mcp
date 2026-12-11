import { describe, expect, it } from "vitest";
import { parseEstablishedConnections } from "./tcp-connections.js";

describe("parseEstablishedConnections", () => {
  it("keeps established rows and skips the header and other states", () => {
    const table = [
      "  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid",
      "   0: 0100007F:1A0B 00000000:0000 0A 00000000:00000000 00:00000000 00000000  1000",
      "   1: 0100007F:C350 0100007F:1A85 01 00000000:00000000 00:00000000 00000000  1000",
      "   2: 0100007F:C352 0100007F:1A85 06 00000000:00000000 03:00000000 00000000     0",
      "",
    ].join("\n");

    expect(parseEstablishedConnections(table)).toEqual(["0100007F:C350->0100007F:1A85"]);
  });
});
