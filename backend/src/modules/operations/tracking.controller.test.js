import "../../config/env.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import db from "../../config/db.js";
import {
  addTrackingPoint,
  activeTrips,
  GPS_ONLINE_TTL_MS,
  gpsStatusForRecordedAt,
} from "./tracking.controller.js";

const response = () => ({
  statusCode: 200,
  body: null,
  status(code) { this.statusCode = code; return this; },
  json(body) { this.body = body; return this; },
});

test("a missing location tells the user exactly what to turn on", async () => {
  const res = response();
  await addTrackingPoint({ context: {}, params: { id: "55" }, body: {} }, res);
  assert.equal(res.statusCode, 400);
  assert.equal(res.body.message, "Location is unavailable. Turn Location on, then try again.");
});

test("an invalid phone location gives a short recovery step and is not stored", async () => {
  const execute = db.execute;
  let touchedDatabase = false;
  try {
    db.execute = async () => { touchedDatabase = true; return [[]]; };
    const res = response();
    await addTrackingPoint({
      context: {}, params: { id: "55" }, body: { latitude: 95, longitude: 121 },
    }, res);
    assert.equal(res.statusCode, 400);
    assert.equal(res.body.message, "The phone sent an invalid location. Turn Location off and on, then try again.");
    assert.equal(touchedDatabase, false);
  } finally {
    db.execute = execute;
  }
});

test("GPS freshness expires a stored online flag after fifteen minutes", () => {
  const now = Date.now();
  assert.equal(gpsStatusForRecordedAt(new Date(now - 30_000), now), "online");
  assert.equal(
    gpsStatusForRecordedAt(new Date(now - GPS_ONLINE_TTL_MS - 1), now),
    "offline"
  );
  assert.equal(gpsStatusForRecordedAt(null, now), "offline");
  assert.equal(gpsStatusForRecordedAt(new Date(now + 5 * 60_000), now), "offline");
});

test("active trips never expose a days-old point as live", async () => {
  const execute = db.execute;
  const queries = [];
  try {
    db.execute = async (sql) => {
      queries.push(sql);
      return [[
      {
        trip_ticket_id: 10,
        gps_status: "online",
        last_update: new Date(Date.now() - 24 * 60 * 60 * 1000),
      },
      {
        trip_ticket_id: 11,
        gps_status: "offline",
        last_update: new Date(Date.now() - 30_000),
      },
      ]];
    };

    let body;
    await activeTrips(
      { context: { companyId: 1, branchId: 2 } },
      { json(value) { body = value; } }
    );

    assert.equal(body.data[0].gps_status, "offline");
    assert.equal(body.data[1].gps_status, "online");
    const activeTripsQuery = queries.find((sql) => sql.includes("tt.actual_departure"));
    assert.ok(activeTripsQuery);
    assert.match(activeTripsQuery, /tt\.actual_arrival/);
  } finally {
    db.execute = execute;
  }
});
