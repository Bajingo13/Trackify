import db from "../../config/db.js";
import { publish, publishToDriver } from "../../realtime/hub.js";
import { appendStaffNote, setTicketStatus } from "./support.service.js";
import { settleForTicket } from "./exceptionSync.service.js";
import { endForTrip } from "./pause.service.js";

const FINAL = new Set(["resumed", "cancelled"]);

export async function detailForTicket({ companyId, branchId, ticketId }) {
  const [[row]] = await db.execute(
    `SELECT assistance_id AS id, trip_ticket_id AS tripId, ticket_id AS ticketId,
            driver_id AS driverId, status, requested_at AS requestedAt,
            decided_at AS decidedAt, decided_by_name AS decidedByName,
            decision_note AS decisionNote
       FROM trip_assistance_requests
      WHERE ticket_id = ? AND company_id = ? AND branch_id = ? LIMIT 1`,
    [ticketId, companyId, branchId]
  );
  return row || null;
}

export async function markUnderReview({ companyId, branchId, ticketId }) {
  await db.execute(
    `UPDATE trip_assistance_requests SET status = 'under_review'
      WHERE ticket_id = ? AND company_id = ? AND branch_id = ? AND status = 'pending'`,
    [ticketId, companyId, branchId]
  );
}

export const DECISIONS = ["resume", "cancel"];

function decisionMessage(decision, note) {
  const suffix = note ? `\n\nInstructions from the office: ${note}` : "";
  if (decision === "resume") return `The office has checked your report. You may continue this trip.${suffix}`;
  return `The office has stopped this trip. Do not deliver the load. Bring it back to the warehouse.${suffix}`;
}

/**
 * Settle an assistance request under row locks, in one transaction.
 *
 *  - resume: the same driver continues; the in-transit lifecycle is untouched.
 *  - cancel ("Stop trip" on screen): the trip ends as `returned`, exactly as the
 *    lifecycle's own in_transit → returned transition does (assignment completed,
 *    RETURN_TRIP in the status history). A moving trip is never set to
 *    `cancelled`, which the lifecycle only allows before departure, so the load
 *    on the truck stays accounted for: the warehouse cargo list and the customer
 *    page already treat a returned trip as "not delivered".
 *
 * There is deliberately no "reassign": Dispatch only assigns trips that have not
 * left yet, so an in-transit handover has no flow to finish it and would leave
 * the exception open forever.
 */
