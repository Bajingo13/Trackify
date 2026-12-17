/**
 * 067 — Driver assistance requests for an in-transit trip.
 *
 * A short pause remains owned by trip_pauses. This table records the separate
 * case where a driver needs an operational decision from the office. The
 * support ticket provides the conversation and the linked operational
 * exception keeps the request on Operations → Exceptions.
 *
 * Status notes: 'cancelled' means the office chose Stop trip (the trip itself
 * becomes 'returned'). 'reassignment_pending' is no longer written, because there
 * is no in-transit reassign; it stays so every database matches the one already
 * migrated.
 */

export async function up(conn) {
  await conn.query(`
    CREATE TABLE IF NOT EXISTS trip_assistance_requests (
      assistance_id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      company_id INT UNSIGNED NOT NULL,
      branch_id INT UNSIGNED NOT NULL,
      trip_ticket_id INT UNSIGNED NOT NULL,
      ticket_id BIGINT UNSIGNED NOT NULL,
      driver_id INT UNSIGNED NOT NULL,

      status ENUM('pending','under_review','reassignment_pending','resumed','cancelled')
        NOT NULL DEFAULT 'pending',
      requested_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
      decided_at DATETIME(3) NULL,
      decided_by_user_id INT UNSIGNED NULL,
      decided_by_name VARCHAR(150) NULL,
      decision_note VARCHAR(500) NULL,

      UNIQUE KEY uq_trip_assistance_ticket (ticket_id),
      KEY ix_trip_assistance_trip (trip_ticket_id, status, requested_at),
      KEY ix_trip_assistance_scope (company_id, branch_id, status, requested_at),

      FOREIGN KEY (trip_ticket_id) REFERENCES trip_tickets(trip_ticket_id) ON DELETE CASCADE,
      FOREIGN KEY (ticket_id) REFERENCES support_tickets(ticket_id) ON DELETE CASCADE,
      FOREIGN KEY (driver_id) REFERENCES drivers(driver_id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  `);
}
