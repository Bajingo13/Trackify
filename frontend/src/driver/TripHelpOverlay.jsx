import DriverSupport from "./DriverSupport";

/**
 * Opens trip support without navigating away from the trip underneath it.
 * Closing any first-level support screen restores that exact trip and map.
 */
export default function TripHelpOverlay({ detail, onChange }) {
  if (!detail) return null;

  const close = () => onChange(null);
  return (
    <div className="dr-sheetfull" role="dialog" aria-modal="true" aria-label="Trip help and support">
      <DriverSupport
        detail={detail}
        onDetail={(next) => onChange(next || null)}
        onBack={close}
        returnLabel="trip"
      />
    </div>
  );
}
