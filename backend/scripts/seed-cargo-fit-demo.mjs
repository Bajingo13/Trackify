/**
 * Demo data for the cargo-weight fit feature (Create Trip → Assign → Dispatch).
 *
 * Adds, to company 1 / Davao Branch (branch 1):
 *   - 6 vehicles, plate "CFD-…" (Cargo Fit Demo), all available
 *   - 5 approved trips, ticket "CFD-DEMO-0…", one per thing to show
 *
 * Everything it adds carries the CFD prefix, so --remove takes out exactly
 * that and nothing else. No email, SMS or push is sent: assigning a trip only
 * publishes a live board refresh and writes the audit log.
 *
 *   node scripts/seed-cargo-fit-demo.mjs            # dry run: shows the plan
 *   node scripts/seed-cargo-fit-demo.mjs --apply    # adds the demo rows
 *   node scripts/seed-cargo-fit-demo.mjs --remove   # deletes the demo rows
 *
 * Refuses to run against production.
 */
import "../src/config/env.js";
import db from "../src/config/db.js";
import { refuseProductionDatabase } from "../src/shared/productionDatabaseGuard.js";

refuseProductionDatabase("seed-cargo-fit-demo");

const APPLY = process.argv.includes("--apply");
const REMOVE = process.argv.includes("--remove");
const COMPANY = 1;
const BRANCH = 1; // Davao Branch

const VEHICLES = [
  // plate,      type,               capacity kg (null = not recorded)
  ["CFD-2500", "Closed Van", 2500],
  ["CFD-3000", "Refrigerated Van", 3000],
  ["CFD-4000", "Box Truck", 4000],
  ["CFD-5000", "Closed Van", 5000],
  ["CFD-7000", "Box Truck", 7000],
  ["CFD-0000", "Box Truck", null],
];

const TRIPS = [
  // ticket,        customer,                weight, required type, what it shows
  ["CFD-DEMO-01", "ABC Corporation", 3500, "", "Best fit first; small ones greyed with \"kg short\""],
  ["CFD-DEMO-02", "XYZ Trading", 3500, "Closed Van", "Required type: other types say \"not a Closed Van\""],
  ["CFD-DEMO-03", "Davao Fresh Market", 3000, "Refrigerated Van", "Exact fit: \"Full load, no room to spare\""],
  ["CFD-DEMO-04", "SouthMin Builders", 9000, "", "Nothing in the branch fits: red \"No available vehicle fits\""],
  ["CFD-DEMO-05", "GenSan Seafood Export", null, "", "No weight: \"capacity isn't checked\", all pickable"],
];

const q = async (sql, args = []) => (await db.query(sql, args))[0];

async function remove() {
  const trips = await q("SELECT trip_ticket_id id, ticket_no, status FROM trip_tickets WHERE company_id = ? AND ticket_no LIKE 'CFD-DEMO-%'", [COMPANY]);
  const vehicles = await q("SELECT vehicle_id id, plate_no FROM vehicles WHERE company_id = ? AND plate_no LIKE 'CFD-%'", [COMPANY]);
  console.log(`Demo trips: ${trips.map((t) => `${t.ticket_no} (${t.status})`).join(", ") || "none"}`);
  console.log(`Demo vehicles: ${vehicles.map((v) => v.plate_no).join(", ") || "none"}`);
  if (!APPLY && !REMOVE) return;

  // every table that hangs off a trip or a vehicle, found from the schema so a
  // new child table never leaves an orphan or blocks the delete
  const childTables = async (column, own) => (await q(
    `SELECT DISTINCT table_name t FROM information_schema.columns
      WHERE table_schema = DATABASE() AND column_name = ? AND table_name <> ?`,
    [column, own],
  )).map((r) => r.t || r.TABLE_NAME);

  const purge = async (ids, column, own) => {
    if (!ids.length) return;
    const tables = await childTables(column, own);
    const marks = ids.map(() => "?").join(",");
    // children may reference each other; retry until a pass deletes nothing new
    for (let pass = 0; pass < 4; pass++) {
      let blocked = 0;
      for (const t of tables) {
        try { await q(`DELETE FROM \`${t}\` WHERE \`${column}\` IN (${marks})`, ids); } catch { blocked++; }
      }
      if (!blocked) break;
    }
    await q(`DELETE FROM \`${own}\` WHERE \`${column}\` IN (${marks})`, ids);
  };

  await purge(trips.map((t) => t.id), "trip_ticket_id", "trip_tickets");
  await purge(vehicles.map((v) => v.id), "vehicle_id", "vehicles");
  console.log(`Removed ${trips.length} trips and ${vehicles.length} vehicles.`);
}

