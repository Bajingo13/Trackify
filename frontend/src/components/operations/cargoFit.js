import { VEHICLE_TYPES } from "../../services/fleet/vehicleService";

/**
 * What the Create / Edit Trip form tells the admin about a cargo weight and its
 * required vehicle type. It follows the same rule the server enforces on save
 * (backend/src/modules/operations/vehicleFit.service.js), so the form never
 * lets through what the server would refuse, nor blocks what it would accept.
 *
 * `fit` is the /operations/trips/vehicle-fit answer: undefined while loading,
 * null when it could not be loaded, else { types: [{ type, maxKg, capacitiesKg }] }.
 */

const normal = (type) => String(type ?? "").trim().toLowerCase();

export const formatKg = (n) => `${Number(n).toLocaleString("en-US")} kg`;

/** null when empty, NaN when not a usable weight, else the number. */
export function parseWeight(value) {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : Number.NaN;
}

export function cargoFit({ weight, requiredType, fit }) {
  const weightKg = parseWeight(weight);
  const badWeight = Number.isNaN(weightKg);
  const haveWeight = weightKg != null && !badWeight;
  const loaded = Boolean(fit && Array.isArray(fit.types));
  const types = loaded ? fit.types : [];
  const largestKg = Math.max(0, ...types.map((t) => t.maxKg ?? 0)) || null;
  const wanted = normal(requiredType);
  const match = wanted ? types.find((t) => normal(t.type) === wanted) : null;
  const tooHeavy = loaded && haveWeight && largestKg != null && weightKg > largestKg;

  let weightNote = null;
  let typeNote = null;
  let blocking = false;

  if (badWeight) {
    weightNote = { tone: "error", text: "Enter the weight in kilograms, more than 0." };
    blocking = true;
  } else if (fit === null) {
    weightNote = { tone: "muted", text: "Vehicle capacities couldn't be loaded. The weight will still be checked when you save." };
  } else if (loaded && types.length === 0) {
    weightNote = { tone: "muted", text: "No vehicles are recorded yet, so the weight can't be checked. Add them in Fleet." };
  } else if (loaded && !haveWeight) {
    weightNote = {
      tone: "muted",
      text: largestKg
        ? `Enter the weight to see which vehicles can carry it. The largest one carries ${formatKg(largestKg)}.`
        : "Enter the weight to see which vehicles can carry it.",
    };
  } else if (tooHeavy) {
    weightNote = {
      tone: "error",
      text: `No vehicle can carry ${formatKg(weightKg)}. The largest one carries ${formatKg(largestKg)}. Check the weight, or split the cargo into more trips.`,
    };
    blocking = true;
  } else if (loaded && haveWeight) {
    if (largestKg == null) {
      weightNote = { tone: "muted", text: "No vehicle has a recorded capacity yet, so the weight can't be checked. Record capacities in Fleet." };
    } else {
      const pool = match ? [match] : types;
      const count = pool.reduce((n, t) => n + (t.capacitiesKg || []).filter((c) => c >= weightKg).length, 0);
      if (count > 0) {
        weightNote = {
          tone: "ok",
          text: match
            ? `${count} ${count === 1 ? "vehicle" : "vehicles"} of this type can carry this. You'll choose one in Dispatch.`
            : `${count} ${count === 1 ? "vehicle" : "vehicles"} can carry this. You'll choose one in Dispatch.`,
        };
      }
    }
  }

  // The required type, checked only against a loaded fleet and when the weight
  // itself is not already the problem.
  if (loaded && types.length > 0 && wanted && !tooHeavy && !badWeight) {
    if (!match) {
      typeNote = { tone: "error", text: `There is no ${String(requiredType).trim()} in your fleet. Choose another type, or "Any vehicle".` };
      blocking = true;
    } else if (haveWeight && !(match.maxKg >= weightKg)) {
      typeNote = {
        tone: "error",
        text: match.maxKg
          ? `The largest ${match.type} carries ${formatKg(match.maxKg)}, less than ${formatKg(weightKg)}. Choose a larger type, or "Any vehicle".`
          : `No ${match.type} has a recorded capacity, so it can't be checked. Record it in Fleet, or choose another type.`,
      };
      blocking = true;
    }
  }

  const any = {
    value: "",
    label: haveWeight && !tooHeavy ? `Any vehicle that can carry ${formatKg(weightKg)}` : "Any vehicle",
  };

  let options;
  if (!loaded) {
    // Capacities unknown: offer the general list, as before. The server still checks.
    options = [any, ...VEHICLE_TYPES.map((type) => ({ value: type, label: type }))];
    if (wanted && !VEHICLE_TYPES.some((t) => normal(t) === wanted)) {
      options.push({ value: requiredType, label: String(requiredType) });
    }
  } else {
    // Smallest that fits first: the best match is the top of the list.
    const valueOf = (t) => (match && t === match ? requiredType : t.type);
    const canCarry = (t) => (haveWeight ? (t.maxKg ?? 0) >= weightKg : true);
    const usable = types.filter(canCarry).map((t) => ({
      value: valueOf(t),
      label: t.maxKg ? `${t.type} · up to ${formatKg(t.maxKg)}` : `${t.type} · capacity not recorded`,
    }));
    const unusable = types.filter((t) => !canCarry(t)).map((t) => ({
      value: valueOf(t),
      disabled: true,
      label: t.maxKg ? `${t.type} · up to ${formatKg(t.maxKg)} · too small` : `${t.type} · capacity not recorded`,
    }));
    options = [any, ...usable, ...unusable];
    if (wanted && !match) options.push({ value: requiredType, disabled: true, label: `${String(requiredType).trim()} · not in your fleet` });
  }

  return { weightKg: haveWeight ? weightKg : null, weightNote, typeNote, blocking, options };
}
