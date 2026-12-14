/**
 * A short pause is different from a trip the driver cannot continue.
 * Store that difference here so the office can see which reports need an
 * urgent response. Both still use the same support request and trip history.
 */

async function hasColumn(conn, column) {
  const [rows] = await conn.query(
    `SELECT COLUMN_NAME FROM information_schema.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'trip_pauses' AND COLUMN_NAME = ?`,
    [column]
  );
  return rows.length > 0;
}

export async function up(conn) {
  if (!(await hasColumn(conn, "request_kind"))) {
    await conn.query(`
      ALTER TABLE trip_pauses
        ADD COLUMN request_kind ENUM('pause','cannot_continue') NOT NULL DEFAULT 'pause' AFTER ticket_id,
        ADD KEY ix_trip_pauses_kind (company_id, branch_id, request_kind, status, requested_at)
    `);
  }
}
