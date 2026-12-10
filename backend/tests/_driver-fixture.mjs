import crypto from "node:crypto";
import bcrypt from "bcrypt";
import { FIXTURE_BRANCH_CODE, testPhoneKey } from "./_context.mjs";
import { refuseProductionDatabase } from "../src/shared/productionDatabaseGuard.js";

export const DRIVER_FIXTURE = Object.freeze({
  employeeNo: "E2E-DRIVER-001",
  pin: "482193",
  email: "driver.e2e@trackify.test",
  firstName: "Driver",
  lastName: "App Test",
  licenseNo: "E2E-LICENSE-001",
  plateNo: "E2E 0001",
  vehicleType: "E2E Test Vehicle",
  ticketNo: "E2E-DRIVER-LIFECYCLE",
  purpose: "Driver app end-to-end test",
});

const own = (condition, message) => {
  if (!condition) throw new Error(`Driver fixture refused: ${message}`);
};

async function hasTable(conn, table) {
  const [[row]] = await conn.execute(
    `SELECT COUNT(*) AS count
       FROM information_schema.TABLES
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?`,
    [table],
  );
  return Number(row?.count) > 0;
}

async function clearTripRows(conn, table, tripId) {
  if (await hasTable(conn, table)) {
    await conn.execute(`DELETE FROM \`${table}\` WHERE trip_ticket_id = ?`, [tripId]);
  }
}

async function findFixtureOwner(conn, companyId, branchId) {
  const [[user]] = await conn.execute(
    `SELECT u.user_id AS id
       FROM users u
       JOIN user_roles ur ON ur.user_id = u.user_id
      WHERE u.status = 'active' AND ur.status = 'active'
        AND ur.company_id = ? AND (ur.branch_id = ? OR ur.branch_id IS NULL)
      ORDER BY ur.branch_id IS NULL, u.user_id
      LIMIT 1`,
    [companyId, branchId],
  );
  own(user, `no active staff account can own test data in branch ${FIXTURE_BRANCH_CODE}`);
  return user.id;
}

/**
 * Creates a private Driver App fixture and returns it to the same starting state.
 * The reserved identifiers are checked before any write, and every write runs in
 * one transaction. Existing demo drivers, vehicles and trips are never reused.
 */
