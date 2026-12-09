import db from "../../config/db.js";
import { analyseTrail } from "./geo.service.js";
import { publish } from "../../realtime/hub.js";
import { recordAudit } from "../../shared/audit.js";
import { endForTrip } from "../support/pause.service.js";
import { startGate } from "../fleet/inspection.service.js";
import { actualKm, readingsFor } from "../fleet/odometer.service.js";
import { settleOnDelivery } from "./deliveryReports.service.js";

/**
 * Post-approval trip lifecycle transitions. The earlier gates
 * (submit / validate / approve / reject / assign) live in trips.controller
 * and dispatch.controller and are unchanged.
 *
 *   assigned ──release──▶ released ──start──▶ in_transit ──deliver──▶ delivered ──close──▶ operationally_closed
 *   (most pre-transit states) ──cancel──▶ cancelled
 */
export const TRANSITIONS = {
  release: {
    from: ["assigned", "accepted"],
    to: "released",
    action: "RELEASE_TRIP",
    verb: "release",
  },
  start: {
    from: ["released"],
    to: "in_transit",
    action: "START_TRANSIT",
    verb: "start",
    extraSet: "actual_departure = COALESCE(actual_departure, NOW())",
  },
  deliver: {
    from: ["in_transit"],
    to: "delivered",
    action: "CONFIRM_DELIVERY",
    verb: "confirm delivery for",
    extraSet: "actual_arrival = NOW()",
  },
  /*
   * The load came back undelivered. Office only, and only from the driver's
   * "not delivered" report (deliveryReports.controller.js), which it settles in
   * the same transaction. No actual_arrival: a returned load is not a delivery,
   * on time or otherwise.
   */
  return: {
    from: ["in_transit"],
    to: "returned",
    action: "RETURN_TRIP",
    verb: "mark returned",
  },
  close: {
    from: ["delivered", "returned"],
    to: "operationally_closed",
    action: "CLOSE_TRIP",
    verb: "close",
  },
  cancel: {
    // pre-transit states, plus "rejected" so a dead trip can be discarded
    from: ["draft", "for_validation", "for_approval", "approved", "assigned", "accepted", "rejected"],
    to: "cancelled",
    action: "CANCEL_TRIP",
    verb: "cancel",
  },
};

/**
 * Run one transition inside a row lock + transaction, writing status history.
 * `remarks` is optional free text (POD note, cancellation reason, …).
 */
