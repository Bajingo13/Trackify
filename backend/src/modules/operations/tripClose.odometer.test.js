import "../../config/env.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import db from "../../config/db.js";
import { runTransition } from "./trip-status.service.js";
import { up as migrate066 } from "../../../migrations/066_trip_distance_summary.js";

/**
 * Closing a trip adds the distance it drove to the vehicle's odometer. A trip
 * whose driver entered an end odometer reading has already moved the vehicle's
 * odometer to that reading, so closing it must not add the distance again.
 */

const point = (latitude, longitude, minute, accuracyMeters = 5) => ({
  latitude,
  longitude,
  accuracy_meters: accuracyMeters,
  recorded_at: new Date(Date.UTC(2026, 11, 9, 0, minute, 0)),
});

const NORMAL_TRAIL = [point(7.0, 125.0, 0), point(7.1, 125.0, 10)];

function closeWith({ endReading, readings, points = NORMAL_TRAIL, plannedKm = 30 }) {
  const odometerUpdates = [];
  const distanceUpdates = [];
  const distanceQueries = [];
  const run = async (sql, params = []) => {
    const q = sql.replace(/\s+/g, " ").trim();
    if (q.includes("FROM trip_tickets") && q.includes("FOR UPDATE")) {
      return [[{ trip_ticket_id: 55, ticket_no: "TT-55", status: "delivered", route_distance_km: plannedKm }]];
    }
    if (q.startsWith("SELECT vehicle_id FROM trip_assignments")) return [[{ vehicle_id: 77 }]];
    if (q.includes("FROM trip_odometer_readings")) {
      return [readings || (endReading ? [{ reading_id: 2, kind: "end", value_km: 120250, corrected_value_km: null }] : [])];
    }
    if (q.includes("FROM trip_tracking_points")) {
      return [points];
    }
    if (q.startsWith("UPDATE vehicles SET odometer")) odometerUpdates.push(params);
    if (q.startsWith("UPDATE trip_tickets SET actual_distance_km")) {
      distanceUpdates.push(params);
      distanceQueries.push(q);
    }
    if (/^\s*SELECT/i.test(q)) return [[]];
    return [{}];
  };
  const saved = { execute: db.execute, getConnection: db.getConnection };
  db.execute = run;
  db.getConnection = async () => ({ beginTransaction: async () => {}, execute: run, commit: async () => {}, rollback: async () => {}, release() {} });
  const res = { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(v) { this.body = v; return this; } };
  const req = { params: { id: "55" }, body: {}, context: { companyId: 7, branchId: 222, userId: 3 }, user: { userId: 3 }, headers: {}, socket: {} };
  return runTransition(req, res, "close")
    .then(() => ({ res, odometerUpdates, distanceUpdates, distanceQueries }))
    .finally(() => { db.execute = saved.execute; db.getConnection = saved.getConnection; });
}

test("a trip with the driver's end reading is closed without adding its distance again", async () => {
  const { res, odometerUpdates } = await closeWith({ endReading: true });
  assert.equal(res.statusCode, 200);
  assert.deepEqual(odometerUpdates, []);
});

test("a trip without an end reading still adds the distance it drove, as before", async () => {
  const { res, odometerUpdates, distanceUpdates, distanceQueries } = await closeWith({ endReading: false });
  assert.equal(res.statusCode, 200);
  assert.equal(odometerUpdates.length, 1);
  // two fixes ~11 km apart
  assert.ok(odometerUpdates[0][0] > 10 && odometerUpdates[0][0] < 12.5, String(odometerUpdates[0][0]));
  assert.equal(odometerUpdates[0][1], 77);
  assert.equal(distanceUpdates[0][1], "filtered_gps");
  assert.deepEqual(distanceUpdates[0].slice(2, 5), [2, 2, 0]);
  assert.match(distanceQueries[0], /trip_ticket_id = \? AND company_id = \? AND branch_id = \?/);
  assert.deepEqual(distanceUpdates[0].slice(-3), [55, 7, 222]);
});