export async function prepareDriverFixture(db, { status = "in_transit" } = {}) {
  refuseProductionDatabase("preparing the Driver App end-to-end fixture");
  own(["assigned", "accepted", "released", "in_transit"].includes(status), `unsupported starting status ${status}`);

  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();

    const [[branch]] = await conn.execute(
      `SELECT branch_id AS branchId, company_id AS companyId
         FROM branches
        WHERE branch_code = ? AND status = 'active'
        ORDER BY branch_id LIMIT 1
        FOR UPDATE`,
      [FIXTURE_BRANCH_CODE],
    );
    own(branch, `active branch ${FIXTURE_BRANCH_CODE} was not found`);

    const ownerId = await findFixtureOwner(conn, branch.companyId, branch.branchId);
    const pinHash = await bcrypt.hash(DRIVER_FIXTURE.pin, 10);

    const [[existingDriver]] = await conn.execute(
      `SELECT driver_id AS id, email, first_name AS firstName, last_name AS lastName,
              license_no AS licenseNo
         FROM drivers
        WHERE company_id = ? AND employee_no = ?
        LIMIT 1 FOR UPDATE`,
      [branch.companyId, DRIVER_FIXTURE.employeeNo],
    );
    if (existingDriver) {
      own(
        existingDriver.email === DRIVER_FIXTURE.email &&
          existingDriver.firstName === DRIVER_FIXTURE.firstName &&
          existingDriver.lastName === DRIVER_FIXTURE.lastName &&
          existingDriver.licenseNo === DRIVER_FIXTURE.licenseNo,
        `${DRIVER_FIXTURE.employeeNo} already belongs to a different driver`,
      );
      await conn.execute(
        `UPDATE drivers
            SET home_branch_id = ?, phone = ?, license_expiry = DATE_ADD(CURDATE(), INTERVAL 2 YEAR),
                status = 'active', pin_hash = ?, app_enabled = 1,
                device_verify_failures = 0, device_verify_locked_at = NULL, device_enroll_open = 1
          WHERE driver_id = ?`,
        [branch.branchId, "+639000000001", pinHash, existingDriver.id],
      );
    } else {
      await conn.execute(
        `INSERT INTO drivers
          (company_id, home_branch_id, employee_no, first_name, last_name, phone, email,
           license_no, license_expiry, status, pin_hash, app_enabled)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, DATE_ADD(CURDATE(), INTERVAL 2 YEAR), 'active', ?, 1)`,
        [branch.companyId, branch.branchId, DRIVER_FIXTURE.employeeNo,
          DRIVER_FIXTURE.firstName, DRIVER_FIXTURE.lastName, "+639000000001",
          DRIVER_FIXTURE.email, DRIVER_FIXTURE.licenseNo, pinHash],
      );
    }
    const [[driver]] = await conn.execute(
      `SELECT driver_id AS id FROM drivers WHERE company_id = ? AND employee_no = ?`,
      [branch.companyId, DRIVER_FIXTURE.employeeNo],
    );

    const [[existingVehicle]] = await conn.execute(
      `SELECT vehicle_id AS id, vehicle_type AS vehicleType
         FROM vehicles WHERE company_id = ? AND plate_no = ? LIMIT 1 FOR UPDATE`,
      [branch.companyId, DRIVER_FIXTURE.plateNo],
    );
    if (existingVehicle) {
      own(existingVehicle.vehicleType === DRIVER_FIXTURE.vehicleType,
        `${DRIVER_FIXTURE.plateNo} already belongs to a different vehicle`);
      await conn.execute(
        `UPDATE vehicles SET home_branch_id = ?, status = 'active', odometer = 1000
          WHERE vehicle_id = ?`,
        [branch.branchId, existingVehicle.id],
      );
    } else {
      await conn.execute(
        `INSERT INTO vehicles
          (company_id, home_branch_id, plate_no, vehicle_type, capacity, odometer,
           registration_expiry, status)
         VALUES (?, ?, ?, ?, 1000, 1000, DATE_ADD(CURDATE(), INTERVAL 1 YEAR), 'active')`,
        [branch.companyId, branch.branchId, DRIVER_FIXTURE.plateNo, DRIVER_FIXTURE.vehicleType],
      );
    }
    const [[vehicle]] = await conn.execute(
      `SELECT vehicle_id AS id FROM vehicles WHERE company_id = ? AND plate_no = ?`,
      [branch.companyId, DRIVER_FIXTURE.plateNo],
    );

    const [[existingTrip]] = await conn.execute(
      `SELECT trip_ticket_id AS id, purpose
         FROM trip_tickets WHERE company_id = ? AND ticket_no = ? LIMIT 1 FOR UPDATE`,
      [branch.companyId, DRIVER_FIXTURE.ticketNo],
    );
    if (existingTrip) {
      own(existingTrip.purpose === DRIVER_FIXTURE.purpose,
        `${DRIVER_FIXTURE.ticketNo} already belongs to a different trip`);
    } else {
      await conn.execute(
        `INSERT INTO trip_tickets
          (company_id, branch_id, ticket_no, purpose, origin, origin_lat, origin_lng,
           destination, destination_lat, destination_lng, scheduled_departure,
           scheduled_arrival, dispatch_mode, priority, status, created_by)
         VALUES (?, ?, ?, ?, 'Davao City', 7.0731000, 125.6128000,
                 'Digos City', 6.7496000, 125.3572000, NOW(), DATE_ADD(NOW(), INTERVAL 3 HOUR),
                 'dispatcher', 'normal', ?, ?)`,
        [branch.companyId, branch.branchId, DRIVER_FIXTURE.ticketNo,
          DRIVER_FIXTURE.purpose, status, ownerId],
      );
    }
    const [[trip]] = await conn.execute(
      `SELECT trip_ticket_id AS id FROM trip_tickets WHERE company_id = ? AND ticket_no = ?`,
      [branch.companyId, DRIVER_FIXTURE.ticketNo],
    );

    // Only state owned by the reserved test trip is reset. There is no table-wide cleanup.
    if (await hasTable(conn, "trip_pause_photos")) {
      await conn.execute(
        `DELETE p FROM trip_pause_photos p
          JOIN trip_pauses r ON r.pause_id = p.pause_id
         WHERE r.trip_ticket_id = ?`,
        [trip.id],
      );
    }
    if (await hasTable(conn, "vehicle_inspection_items")) {
      await conn.execute(
        `DELETE i FROM vehicle_inspection_items i
          JOIN vehicle_inspections v ON v.inspection_id = i.inspection_id
         WHERE v.trip_ticket_id = ?`,
        [trip.id],
      );
    }
    if (await hasTable(conn, "vehicle_inspection_photos")) {
      await conn.execute(
        `DELETE p FROM vehicle_inspection_photos p
          JOIN vehicle_inspections v ON v.inspection_id = p.inspection_id
         WHERE v.trip_ticket_id = ?`,
        [trip.id],
      );
    }
    if (await hasTable(conn, "delivery_report_photos")) {
      await conn.execute(
        `DELETE p FROM delivery_report_photos p
          JOIN delivery_reports r ON r.report_id = p.report_id
         WHERE r.trip_ticket_id = ?`,
        [trip.id],
      );
    }
    if (await hasTable(conn, "expense_attachments")) {
      await conn.execute(
        `DELETE a FROM expense_attachments a
          JOIN trip_expenses e ON e.expense_id = a.expense_id
         WHERE e.trip_ticket_id = ?`,
        [trip.id],
      );
    }
    for (const table of [
      "trip_pod", "trip_message_reads", "trip_chat_deletions", "trip_messages",
      "trip_pauses", "trip_tracking_points", "trip_status_history", "trip_stops",
      "vehicle_inspections", "trip_odometer_readings", "delivery_reports", "trip_expenses",
      "cargo_events", "approval_actions", "operational_exceptions", "trip_assignments",
    ]) {
      await clearTripRows(conn, table, trip.id);
    }

    await conn.execute(
      `UPDATE trip_tickets
          SET branch_id = ?, status = ?, actual_departure = IF(? = 'in_transit', NOW(), NULL),
              actual_arrival = NULL, route_distance_km = NULL, route_duration_min = NULL,
              updated_at = NOW()
        WHERE trip_ticket_id = ?`,
      [branch.branchId, status, status, trip.id],
    );
    await conn.execute(
      `INSERT INTO trip_assignments
        (company_id, branch_id, trip_ticket_id, driver_id, vehicle_id, assigned_by, is_current, status)
       VALUES (?, ?, ?, ?, ?, ?, TRUE, ?)`,
      [branch.companyId, branch.branchId, trip.id, driver.id, vehicle.id, ownerId,
        status === "in_transit" ? "released" : status],
    );
    const [stopResult] = await conn.execute(
      `INSERT INTO trip_stops
        (trip_ticket_id, stop_order, stop_type, location_name, address, latitude, longitude)
       VALUES (?, 1, 'delivery', 'Digos Delivery Point', 'Digos City', 6.7496000, 125.3572000)`,
      [trip.id],
    );

    const phoneKey = testPhoneKey(DRIVER_FIXTURE.employeeNo);
    const phoneHash = crypto.createHash("sha256").update(phoneKey).digest("hex");
    await conn.execute(
      `UPDATE driver_devices
          SET status = 'revoked', revoked_at = NOW(3), revoked_reason = 'E2E fixture reset'
        WHERE driver_id = ? AND status = 'active' AND key_hash <> ?`,
      [driver.id, phoneHash],
    );
    await conn.execute(
      `INSERT INTO driver_devices
        (company_id, driver_id, key_hash, user_agent, status, approved_via, approved_at)
       VALUES (?, ?, ?, 'Trackify Driver E2E fixture', 'active', 'office', NOW(3))
       ON DUPLICATE KEY UPDATE status = 'active', approved_via = 'office', approved_at = NOW(3),
                               revoked_at = NULL, revoked_reason = NULL`,
      [branch.companyId, driver.id, phoneHash],
    );

    await conn.commit();
    return {
      ...DRIVER_FIXTURE,
      companyId: branch.companyId,
      branchId: branch.branchId,
      driverId: driver.id,
      vehicleId: vehicle.id,
      tripId: trip.id,
      stopId: stopResult.insertId,
      phoneKey,
      status,
    };
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally {
    conn.release();
  }
}
