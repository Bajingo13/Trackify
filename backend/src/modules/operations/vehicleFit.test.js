import "../../config/env.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import db from "../../config/db.js";
import tripsRouter from "./trips.routes.js";
import { createTrip, updateTrip } from "./trips.controller.js";
import { checkCargoFit, fleetTypes, parseWeight, vehicleFit } from "./vehicleFit.service.js";

/**
 * Create Trip must not accept cargo that no vehicle — or no vehicle of the
 * required type — can carry: Dispatch would refuse every vehicle and the trip
 * would be stuck. These tests pin the one shared rule, the list endpoint and
 * both save paths. No test reaches a real database.
 */

const FLEET = [
  { type: "Refrigerated Van", capacitiesKg: [3000, 3000], vehicles: 2, maxKg: 3000 },
  { type: "Closed Van", capacitiesKg: [4200, 5000], vehicles: 2, maxKg: 5000 },
  { type: "Flatbed Truck", capacitiesKg: [10000], vehicles: 1, maxKg: 10000 },
  { type: "Container Truck", capacitiesKg: [], vehicles: 1, maxKg: null },
];

/* ---- the rule ---- */

test("weight is optional, but a given weight must be a number above 0", () => {
  assert.equal(parseWeight(null), null);
  assert.equal(parseWeight(""), null);
  assert.equal(parseWeight(3500), 3500);
  assert.equal(parseWeight("3500"), 3500);
  for (const bad of [0, -5, "abc", Infinity]) assert.ok(Number.isNaN(parseWeight(bad)), `${bad} is not a weight`);

  assert.equal(checkCargoFit({ weight: null, requiredType: "", types: FLEET }), null);
  assert.equal(checkCargoFit({ weight: -1, types: FLEET }).code, "CARGO_WEIGHT_INVALID");
  assert.equal(checkCargoFit({ weight: 0, types: FLEET }).code, "CARGO_WEIGHT_INVALID");
});

test("a weight heavier than the largest vehicle is refused, with the numbers the admin needs", () => {
  const problem = checkCargoFit({ weight: 12321, requiredType: "Closed Van", types: FLEET });
  assert.equal(problem.code, "CARGO_TOO_HEAVY");
  assert.match(problem.message, /No vehicle can carry 12,321 kg\. The largest one carries 10,000 kg\./);
  assert.match(problem.message, /split the cargo/);
});

test("a required type that cannot carry the weight is refused; 'any vehicle' still passes", () => {
  const tooSmall = checkCargoFit({ weight: 3500, requiredType: "Refrigerated Van", types: FLEET });
  assert.equal(tooSmall.code, "VEHICLE_TYPE_TOO_SMALL");
  assert.match(tooSmall.message, /The largest Refrigerated Van carries 3,000 kg, less than 3,500 kg/);

  assert.equal(checkCargoFit({ weight: 3500, requiredType: "Closed Van", types: FLEET }), null);
  assert.equal(checkCargoFit({ weight: 3500, requiredType: "", types: FLEET }), null);
  assert.equal(checkCargoFit({ weight: 3500, requiredType: null, types: FLEET }), null);
});

test("a type the fleet doesn't have is refused; matching ignores case and spaces", () => {
  const missing = checkCargoFit({ weight: 1000, requiredType: "Motorcycle", types: FLEET });
  assert.equal(missing.code, "VEHICLE_TYPE_NOT_IN_FLEET");
  assert.match(missing.message, /There is no Motorcycle in your fleet/);
  assert.equal(checkCargoFit({ weight: 4000, requiredType: "  closed van ", types: FLEET }), null);
});

test("a type with no recorded capacity can't be checked, and says to record it in Fleet", () => {
  const unknown = checkCargoFit({ weight: 1000, requiredType: "Container Truck", types: FLEET });
  assert.equal(unknown.code, "VEHICLE_TYPE_TOO_SMALL");
  assert.match(unknown.message, /No Container Truck has a recorded capacity/);
});

test("with no vehicles recorded yet there is nothing to check against, so nothing is refused", () => {
  assert.equal(checkCargoFit({ weight: 99999, requiredType: "Wing Van", types: [] }), null);
  // a bad weight is still a bad weight
  assert.equal(checkCargoFit({ weight: -3, types: [] }).code, "CARGO_WEIGHT_INVALID");
});

test("the fleet is read per company, retired vehicles left out, and grouped by type with capacities", async () => {
  const seen = [];
  const runner = {
    execute: async (sql, params) => {
      seen.push({ sql: String(sql), params });
      return [[
        { type: "Closed Van", capacity: "5000.00" },
        { type: "closed van", capacity: "4200.00" },
        { type: "Refrigerated Van", capacity: "3000.00" },
        { type: "Container Truck", capacity: null },
      ]];
    },
  };
  const types = await fleetTypes(7, runner);
  assert.deepEqual(seen[0].params, [7]);
  assert.match(seen[0].sql, /company_id = \?/);
  assert.match(seen[0].sql, /status <> 'inactive'/);
  assert.deepEqual(types.map((t) => [t.type, t.maxKg, t.vehicles]), [
    ["Container Truck", null, 1],
    ["Refrigerated Van", 3000, 1],
    ["Closed Van", 5000, 2],
  ]);
  assert.deepEqual(types.find((t) => t.type === "Closed Van").capacitiesKg, [4200, 5000]);
});

