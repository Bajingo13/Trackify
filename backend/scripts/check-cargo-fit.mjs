/**
 * Read-only pre-deploy check for the cargo-weight fit rules.
 *
 * Since the cargo-fit release, a trip can only be saved when some vehicle in
 * the fleet can carry its weight (and its required type exists and is big
 * enough), and Dispatch only lets an admin pick a vehicle with a recorded
 * capacity that fits. This lists the existing data those rules will trip on,
 * so it can be fixed before admins meet it:
 *
 *   1. vehicles with no capacity recorded   → can't be picked for a weighed trip
 *   2. vehicles with a suspiciously low one → probably a typo (e.g. 500 kg truck)
 *   3. open trips the server would now refuse to save, and why
 *   4. current assignments where the cargo is heavier than the vehicle carries
 *
 * It only runs SELECTs, so it is safe against production:
 *
 *   node scripts/check-cargo-fit.mjs            # every company
 *   node scripts/check-cargo-fit.mjs 1          # one company
 *
 * Exit code 0 always; read the report.
 */
import "../src/config/env.js";
import db from "../src/config/db.js";
import { checkCargoFit, fleetTypes } from "../src/modules/operations/vehicleFit.service.js";

const LOW_KG = 1000; // below this a truck's capacity is worth a second look
const OPEN = ["draft", "for_validation", "validated", "for_approval", "approved", "rejected"];
const ON_TRIP = ["assigned", "accepted", "released", "in_transit"];

const only = Number(process.argv[2]) || null;
const kg = (n) => `${Number(n).toLocaleString("en-US")} kg`;
const q = async (sql, args = []) => (await db.query(sql, args))[0];

function section(title, rows, line) {
  console.log(`\n  ${title}: ${rows.length ? rows.length : "none"}`);
  for (const r of rows) console.log(`    - ${line(r)}`);
}

try {
  const companies = await q(
    `SELECT DISTINCT company_id id FROM vehicles ${only ? "WHERE company_id = ?" : ""} ORDER BY company_id`,
    only ? [only] : [],
  );
  let issues = 0;

  for (const { id: companyId } of companies) {
    console.log(`\n=== Company ${companyId} ===`);
    const types = await fleetTypes(companyId);
    const largest = Math.max(0, ...types.map((t) => t.maxKg ?? 0));
    console.log(`  Fleet: ${types.map((t) => `${t.type} (${t.vehicles}, up to ${t.maxKg ? kg(t.maxKg) : "?"})`).join(", ") || "no vehicles"}`);
    console.log(`  Largest vehicle carries ${largest ? kg(largest) : "— (no capacities recorded)"}`);

    const noCapacity = await q(
      `SELECT plate_no, vehicle_type FROM vehicles
        WHERE company_id = ? AND status <> 'inactive' AND (capacity IS NULL OR capacity <= 0)
        ORDER BY plate_no`, [companyId]);
    section("1. Vehicles with no capacity (add it in Fleet)", noCapacity, (v) => `${v.plate_no} · ${v.vehicle_type}`);

    const low = await q(
      `SELECT plate_no, vehicle_type, capacity FROM vehicles
        WHERE company_id = ? AND status <> 'inactive' AND capacity > 0 AND capacity < ?
        ORDER BY capacity`, [companyId, LOW_KG]);
    section(`2. Capacity under ${kg(LOW_KG)} (check for a typo)`, low, (v) => `${v.plate_no} · ${v.vehicle_type} · ${kg(v.capacity)}`);

    const open = await q(
      `SELECT ticket_no, status, cargo_weight, required_vehicle_type FROM trip_tickets
        WHERE company_id = ? AND status IN (${OPEN.map(() => "?").join(",")})
        ORDER BY trip_ticket_id`, [companyId, ...OPEN]);
    const refused = open
      .map((t) => ({ t, problem: checkCargoFit({ weight: t.cargo_weight, requiredType: t.required_vehicle_type, types }) }))
      .filter((x) => x.problem);
    section("3. Open trips the new rules would refuse", refused,
      ({ t, problem }) => `${t.ticket_no} (${t.status}) · ${problem.code}: ${problem.message}`);

    const over = await q(
      `SELECT tt.ticket_no, tt.status, tt.cargo_weight, v.plate_no, v.capacity
         FROM trip_assignments ta
         JOIN trip_tickets tt ON tt.trip_ticket_id = ta.trip_ticket_id
         JOIN vehicles v ON v.vehicle_id = ta.vehicle_id
        WHERE tt.company_id = ? AND ta.is_current = TRUE
          AND tt.status IN (${ON_TRIP.map(() => "?").join(",")})
          AND tt.cargo_weight > 0
          AND (v.capacity IS NULL OR v.capacity <= 0 OR tt.cargo_weight > v.capacity)
        ORDER BY tt.trip_ticket_id`, [companyId, ...ON_TRIP]);
    section("4. Current assignments heavier than the vehicle", over,
      (r) => `${r.ticket_no} (${r.status}) · ${kg(r.cargo_weight)} on ${r.plate_no} (${r.capacity > 0 ? kg(r.capacity) : "no capacity"})`);

    issues += noCapacity.length + low.length + refused.length + over.length;
  }

  console.log(`\n${issues ? `${issues} item(s) to review.` : "Nothing to fix."} (read-only: nothing was changed)`);
} finally {
  await db.end();
}
