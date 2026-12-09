/**
 * 066 — explain the distance recorded when a trip closes.
 *
 * The vehicle odometer already receives either a driver's dashboard distance,
 * a filtered GPS trail, or the planned route fallback. Persisting the chosen
 * value and its source makes that decision visible and stable after GPS
 * retention removes the underlying trail.
 */

const COLUMNS = [
  ["actual_distance_km", "DECIMAL(10,1) NULL"],
  ["distance_source", "VARCHAR(24) NULL"],
  ["gps_points_total", "INT UNSIGNED NULL"],
  ["gps_points_used", "INT UNSIGNED NULL"],
  ["gps_points_ignored", "INT UNSIGNED NULL"],
  ["distance_calculated_at", "DATETIME NULL"],
];

const hasColumn = async (conn, column) => {
  const [rows] = await conn.query(
    `SELECT COLUMN_NAME FROM information_schema.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'trip_tickets' AND COLUMN_NAME = ?`,
    [column]
  );
  return rows.length > 0;
};

export async function up(conn) {
  for (const [name, definition] of COLUMNS) {
    // eslint-disable-next-line no-await-in-loop
    if (!(await hasColumn(conn, name))) {
      // Column names and definitions come only from the constant above.
      // eslint-disable-next-line no-await-in-loop
      await conn.query(`ALTER TABLE trip_tickets ADD COLUMN ${name} ${definition}`);
    }
  }
}