async function seed() {
  const [{ admin } = {}] = await q("SELECT MIN(user_id) admin FROM users");
  if (!admin) throw new Error("No user to record as the trip's creator.");
  const existing = await q("SELECT COUNT(*) n FROM trip_tickets WHERE ticket_no LIKE 'CFD-DEMO-%'");
  if (Number(existing[0].n) > 0) {
    console.log("Demo data is already there. Run with --remove first to start over.");
    return;
  }

  console.log("Vehicles (Davao Branch, all available):");
  for (const [plate, type, cap] of VEHICLES) console.log(`  ${plate}  ${type.padEnd(17)} ${cap == null ? "capacity not recorded" : `${cap.toLocaleString("en-US")} kg`}`);
  console.log("Trips (approved, waiting in Dispatch):");
  for (const [ticket, , kg, type, shows] of TRIPS) console.log(`  ${ticket}  ${kg == null ? "no weight" : `${kg.toLocaleString("en-US")} kg`}${type ? `, ${type}` : ""} — ${shows}`);
  if (!APPLY) { console.log("\nDry run. Add --apply to insert."); return; }

  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    for (const [plate, type, cap] of VEHICLES) {
      await conn.query(
        `INSERT INTO vehicles (company_id, home_branch_id, plate_no, vehicle_type, brand, model, capacity, odometer,
                               registration_expiry, insurance_expiry, status)
         VALUES (?, ?, ?, ?, 'Demo', 'Cargo Fit', ?, 15000, '2028-12-31', '2028-12-31', 'active')`,
        [COMPANY, BRANCH, plate, type, cap],
      );
    }
    let hour = 6;
    for (const [ticket, customer, kg, type] of TRIPS) {
      const [[c]] = await conn.query("SELECT customer_id FROM customers WHERE company_id = ? AND customer_name = ? LIMIT 1", [COMPANY, customer]);
      await conn.query(
        `INSERT INTO trip_tickets (company_id, branch_id, ticket_no, customer_id, purpose, origin, destination,
                                   scheduled_departure, scheduled_arrival, priority, cargo_description, cargo_weight,
                                   required_vehicle_type, status, created_by, submitted_by, submitted_at, approved_by, approved_at)
         VALUES (?, ?, ?, ?, 'Delivery', 'Davao City Warehouse', 'Tagum City',
                 DATE_ADD(DATE(DATE_ADD(NOW(), INTERVAL 1 DAY)), INTERVAL ? HOUR),
                 DATE_ADD(DATE(DATE_ADD(NOW(), INTERVAL 1 DAY)), INTERVAL ? HOUR),
                 'normal', ?, ?, ?, 'approved', ?, ?, NOW(), ?, NOW())`,
        [COMPANY, BRANCH, ticket, c?.customer_id ?? null, hour, hour + 3,
         `Cargo fit demo${kg ? ` · ${kg.toLocaleString("en-US")} kg` : ""}`, kg, type || null, admin, admin, admin],
      );
      hour += 1;
    }
    await conn.commit();
    console.log("\nAdded. Open Dispatch (Davao Branch) and pick a CFD-DEMO trip.");
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

try {
  if (REMOVE) await remove();
  else await seed();
} finally {
  await db.end();
}
