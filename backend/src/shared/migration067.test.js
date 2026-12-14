import test from "node:test";
import assert from "node:assert/strict";
import { up } from "../../migrations/067_unable_to_continue_requests.js";

test("migration 067 adds the request kind once and keeps existing pauses as ordinary pauses", async () => {
  let exists = false;
  const statements = [];
  const conn = {
    query: async (sql) => {
      statements.push(String(sql).replace(/\s+/g, " ").trim());
      if (String(sql).includes("information_schema.COLUMNS")) return [exists ? [{ COLUMN_NAME: "request_kind" }] : []];
      if (String(sql).includes("ALTER TABLE trip_pauses")) exists = true;
      return [{}];
    },
  };

  await up(conn);
  await up(conn);

  const alters = statements.filter((sql) => sql.startsWith("ALTER TABLE trip_pauses"));
  assert.equal(alters.length, 1);
  assert.match(alters[0], /ENUM\('pause','cannot_continue'\) NOT NULL DEFAULT 'pause'/);
});
