import { AlertCircle, CheckCircle2 } from "lucide-react";
import { Field, Select } from "../ui";
import { cargoFit, formatKg, parseWeight } from "./cargoFit";

const TONE = {
  ok: { color: "var(--ok)", Icon: CheckCircle2 },
  error: { color: "var(--danger)", Icon: AlertCircle },
  muted: { color: "var(--text-3)", Icon: null },
};

function Note({ id, note }) {
  if (!note) return null;
  const { color, Icon } = TONE[note.tone] || TONE.muted;
  return (
    <span
      id={id}
      role={note.tone === "error" ? "alert" : undefined}
      style={{ display: "flex", alignItems: "flex-start", gap: 6, fontSize: "var(--fs-12)", lineHeight: 1.45, color }}
    >
      {Icon && <Icon size={14} aria-hidden="true" style={{ flexShrink: 0, marginTop: 1 }} />}
      <span>{note.text}</span>
    </span>
  );
}

/**
 * The cargo Weight and Required vehicle type fields of the trip form. The type
 * list comes from the company's real fleet and follows the weight: types that
 * can carry it come first (smallest first), the rest are shown but can't be
 * picked, each with its capacity so the admin can see why.
 */
export default function CargoFitFields({ weight, onWeightChange, requiredType, onTypeChange, fit, inputStyle }) {
  const state = cargoFit({ weight, requiredType, fit });
  const parsed = parseWeight(weight);
  const showEcho = parsed != null && !Number.isNaN(parsed);

  // The notes sit beside each <label>, not inside it, so a screen reader names
  // the field "Weight (kg)" and reads the note as its description.
  return (
    <>
      <div style={{ display: "flex", flexDirection: "column", gap: 5 }}>
        <Field label="Weight (kg)">
          <input
            type="number"
            min="0"
            step="any"
            inputMode="decimal"
            style={inputStyle}
            value={weight}
            onChange={(e) => onWeightChange(e.target.value)}
            aria-invalid={state.weightNote?.tone === "error" || undefined}
            aria-describedby="cargo-weight-echo cargo-weight-note"
          />
        </Field>
        {showEcho && (
          <span
            id="cargo-weight-echo"
            style={{ fontSize: "var(--fs-12)", fontWeight: 600, color: "var(--text-2)", fontVariantNumeric: "tabular-nums" }}
          >
            {formatKg(parsed)}
          </span>
        )}
        <Note id="cargo-weight-note" note={state.weightNote} />
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: 5 }}>
        <Field label="Required vehicle type">
          <Select
            value={requiredType}
            onChange={onTypeChange}
            placeholder={state.options[0].label}
            options={state.options}
            error={Boolean(state.typeNote)}
            aria-label="Required vehicle type"
            wrapOptions
          />
        </Field>
        <Note id="cargo-type-note" note={state.typeNote} />
      </div>
    </>
  );
}
