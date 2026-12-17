import { useEffect, useState } from "react";
import { AlertCircle, CheckCircle2 } from "lucide-react";
import { Button, Field, Select } from "../ui";
import { SkeletonText } from "../../motion/Skeleton";
import { getAssignableResources } from "../../services/operations/tripService";
import { vehicleChoices } from "./cargoFit";

const TONE = {
  ok: { color: "var(--ok)", Icon: CheckCircle2 },
  error: { color: "var(--danger)", Icon: AlertCircle },
  muted: { color: "var(--text-3)", Icon: null },
};

/**
 * Assign a driver and a vehicle to a trip (Trips → a trip → Assign).
 *
 * The vehicle list follows the trip's cargo: vehicles that fit come first,
 * smallest that fits first, and the ones Dispatch would refuse (wrong type,
 * too small, capacity not recorded) stay listed but can't be picked, each
 * saying why on its own line.
 */
export default function AssignForm({ trip, busy, onCancel, onSubmit }) {
  const [res, setRes] = useState(null);
  const [driverId, setDriverId] = useState("");
  const [vehicleId, setVehicleId] = useState("");
  const [crossWarn, setCrossWarn] = useState("");
  // a new pick is a new decision — drop any prior cross-branch warning
  useEffect(() => { setCrossWarn(""); }, [driverId, vehicleId]);
  useEffect(() => { getAssignableResources().then(setRes).catch(() => setRes({ drivers: [], vehicles: [] })); }, []);
  if (!res) return <SkeletonText lines={3} />;

  const choices = vehicleChoices({
    vehicles: res.vehicles,
    weight: trip?.cargoWeight,
    requiredType: trip?.requiredVehicleType,
  });
  const note = choices.note;
  const { color, Icon } = (note && TONE[note.tone]) || TONE.muted;

  const submit = (allowCrossBranch) =>
    onSubmit(
      { driverId: Number(driverId), vehicleId: Number(vehicleId), ...(allowCrossBranch ? { allowCrossBranch: true } : {}) },
      (msg) => setCrossWarn(msg),
    );

  return (
    <div style={{ display: "grid", gap: "var(--s-3)" }}>
      <Field label="Driver" required>
        <Select value={driverId} onChange={setDriverId} placeholder="— available drivers —"
          aria-label="Driver"
          options={res.drivers.map((d) => ({ value: d.id, label: `${d.label} · ${d.sub}` }))} />
      </Field>
      <div style={{ display: "flex", flexDirection: "column", gap: 5 }}>
        <Field label="Vehicle" required>
          <Select value={vehicleId} onChange={setVehicleId} placeholder="— available vehicles —"
            aria-label="Vehicle"
            wrapOptions
            options={choices.options} />
        </Field>
        {note && (
          <span
            role={note.tone === "error" ? "alert" : undefined}
            style={{ display: "flex", alignItems: "flex-start", gap: 6, fontSize: "var(--fs-12)", lineHeight: 1.45, color }}
          >
            {Icon && <Icon size={14} aria-hidden="true" style={{ flexShrink: 0, marginTop: 1 }} />}
            <span>{note.text}</span>
          </span>
        )}
      </div>
      {(!res.drivers.length || !res.vehicles.length) && (
        <p style={{ fontSize: "var(--fs-12)", color: "var(--warn)" }}>No available {!res.drivers.length ? "drivers" : "vehicles"} right now.</p>
      )}
      {crossWarn && (
        <div style={{ padding: "10px 12px", borderRadius: "var(--r-2)", background: "var(--warn-bg, #FFFBEB)", border: "1px solid var(--warn)", fontSize: "var(--fs-12)", color: "var(--warn)" }}>
          <strong>Different branch.</strong> {crossWarn}
        </div>
      )}
      <div style={{ display: "flex", justifyContent: "flex-end", gap: "var(--s-2)", marginTop: 4 }}>
        <Button variant="secondary" size="sm" onClick={onCancel}>Cancel</Button>
        <Button variant={crossWarn ? "danger-solid" : "primary"} size="sm" loading={busy} disabled={!driverId || !vehicleId} onClick={() => submit(Boolean(crossWarn))}>
          {crossWarn ? "Assign anyway" : "Assign"}
        </Button>
      </div>
    </div>
  );
}