export async function runTransition(req, res, key, remarks = null, { beforeCommit, tripId: forTrip } = {}) {
  const { companyId, branchId, userId } = req.context;
  // the trip in the URL, or the one a caller names (a route keyed by something else)
  const tripId = Number(forTrip ?? req.params.id);
  const spec = TRANSITIONS[key];

  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();

    const [rows] = await conn.execute(
      `SELECT trip_ticket_id, ticket_no, status, route_distance_km FROM trip_tickets
       WHERE trip_ticket_id = ? AND company_id = ? AND branch_id = ? FOR UPDATE`,
      [tripId, companyId, branchId]
    );
    if (!rows.length) {
      await conn.rollback();
      return res.status(404).json({ success: false, message: "Trip not found." });
    }

    const from = rows[0].status;
    if (!spec.from.includes(from)) {
      await conn.rollback();
      return res.status(409).json({
        success: false,
        message: `Trip is ${from.replace(/_/g, " ")} — you can't ${spec.verb} it at this stage.`,
      });
    }
    // Starting from the office is held by the same pre-trip inspection rule as
    // the driver's Start: a failed critical item waits for Fleet's approval.
    if (key === "start") {
      const gate = await startGate(conn, { companyId, tripId });
      if (gate) {
        await conn.rollback();
        return res.status(409).json({ success: false, message: gate.message, code: gate.code });
      }
    }

    await conn.execute(
      `UPDATE trip_tickets SET status = ?${spec.extraSet ? `, ${spec.extraSet}` : ""} WHERE trip_ticket_id = ?`,
      [spec.to, tripId]
    );

    // Keep the assignment's own state in step with the trip. `is_current` is
    // NOT touched here — it means "the authoritative assignment for this trip"
    // and is only cleared when the trip is re-dispatched to someone else. What
    // makes a vehicle/driver "free" is the *trip* status (every busy-check also
    // filters `tt.status IN (assigned|accepted|released|in_transit)`), so a
    // completed/cancelled trip already frees them while the row stays visible
    // on the trip's Assignment tab and in the audit history.
    const assignmentStatus =
      spec.to === "cancelled" ? "cancelled"
      : ["delivered", "returned", "operationally_closed"].includes(spec.to) ? "completed"
      : spec.to === "released" ? "released"
      : null;
    if (assignmentStatus) {
      await conn.execute(
        `UPDATE trip_assignments
           SET status = ?
         WHERE trip_ticket_id = ? AND is_current = TRUE
           AND status NOT IN ('completed', 'cancelled')`,
        [assignmentStatus, tripId]
      );
    }

    // On close: add the trip's driven distance to the vehicle's odometer.
    // Prefer the actual GPS trail (summed), fall back to the routed distance.
    if (spec.to === "operationally_closed") {
      const [[asg]] = await conn.execute(
        `SELECT vehicle_id FROM trip_assignments WHERE trip_ticket_id = ? AND is_current = TRUE LIMIT 1`,
        [tripId]
      );
      // A trip with the driver's end odometer reading has already moved the
      // vehicle's odometer to it (fleet/odometer.service.js); adding the GPS
      // distance on top would count the same kilometres twice.
      const readings = asg?.vehicle_id ? await readingsFor(conn, tripId) : { start: null, end: null };
      let distanceKm = readings.end ? actualKm(readings) : null;
      let distanceSource = readings.end ? "driver_odometer" : null;
      let gps = { totalPoints: 0, usedPoints: 0, ignoredPoints: 0 };

      if (asg?.vehicle_id && !readings.end) {
        const [pts] = await conn.execute(
          `SELECT latitude, longitude, accuracy_meters, recorded_at FROM trip_tracking_points
           WHERE trip_ticket_id = ? ORDER BY recorded_at ASC`,
          [tripId]
        );
        gps = analyseTrail(pts);
        if (gps.distanceKm >= 0.5) {
          distanceKm = Math.round(gps.distanceKm * 10) / 10;
          distanceSource = "filtered_gps";
        } else {
          distanceKm = Number(rows[0].route_distance_km) || null;
          distanceSource = distanceKm ? "planned_route" : null;
        }
        if (distanceKm > 0) {
          await conn.execute(
            `UPDATE vehicles SET odometer = odometer + ? WHERE vehicle_id = ?`,
            [distanceKm, asg.vehicle_id]
          );
        }
      }

      await conn.execute(
        `UPDATE trip_tickets
            SET actual_distance_km = ?, distance_source = ?,
                gps_points_total = ?, gps_points_used = ?, gps_points_ignored = ?,
                distance_calculated_at = NOW()
          WHERE trip_ticket_id = ? AND company_id = ? AND branch_id = ?`,
        [
          distanceKm, distanceSource,
          readings.end ? null : gps.totalPoints,
          readings.end ? null : gps.usedPoints,
          readings.end ? null : gps.ignoredPoints,
          tripId, companyId, branchId,
        ]
      );
    }

    await conn.execute(
      `INSERT INTO trip_status_history
         (company_id, branch_id, trip_ticket_id, from_status, to_status, action, remarks, changed_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [companyId, branchId, tripId, from, spec.to, spec.action, remarks, userId]
    );

    // Some transitions carry structured records that must agree with the
    // status atomically. Proof of delivery is the first such record.
    if (beforeCommit) await beforeCommit(conn, { tripId, from, to: spec.to, trip: rows[0] });
    // the office recorded the delivery: a "not delivered" report waiting on it is settled with it
    if (spec.to === "delivered") await settleOnDelivery(conn, { tripId, userId });

    await conn.commit();

    // A delivery that is finished or called off ends any pause on it, so a trip
    // never goes on being shown as paused after it is over. Best effort: it
    // cannot fail the transition that has just committed.
    if (["delivered", "returned", "operationally_closed", "cancelled"].includes(spec.to)) {
      await endForTrip(tripId);
    }

    /*
     * Audited here, where every post-approval transition passes through.
     *
     * The operations module wrote nothing to the audit log at all — the core
     * workflow of a system sold on BIR compliance was the one part with no
     * trail. trip_status_history records the change, but it is a table nobody
     * outside operations reads and it cannot answer "what did this person do
     * today" across the system. Both now hold it.
     *
     * After the commit on purpose: an audit row for a transition that was
     * rolled back would be a record of something that never happened.
     */
    await recordAudit(req, {
      module: "operations",
      action: `trip.${key}`,
      entityType: "trip_ticket",
      entityId: tripId,
      summary: `${spec.verb.replace(/^./, (c) => c.toUpperCase())} trip ${rows[0].ticket_no}`,
      metadata: { from, to: spec.to, remarks: remarks || null },
    });

    publish(companyId, branchId, {
      type: "trip:status",
      tripId,
      status: spec.to,
      from,
    });

    res.json({
      success: true,
      message: `Trip ${spec.to.replace(/_/g, " ")}.`,
      data: { status: spec.to },
    });
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally {
    conn.release();
  }
}
