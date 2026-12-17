import { test } from "node:test";
import assert from "node:assert/strict";
import { up } from "../../migrations/067_trip_assistance_requests.js";

test("067 adds a separate, idempotent assistance workflow without changing pause delivery", async () => {
  const queries = [];
  const conn = { query: async (sql) => { queries.push(sql.replace(/\s+/g, " ").trim()); return [{}]; } };
  await up(conn);
  assert.equal(queries.length, 1);
  assert.match(queries[0], /^CREATE TABLE IF NOT EXISTS trip_assistance_requests/);
  assert.match(queries[0], /status ENUM\('pending','under_review','reassignment_pending','resumed','cancelled'\)/);
  assert.match(queries[0], /UNIQUE KEY uq_trip_assistance_ticket \(ticket_id\)/);
  assert.doesNotMatch(queries[0], /ALTER TABLE trip_pauses/);
});
