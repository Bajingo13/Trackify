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

/**
 * Which of these vehicles can take a trip, mirroring the checks Dispatch makes
 * on assign (dispatch.controller.js): the required type, a recorded capacity
 * when the cargo has a weight, and enough capacity. Vehicles that can go come
 * first, smallest that fits first; the rest follow, each with the reason.
 *
 * vehicles: any shape with an id, a type and a capacity — `capacityKg` (trip
 * Assign form) or `capacity` (Dispatch board). A capacity of 0 or less counts
 * as not recorded, the same as the server.
 *
 * Returns { rows: [{ vehicle, cap, reason }], usableCount, note }.
 */
export function rankVehicles({ vehicles, weight, requiredType }) {
  const parsed = parseWeight(weight);
  const weightKg = parsed != null && !Number.isNaN(parsed) ? parsed : null;
  const wantedLabel = String(requiredType ?? "").trim();
  const wanted = normal(wantedLabel);
  const label = (v) => String(v.plate ?? v.plateNo ?? "");

  const rows = (vehicles || []).map((vehicle) => {
    const raw = Number(vehicle.capacityKg ?? vehicle.capacity);
    const cap = raw > 0 ? raw : null;
    let reason = null;
    if (wanted && normal(vehicle.type) !== wanted) reason = `not a ${wantedLabel}`;
    else if (weightKg != null && cap == null) reason = "add its capacity in Fleet";
    else if (weightKg != null && cap < weightKg) reason = `${formatKg(Math.ceil(weightKg - cap))} short`;
    return { vehicle, cap, reason };
  });

  const usable = rows.filter((r) => !r.reason)
    .sort((a, b) => (a.cap ?? Infinity) - (b.cap ?? Infinity) || label(a.vehicle).localeCompare(label(b.vehicle)));
  const blocked = rows.filter((r) => r.reason)
    .sort((a, b) => (b.cap ?? -1) - (a.cap ?? -1) || label(a.vehicle).localeCompare(label(b.vehicle)));

  const needs = [weightKg != null ? formatKg(weightKg) : null, wantedLabel || null].filter(Boolean).join(", ");
  let note = null;
  if (rows.length === 0) {
    note = null; // the screen already says there are no available vehicles
  } else if (!needs) {
    note = { tone: "muted", text: "This trip has no cargo weight, so vehicle capacity isn't checked." };
  } else if (usable.length === 0) {
    note = {
      tone: "error",
      text: `No available vehicle fits this trip (${needs}). Free up a vehicle that does, or split the cargo.`,
    };
  } else {
    note = {
      tone: "ok",
      text: `${usable.length} of ${rows.length} available ${rows.length === 1 ? "vehicle fits" : "vehicles fit"} this trip (${needs}). The best fit is first.`,
    };
  }

  return { rows: [...usable, ...blocked], usableCount: usable.length, note };
}

/**
 * rankVehicles as Select options for the trip Assign form:
 * "PLATE · Type · carries X kg[ · reason]", the ones that can't go disabled.
 *
 * vehicles: [{ id, plate, type, capacityKg }]
 */
export function vehicleChoices({ vehicles, weight, requiredType }) {
  const { rows, usableCount, note } = rankVehicles({ vehicles, weight, requiredType });
  const options = rows.map(({ vehicle: v, cap, reason }) => {
    const parts = [v.plate, v.type, cap != null ? `carries ${formatKg(cap)}` : "capacity not recorded"].filter(Boolean);
    if (reason) parts.push(reason);
    return reason ? { value: v.id, label: parts.join(" · "), disabled: true } : { value: v.id, label: parts.join(" · ") };
  });
  return { options, usableCount, note };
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