test("a complete driver odometer pair is saved as the authoritative distance source", async () => {
  const readings = [
    { reading_id: 1, kind: "start", value_km: 120000, corrected_value_km: null },
    { reading_id: 2, kind: "end", value_km: 120025.4, corrected_value_km: null },
  ];
  const { odometerUpdates, distanceUpdates } = await closeWith({ readings });
  assert.deepEqual(odometerUpdates, []);
  assert.deepEqual(distanceUpdates[0].slice(0, 5), [25.4, "driver_odometer", null, null, null]);
});

test("duplicate GPS fixes do not add distance twice", async () => {
  const points = [
    point(7.0, 125.0, 0),
    point(7.0, 125.0, 0),
    point(7.1, 125.0, 10),
  ];
  const { odometerUpdates } = await closeWith({ endReading: false, points });
  assert.equal(odometerUpdates.length, 1);
  assert.ok(odometerUpdates[0][0] > 10 && odometerUpdates[0][0] < 12.5, String(odometerUpdates[0][0]));
});

test("an invalid GPS coordinate is ignored and the planned route is used", async () => {
  const points = [point(7.0, 125.0, 0), point(95, 125.0, 10)];
  const { odometerUpdates, distanceUpdates } = await closeWith({ endReading: false, points, plannedKm: 18.4 });
  assert.deepEqual(odometerUpdates, [[18.4, 77]]);
  assert.deepEqual(distanceUpdates[0].slice(0, 5), [18.4, "planned_route", 2, 1, 1]);
});

test("a low-quality GPS fix cannot inflate the vehicle odometer", async () => {
  const points = [
    point(14.5, 121.0, 0),
    point(15.5, 121.0, 1, 500),
    point(14.51, 121.0, 2),
  ];
  const { odometerUpdates } = await closeWith({ endReading: false, points });
  assert.equal(odometerUpdates.length, 1);
  assert.ok(odometerUpdates[0][0] > 1 && odometerUpdates[0][0] < 1.2, String(odometerUpdates[0][0]));
});

test("an impossible GPS jump at truck speed cannot inflate the vehicle odometer", async () => {
  const points = [
    point(14.5, 121.0, 0),
    point(15.5, 121.0, 1),
    point(14.51, 121.0, 2),
  ];
  const { odometerUpdates } = await closeWith({ endReading: false, points });
  assert.equal(odometerUpdates.length, 1);
  assert.ok(odometerUpdates[0][0] > 1 && odometerUpdates[0][0] < 1.2, String(odometerUpdates[0][0]));
});

test("too few usable GPS fixes fall back to the planned route", async () => {
  const { odometerUpdates } = await closeWith({
    endReading: false,
    points: [point(14.5, 121.0, 0)],
    plannedKm: 22.7,
  });
  assert.deepEqual(odometerUpdates, [[22.7, 77]]);
});

test("migration 066 adds the distance audit fields once and changes no existing data", async () => {
  const columns = new Set();
  const alters = [];
  const conn = {
    async query(sql, params = []) {
      const q = sql.replace(/\s+/g, " ").trim();
      if (q.includes("information_schema.COLUMNS")) return [columns.has(params[0]) ? [{ COLUMN_NAME: params[0] }] : []];
      const match = q.match(/^ALTER TABLE trip_tickets ADD COLUMN (\w+)/);
      if (match) { columns.add(match[1]); alters.push(q); return [[]]; }
      throw new Error(`unexpected query: ${q}`);
    },
  };
  await migrate066(conn);
  await migrate066(conn);
  assert.equal(alters.length, 6);
  assert.ok(columns.has("actual_distance_km"));
  assert.ok(columns.has("distance_source"));
  assert.ok(columns.has("gps_points_ignored"));
  assert.ok(alters.every((q) => q.startsWith("ALTER TABLE trip_tickets ADD COLUMN")));
});