export async function decide({ context, user, ticketId, decision, note, createIfMissing = null }) {
  if (!DECISIONS.includes(decision)) {
    return { status: 400, error: "Choose Resume trip or Stop trip." };
  }
  const cleanNote = String(note || "").trim();
  if (!cleanNote) return { status: 400, error: "Write a short note for the driver before choosing." };
  if (cleanNote.length > 500) return { status: 400, error: "Keep the note to the driver under 500 characters." };

  const conn = await db.getConnection();
  let request;
  let tripNo;
  try {
    await conn.beginTransaction();
    let [[row]] = await conn.execute(
      `SELECT a.assistance_id AS id, a.trip_ticket_id AS tripId, a.driver_id AS driverId,
              a.status, tt.ticket_no AS tripNo, tt.status AS tripStatus
         FROM trip_assistance_requests a
         JOIN trip_tickets tt ON tt.trip_ticket_id = a.trip_ticket_id
        WHERE a.ticket_id = ? AND a.company_id = ? AND a.branch_id = ?
        FOR UPDATE`,
      [ticketId, context.companyId, context.branchId]
    );
    if (!row && createIfMissing?.tripId) {
      const [[source]] = await conn.execute(
        `SELECT t.driver_id AS driverId, t.trip_ticket_id AS tripId,
                tt.ticket_no AS tripNo, tt.status AS tripStatus,
                ta.driver_id AS currentDriverId
           FROM support_tickets t
           JOIN trip_tickets tt ON tt.trip_ticket_id = t.trip_ticket_id
           JOIN trip_assignments ta ON ta.trip_ticket_id = tt.trip_ticket_id AND ta.is_current = TRUE
          WHERE t.ticket_id = ? AND t.company_id = ? AND t.branch_id = ?
            AND t.trip_ticket_id = ? FOR UPDATE`,
        [ticketId, context.companyId, context.branchId, createIfMissing.tripId]
      );
      if (!source || source.tripStatus !== "in_transit" || Number(source.driverId) !== Number(source.currentDriverId)) {
        await conn.rollback();
        return { status: 409, error: "This driver concern is no longer linked to the current in-transit assignment." };
      }
      const [created] = await conn.execute(
        `INSERT INTO trip_assistance_requests
           (company_id, branch_id, trip_ticket_id, ticket_id, driver_id, status)
         VALUES (?, ?, ?, ?, ?, 'under_review')`,
        [context.companyId, context.branchId, source.tripId, ticketId, source.driverId]
      );
      row = {
        id: created.insertId, tripId: source.tripId, driverId: source.driverId,
        status: "under_review", tripNo: source.tripNo, tripStatus: source.tripStatus,
      };
    }
    if (!row) {
      await conn.rollback();
      return { status: 404, error: "Trip outcome request not found." };
    }
    if (FINAL.has(row.status)) {
      await conn.rollback();
      return { status: 409, error: "A decision has already been made for this request. Refresh to see it." };
    }
    if (row.tripStatus !== "in_transit") {
      await conn.rollback();
      return {
        status: 409,
        error: `This trip is now ${String(row.tripStatus).replace(/_/g, " ")}, so it no longer needs a Resume or Stop decision. Resolve the exception instead.`,
      };
    }

    const next = decision === "resume" ? "resumed" : "cancelled";
    await conn.execute(
      `UPDATE trip_assistance_requests
          SET status = ?, decided_at = NOW(3), decided_by_user_id = ?,
              decided_by_name = ?, decision_note = ?
        WHERE assistance_id = ?`,
      [next, user.userId, String(user.name || user.email || "Operations").slice(0, 150), cleanNote, row.id]
    );

    const body = decisionMessage(decision, cleanNote);
    await appendStaffNote(conn, {
      ticketId, user, body, companyId: context.companyId, branchId: context.branchId,
    });

    await setTicketStatus(conn, ticketId, "resolved");
    await settleForTicket(conn, ticketId, "resolved", { userId: user.userId, note: cleanNote });

    const stopping = decision === "cancel";
    if (stopping) {
      // the lifecycle's in_transit → returned, written the way runTransition writes it
      await conn.execute("UPDATE trip_tickets SET status = 'returned' WHERE trip_ticket_id = ?", [row.tripId]);
      await conn.execute(
        `UPDATE trip_assignments SET status = 'completed'
          WHERE trip_ticket_id = ? AND is_current = TRUE AND status NOT IN ('completed','cancelled')`,
        [row.tripId]
      );
    }
    await conn.execute(
      `INSERT INTO trip_status_history
         (company_id, branch_id, trip_ticket_id, from_status, to_status, action, remarks, changed_by)
       VALUES (?, ?, ?, 'in_transit', ?, ?, ?, ?)`,
      [
        context.companyId, context.branchId, row.tripId,
        stopping ? "returned" : "in_transit",
        stopping ? "RETURN_TRIP" : "ASSISTANCE_RESUME",
        stopping ? `Stopped by the office after the driver asked for help: ${cleanNote}`.slice(0, 1000) : cleanNote,
        user.userId,
      ]
    );
    await conn.commit();
    request = { id: row.id, ticketId, tripId: row.tripId, driverId: row.driverId, status: next, decisionNote: cleanNote };
    tripNo = row.tripNo;
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally {
    conn.release();
  }

  publish(context.companyId, context.branchId, {
    type: decision === "cancel" ? "trip:status" : "support:ticket",
    tripId: request.tripId,
    status: decision === "cancel" ? "returned" : "in_transit",
  });
  publishToDriver(context.companyId, request.driverId, {
    type: "support:ticket", ticketId, tripId: request.tripId, assistanceStatus: request.status,
  });
  if (decision === "cancel") await endForTrip(request.tripId);
  return { request, tripNo };
}
