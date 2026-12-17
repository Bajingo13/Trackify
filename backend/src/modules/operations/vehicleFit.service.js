import db from "../../config/db.js";

/**
 * Can the fleet carry this cargo?
 *
 * A trip names a cargo weight and, optionally, a vehicle type it must go in.
 * Dispatch later refuses a vehicle that is the wrong type or too small, so a
 * trip whose weight no vehicle (or no vehicle of its required type) can carry
 * is stuck there for good. This module is the one rule the Create Trip screen
 * and trip save share, so the list the admin sees and what the server accepts
 * can never disagree.
 *
 * The fleet is every vehicle that is not retired ('inactive'). A vehicle under
 * maintenance or on another trip today still counts: a trip is planned for a
 * later date, by which time that vehicle may be free.
 */

const normal = (type) => String(type ?? "").trim().toLowerCase();
const kg = (n) => `${Number(n).toLocaleString("en-US")} kg`;

/** The fleet's vehicle types, each with the capacities of its vehicles (largest last). */
export async function fleetTypes(companyId, runner = db) {
  const [rows] = await runner.execute(
    `SELECT TRIM(vehicle_type) AS type, capacity
       FROM vehicles
      WHERE company_id = ?
        AND status <> 'inactive'
        AND vehicle_type IS NOT NULL
        AND TRIM(vehicle_type) <> ''`,
    [companyId]
  );

  const byType = new Map();
  for (const row of rows) {
    const key = normal(row.type);
    if (!byType.has(key)) byType.set(key, { type: String(row.type).trim(), capacitiesKg: [], vehicles: 0 });
    const entry = byType.get(key);
    entry.vehicles += 1;
    const cap = Number(row.capacity);
    if (Number.isFinite(cap) && cap > 0) entry.capacitiesKg.push(cap);
  }

  return [...byType.values()]
    .map((t) => {
      t.capacitiesKg.sort((a, b) => a - b);
      return { ...t, maxKg: t.capacitiesKg.length ? t.capacitiesKg[t.capacitiesKg.length - 1] : null };
    })
    .sort((a, b) => (a.maxKg ?? 0) - (b.maxKg ?? 0) || a.type.localeCompare(b.type));
}

/**
 * The cargo weight as a number, null when none was given, or NaN when what was
 * given is not a usable weight. The weight is optional on a trip.
 */
export function parseWeight(value) {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : Number.NaN;
}

/**
 * Check a trip's weight and required vehicle type against the fleet.
 * Returns null when it is fine, else { code, message } for the admin.
 */
export function checkCargoFit({ weight, requiredType, types }) {
  const weightKg = parseWeight(weight);
  if (Number.isNaN(weightKg)) {
    return { code: "CARGO_WEIGHT_INVALID", message: "Enter the cargo weight in kilograms, more than 0." };
  }

  const fleet = Array.isArray(types) ? types : [];
  // With no vehicles recorded yet there is nothing to check against. Dispatch
  // still checks the vehicle it is given.
  if (fleet.length === 0) return null;

  const largestKg = Math.max(0, ...fleet.map((t) => t.maxKg ?? 0));
  if (weightKg != null && largestKg > 0 && weightKg > largestKg) {
    return {
      code: "CARGO_TOO_HEAVY",
      message: `No vehicle can carry ${kg(weightKg)}. The largest one carries ${kg(largestKg)}. Check the weight, or split the cargo into more trips.`,
    };
  }

  const wanted = normal(requiredType);
  if (!wanted) return null;

  const match = fleet.find((t) => normal(t.type) === wanted);
  if (!match) {
    return {
      code: "VEHICLE_TYPE_NOT_IN_FLEET",
      message: `There is no ${String(requiredType).trim()} in your fleet. Choose another vehicle type, or "Any vehicle".`,
    };
  }
  if (weightKg != null && !(match.maxKg >= weightKg)) {
    return {
      code: "VEHICLE_TYPE_TOO_SMALL",
      message: match.maxKg
        ? `The largest ${match.type} carries ${kg(match.maxKg)}, less than ${kg(weightKg)}. Choose a larger vehicle type, or "Any vehicle".`
        : `No ${match.type} has a recorded capacity, so it can't be checked against ${kg(weightKg)}. Record it in Fleet, or choose another vehicle type.`,
    };
  }
  return null;
}

/* GET /api/v1/operations/trips/vehicle-fit — the fleet's types and capacities, for the Create Trip form. */
export async function vehicleFit(req, res) {
  const types = await fleetTypes(req.context.companyId);
  const largestKg = Math.max(0, ...types.map((t) => t.maxKg ?? 0));
  res.json({ success: true, data: { types, largestKg: largestKg || null } });
}
