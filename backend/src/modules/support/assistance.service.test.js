import "../../config/env.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import db from "../../config/db.js";
import { decide } from "./assistance.service.js";

const context = { companyId: 7, branchId: 3 };
const user = { userId: 5, name: "Ana Reyes", email: "ana@example.test" };

test("an assistance decision requires a note for the driver before touching the database", async () => {
  const result = await decide({ context, user, ticketId: 41, decision: "resume", note: "  " });
  assert.equal(result.status, 400);
  assert.match(result.error, /note for the driver/i);
});

test("only Resume and Cancel are accepted; an in-transit reassign is refused before touching the database", async () => {
  const real = db.getConnection;
  db.getConnection = async () => { throw new Error("must not open a connection"); };
  try {
    const result = await decide({ context, user, ticketId: 41, decision: "reassign", note: "Send another truck" });
    assert.equal(result.status, 400);
    assert.match(result.error, /Resume trip or Stop trip/);
  } finally {
    db.getConnection = real;
  }
});

test("a decision on a trip that has already left in_transit is refused and points the office to Resolve", async () => {
  const real = db.getConnection;
  const calls = [];
  const conn = {
    beginTransaction: async () => calls.push("BEGIN"),
    commit: async () => calls.push("COMMIT"),
    rollback: async () => calls.push("ROLLBACK"),
    release: () => calls.push("RELEASE"),
    execute: async (sql) => {
      const q = String(sql).replace(/\s+/g, " ").trim();
      calls.push({ sql: q });
      if (q.includes("FROM trip_assistance_requests a")) {
        return [[{ id: 9, tripId: 31, driverId: 12, status: "under_review", tripNo: "TT-0031", tripStatus: "delivered" }]];
      }
      throw new Error(`unexpected: ${q}`);
    },
  };
  db.getConnection = async () => conn;
  try {
    const result = await decide({ context, user, ticketId: 41, decision: "cancel", note: "Stop here." });
    assert.equal(result.status, 409);
    assert.match(result.error, /Resolve the exception instead/);
    assert.ok(calls.includes("ROLLBACK") && !calls.includes("COMMIT"));
  } finally {
    db.getConnection = real;
  }
});

test("resume resolves the request and exception atomically while the trip remains in transit", async () => {
  const real = db.getConnection;
  const calls = [];
  const conn = {
    beginTransaction: async () => calls.push("BEGIN"),
    commit: async () => calls.push("COMMIT"),
    rollback: async () => calls.push("ROLLBACK"),
    release: () => calls.push("RELEASE"),
    execute: async (sql, params) => {
      const q = String(sql).replace(/\s+/g, " ").trim();
      calls.push({ sql: q, params });
      if (q.includes("FROM trip_assistance_requests a")) {
        return [[{ id: 9, tripId: 31, driverId: 12, status: "under_review", tripNo: "TT-0031", tripStatus: "in_transit" }]];
      }
      if (q.startsWith("INSERT INTO support_messages")) return [{ insertId: 77 }];
      return [{}];
    },
  };
  db.getConnection = async () => conn;
  try {
    const result = await decide({
      context, user, ticketId: 41, decision: "resume", note: "Mechanic cleared the unit.",
    });
    assert.equal(result.request.status, "resumed");
    assert.ok(calls.some((c) => c.sql?.startsWith("UPDATE trip_assistance_requests") && c.params[0] === "resumed"));
    assert.ok(calls.some((c) => c.sql?.includes("UPDATE support_tickets") && c.params[0] === "resolved"));
    assert.ok(calls.some((c) => c.sql?.includes("UPDATE operational_exceptions") && c.sql.includes("status = 'resolved'")));
    assert.ok(calls.some((c) => c.sql?.startsWith("INSERT INTO trip_status_history") && c.params.includes("ASSISTANCE_RESUME")));
    assert.ok(!calls.some((c) => c.sql?.startsWith("UPDATE trip_tickets")), "resume does not rewrite the in-transit lifecycle");
    assert.ok(calls.indexOf("COMMIT") > calls.findIndex((c) => c.sql?.startsWith("INSERT INTO trip_status_history")));
  } finally {
    db.getConnection = real;
  }
});