/* ---- the endpoint ---- */

test("GET /vehicle-fit is registered before /:id and needs trip.create or trip.update", () => {
  const index = tripsRouter.stack.findIndex((l) => l.route?.path === "/vehicle-fit" && l.route.methods.get);
  const byId = tripsRouter.stack.findIndex((l) => l.route?.path === "/:id" && l.route.methods.get);
  assert.ok(index >= 0, "GET /vehicle-fit is registered");
  assert.ok(index < byId, "so 'vehicle-fit' is never read as a trip id");
  assert.equal(tripsRouter.stack[index].route.stack.length, 2, "a permission guard, then the handler");
});

function recorder() {
  const out = { statusCode: 200 };
  out.res = {
    status(code) { out.statusCode = code; return this; },
    json(value) { out.body = value; return this; },
  };
  return out;
}

test("the endpoint answers with the company's types and the largest capacity", async () => {
  const real = db.execute;
  db.execute = async () => [[{ type: "Flatbed Truck", capacity: 10000 }, { type: "Closed Van", capacity: 5000 }]];
  try {
    const out = recorder();
    await vehicleFit({ context: { companyId: 7, branchId: 3 } }, out.res);
    assert.equal(out.body.success, true);
    assert.equal(out.body.data.largestKg, 10000);
    assert.deepEqual(out.body.data.types.map((t) => t.type), ["Closed Van", "Flatbed Truck"]);
  } finally {
    db.execute = real;
  }
});

/* ---- both save paths ---- */

const fleetRows = [[
  { type: "Refrigerated Van", capacity: 3000 },
  { type: "Closed Van", capacity: 5000 },
  { type: "Flatbed Truck", capacity: 10000 },
]];

const tripBody = (over = {}) => ({
  purpose: "Deliver", origin: "Davao", destination: "Tagum", scheduledDeparture: "2026-12-20 08:00:00", ...over,
});

test("Create Trip refuses cargo no vehicle can carry, before anything is written", async () => {
  const real = { execute: db.execute, getConnection: db.getConnection };
  const sqls = [];
  db.execute = async (sql) => { sqls.push(String(sql)); return fleetRows; };
  db.getConnection = async () => { throw new Error("must not open a transaction"); };
  try {
    const out = recorder();
    await createTrip({ context: { companyId: 7, branchId: 3, userId: 9 }, body: tripBody({ cargoWeight: 12321 }) }, out.res);
    assert.equal(out.statusCode, 400);
    assert.equal(out.body.code, "CARGO_TOO_HEAVY");

    const typed = recorder();
    await createTrip({
      context: { companyId: 7, branchId: 3, userId: 9 },
      body: tripBody({ cargoWeight: 3500, requiredVehicleType: "Refrigerated Van" }),
    }, typed.res);
    assert.equal(typed.statusCode, 400);
    assert.equal(typed.body.code, "VEHICLE_TYPE_TOO_SMALL");
    assert.ok(sqls.every((s) => !/INSERT/i.test(s)), "nothing is inserted");
  } finally {
    Object.assign(db, real);
  }
});

test("editing a draft checks the values the trip will have after the edit", async () => {
  const real = db.getConnection;
  const calls = [];
  const conn = {
    beginTransaction: async () => calls.push("BEGIN"),
    commit: async () => calls.push("COMMIT"),
    rollback: async () => calls.push("ROLLBACK"),
    release: () => calls.push("RELEASE"),
    execute: async (sql) => {
      const q = String(sql);
      calls.push(q.replace(/\s+/g, " ").trim());
      if (q.includes("FROM trip_tickets")) {
        // a saved draft: 3,500 kg on any vehicle
        return [[{ trip_ticket_id: 5, status: "draft", cargo_weight: "3500.00", required_vehicle_type: null }]];
      }
      if (q.includes("FROM vehicles")) return fleetRows;
      throw new Error(`unexpected: ${q}`);
    },
  };
  db.getConnection = async () => conn;
  try {
    // only the type changes; the saved 3,500 kg is what it is checked against
    const out = recorder();
    await updateTrip({
      context: { companyId: 7, branchId: 3, userId: 9 },
      params: { id: "5" },
      body: { requiredVehicleType: "Refrigerated Van" },
    }, out.res);
    assert.equal(out.statusCode, 400);
    assert.equal(out.body.code, "VEHICLE_TYPE_TOO_SMALL");
    assert.match(out.body.message, /less than 3,500 kg/);
    assert.ok(calls.includes("ROLLBACK") && !calls.includes("COMMIT"));
    assert.ok(calls.every((c) => typeof c !== "string" || !/^UPDATE/i.test(c)), "nothing is updated");
  } finally {
    db.getConnection = real;
  }
});