test("Operations can choose a controlled trip outcome for a general concern on the current in-transit assignment", async () => {
  const real = db.getConnection;
  const calls = [];
  const conn = {
    beginTransaction: async () => calls.push("BEGIN"),
    commit: async () => calls.push("COMMIT"),
    rollback: async () => calls.push("ROLLBACK"),
    release: () => calls.push("RELEASE"),
    execute: async (sql, params) => {
      const q = String(sql).replace(/\s+/g, " ").trim();
      calls.push({ sql: q, params });
      if (q.includes("FROM trip_assistance_requests a")) return [[]];
      if (q.includes("FROM support_tickets t") && q.includes("currentDriverId")) {
        return [[{ driverId: 12, currentDriverId: 12, tripId: 31, tripNo: "TT-0031", tripStatus: "in_transit" }]];
      }
      if (q.startsWith("INSERT INTO trip_assistance_requests")) return [{ insertId: 19 }];
      if (q.startsWith("INSERT INTO support_messages")) return [{ insertId: 77 }];
      return [{}];
    },
  };
  db.getConnection = async () => conn;
  try {
    const result = await decide({
      context, user, ticketId: 41, decision: "resume", note: "Continue to the destination.",
      createIfMissing: { tripId: 31 },
    });
    assert.equal(result.request.id, 19);
    assert.equal(result.request.status, "resumed");
    assert.ok(calls.some((c) => c.sql?.startsWith("INSERT INTO trip_assistance_requests")), "the generic concern is promoted inside the decision transaction");
    assert.ok(calls.some((c) => c.sql?.startsWith("UPDATE trip_assistance_requests") && c.params[0] === "resumed"));
    assert.ok(calls.indexOf("COMMIT") > calls.findIndex((c) => c.sql?.startsWith("INSERT INTO trip_assistance_requests")));
  } finally {
    db.getConnection = real;
  }
});

test("sensitive assistance decisions require their existing trip permissions too", async () => {
  const routes = await readFile(new URL("../operations/exceptions.routes.js", import.meta.url), "utf8");
  assert.match(routes, /assistance\/cancel[\s\S]*requirePermission\("exception\.resolve"\)[\s\S]*requirePermission\("trip\.cancel"\)/);
});

test("Stop trip ends a moving trip as returned, never cancelled, so the load stays accounted for", async () => {
  const real = db.getConnection;
  const calls = [];
  const conn = {
    beginTransaction: async () => calls.push("BEGIN"),
    commit: async () => calls.push("COMMIT"),
    rollback: async () => calls.push("ROLLBACK"),
    release: () => calls.push("RELEASE"),
    execute: async (sql, params) => {
      const q = String(sql).replace(/\s+/g, " ").trim();
      calls.push({ sql: q, params });
      if (q.includes("FROM trip_assistance_requests a")) {
        return [[{ id: 9, tripId: 31, driverId: 12, status: "under_review", tripNo: "TT-0031", tripStatus: "in_transit" }]];
      }
      if (q.startsWith("INSERT INTO support_messages")) return [{ insertId: 77 }];
      return [[]];
    },
  };
  db.getConnection = async () => conn;
  // Stop trip also ends any pause on the trip after the commit (endForTrip uses
  // db.execute): stub it too, so this test can never reach a real database
  const realExecute = db.execute;
  const afterCommit = [];
  db.execute = async (sql) => { afterCommit.push(String(sql)); return [[]]; };
  try {
    const result = await decide({ context, user, ticketId: 41, decision: "cancel", note: "Brakes failed. Tow truck is coming." });
    assert.ok(afterCommit.some((s) => s.includes("trip_pauses")), "any pause on the stopped trip is ended too");
    assert.equal(result.request.status, "cancelled");
    const sqls = calls.filter((c) => c.sql).map((c) => c.sql);
    assert.ok(sqls.includes("UPDATE trip_tickets SET status = 'returned' WHERE trip_ticket_id = ?"));
    assert.ok(!sqls.some((s) => /trip_tickets SET status = 'cancelled'/.test(s)), "a moving trip is never cancelled");
    assert.ok(sqls.some((s) => s.startsWith("UPDATE trip_assignments SET status = 'completed'")));
    const history = calls.find((c) => c.sql?.startsWith("INSERT INTO trip_status_history"));
    assert.deepEqual(history.params.slice(3, 5), ["returned", "RETURN_TRIP"]);
    assert.match(history.params[5], /^Stopped by the office after the driver asked for help: Brakes failed/);
    const message = calls.find((c) => c.sql?.startsWith("INSERT INTO support_messages"));
    assert.ok(message.params.some((p) => /Bring it back to the warehouse/.test(String(p))), "the driver is told to bring the load back");
    assert.ok(calls.indexOf("COMMIT") > calls.indexOf(history));
  } finally {
    db.getConnection = real;
    db.execute = realExecute;
  }
});
