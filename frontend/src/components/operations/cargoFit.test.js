import { describe, expect, it } from "vitest";
import { cargoFit, formatKg, parseWeight, rankVehicles, vehicleChoices } from "./cargoFit";

// shaped like the real fleet on the development database
const FIT = {
  types: [
    { type: "Container Truck", capacitiesKg: [], maxKg: null },
    { type: "Refrigerated Van", capacitiesKg: [3000, 3000, 3000], maxKg: 3000 },
    { type: "Box Truck", capacitiesKg: [4000, 4000, 7000], maxKg: 7000 },
    { type: "Closed Van", capacitiesKg: [4200, 5000, 5000, 5000], maxKg: 5000 },
    { type: "Flatbed Truck", capacitiesKg: [8500, 10000], maxKg: 10000 },
  ].sort((a, b) => (a.maxKg ?? 0) - (b.maxKg ?? 0)),
  largestKg: 10000,
};

const labels = (state) => state.options.map((o) => `${o.label}${o.disabled ? " [x]" : ""}`);

describe("cargo weight and vehicle type", () => {
  it("formats kilograms with thousands separators, so a typo stands out", () => {
    expect(formatKg(50000)).toBe("50,000 kg");
    expect(parseWeight("")).toBeNull();
    expect(Number.isNaN(parseWeight("-2"))).toBe(true);
  });

  it("3,500 kg: types that can carry it come first, smallest first; smaller ones are shown but can't be picked", () => {
    const state = cargoFit({ weight: "3500", requiredType: "", fit: FIT });
    expect(labels(state)).toEqual([
      "Any vehicle that can carry 3,500 kg",
      "Closed Van · up to 5,000 kg",
      "Box Truck · up to 7,000 kg",
      "Flatbed Truck · up to 10,000 kg",
      "Container Truck · capacity not recorded [x]",
      "Refrigerated Van · up to 3,000 kg · too small [x]",
    ]);
    expect(state.blocking).toBe(false);
    // counted per vehicle: 3 Box Trucks (4,000 kg ones too), 4 Closed Vans, 2 Flatbeds
    expect(state.weightNote).toEqual({ tone: "ok", text: "9 vehicles can carry this. You'll choose one in Dispatch." });
  });

  it("a weight no vehicle can carry blocks saving and says what to do", () => {
    const state = cargoFit({ weight: "12321", requiredType: "Closed Van", fit: FIT });
    expect(state.blocking).toBe(true);
    expect(state.weightNote.tone).toBe("error");
    expect(state.weightNote.text).toBe(
      "No vehicle can carry 12,321 kg. The largest one carries 10,000 kg. Check the weight, or split the cargo into more trips.",
    );
    expect(state.typeNote).toBeNull(); // one message, not two
    expect(state.options.slice(1).every((o) => o.disabled)).toBe(true);
  });

  it("a chosen type that is too small blocks saving, and the count follows the chosen type", () => {
    const tooSmall = cargoFit({ weight: "3500", requiredType: "Refrigerated Van", fit: FIT });
    expect(tooSmall.blocking).toBe(true);
    expect(tooSmall.typeNote.text).toBe(
      'The largest Refrigerated Van carries 3,000 kg, less than 3,500 kg. Choose a larger type, or "Any vehicle".',
    );

    const fine = cargoFit({ weight: "4500", requiredType: "Closed Van", fit: FIT });
    expect(fine.blocking).toBe(false);
    expect(fine.weightNote.text).toBe("3 vehicles of this type can carry this. You'll choose one in Dispatch.");
  });

  it("a saved type the fleet no longer has is shown, can't be re-picked, and blocks until changed", () => {
    const state = cargoFit({ weight: "1000", requiredType: "Wing Van", fit: FIT });
    expect(state.blocking).toBe(true);
    expect(state.typeNote.text).toBe('There is no Wing Van in your fleet. Choose another type, or "Any vehicle".');
    expect(state.options.at(-1)).toEqual({ value: "Wing Van", disabled: true, label: "Wing Van · not in your fleet" });
  });

  it("a saved type in different letter case still shows as selected", () => {
    const state = cargoFit({ weight: "4000", requiredType: "closed van", fit: FIT });
    expect(state.options.find((o) => o.label.startsWith("Closed Van")).value).toBe("closed van");
    expect(state.blocking).toBe(false);
  });

  it("zero or negative weight blocks saving", () => {
    for (const w of ["0", "-5"]) {
      const state = cargoFit({ weight: w, requiredType: "", fit: FIT });
      expect(state.blocking).toBe(true);
      expect(state.weightNote.text).toBe("Enter the weight in kilograms, more than 0.");
    }
  });

  it("no weight yet: every type can be picked and the largest capacity is mentioned", () => {
    const state = cargoFit({ weight: "", requiredType: "", fit: FIT });
    expect(state.blocking).toBe(false);
    expect(state.options[0].label).toBe("Any vehicle");
    expect(state.options.some((o) => o.disabled)).toBe(false);
    expect(state.weightNote.text).toMatch(/The largest one carries 10,000 kg/);
  });

  it("if capacities can't be loaded, the general list is offered and nothing is blocked (the server still checks)", () => {
    const state = cargoFit({ weight: "99999", requiredType: "", fit: null });
    expect(state.blocking).toBe(false);
    expect(state.options.length).toBeGreaterThan(5);
    expect(state.weightNote.text).toMatch(/couldn't be loaded/);
  });

  it("while capacities load there is no note yet and nothing is blocked", () => {
    const state = cargoFit({ weight: "3500", requiredType: "", fit: undefined });
    expect(state.blocking).toBe(false);
    expect(state.weightNote).toBeNull();
  });
});

const AVAILABLE = [
  { id: 1, plate: "ABC 1236", type: "Refrigerated Van", capacityKg: 3000 },
  { id: 2, plate: "ABC 1234", type: "Closed Van", capacityKg: 5000 },
  { id: 3, plate: "CEB 2002", type: "Flatbed Truck", capacityKg: 10000 },
  { id: 4, plate: "ABC 1237", type: "Box Truck", capacityKg: 4000 },
  { id: 5, plate: "GHI 3456", type: "Box Truck", capacityKg: null },
];

describe("vehicles offered when assigning a trip", () => {
  const view = (state) => state.options.map((o) => `${o.label}${o.disabled ? " [x]" : ""}`);

  it("3,500 kg: vehicles that fit first, smallest first; the rest say why, in kilograms", () => {
    const state = vehicleChoices({ vehicles: AVAILABLE, weight: "3500.00", requiredType: "" });
    expect(view(state)).toEqual([
      "ABC 1237 · Box Truck · carries 4,000 kg",
      "ABC 1234 · Closed Van · carries 5,000 kg",
      "CEB 2002 · Flatbed Truck · carries 10,000 kg",
      "ABC 1236 · Refrigerated Van · carries 3,000 kg · 500 kg short [x]",
      "GHI 3456 · Box Truck · capacity not recorded · add its capacity in Fleet [x]",
    ]);
    expect(state.note).toEqual({ tone: "ok", text: "3 of 5 available vehicles fit this trip (3,500 kg). The best fit is first." });
  });

  it("a required type is enforced as Dispatch does, case-insensitively", () => {
    const state = vehicleChoices({ vehicles: AVAILABLE, weight: "3500", requiredType: "closed van" });
    expect(state.options.filter((o) => !o.disabled).map((o) => o.value)).toEqual([2]);
    expect(view(state)).toContain("CEB 2002 · Flatbed Truck · carries 10,000 kg · not a closed van [x]");
    expect(state.note.text).toBe("1 of 5 available vehicles fit this trip (3,500 kg, closed van). The best fit is first.");
  });

  it("when nothing fits, says so and what to do", () => {
    const state = vehicleChoices({ vehicles: AVAILABLE, weight: "12000", requiredType: "" });
    expect(state.usableCount).toBe(0);
    expect(state.options.every((o) => o.disabled)).toBe(true);
    expect(state.note).toEqual({
      tone: "error",
      text: "No available vehicle fits this trip (12,000 kg). Free up a vehicle that does, or split the cargo.",
    });
  });

  it("a trip with no weight keeps every vehicle pickable and says capacity isn't checked", () => {
    const state = vehicleChoices({ vehicles: AVAILABLE, weight: null, requiredType: "" });
    expect(state.options.some((o) => o.disabled)).toBe(false);
    expect(state.note.text).toBe("This trip has no cargo weight, so vehicle capacity isn't checked.");
  });

  it("no vehicles at all: no note (the form already says none are available)", () => {
    expect(vehicleChoices({ vehicles: [], weight: "100", requiredType: "" }).note).toBeNull();
  });
});

describe("ranking the Dispatch board vehicles", () => {
  // the Dispatch board shape: plateNo + capacity (0 when not recorded)
  const BOARD = [
    { id: 1, plateNo: "AAA 100", type: "Box Truck", capacity: 4000 },
    { id: 2, plateNo: "BBB 200", type: "Closed Van", capacity: 3000 },
    { id: 3, plateNo: "CCC 300", type: "Closed Van", capacity: 0 },
    { id: 4, plateNo: "DDD 400", type: "Box Truck", capacity: 6000 },
  ];

  it("reads capacity as well as capacityKg; 0 counts as not recorded", () => {
    const r = rankVehicles({ vehicles: BOARD, weight: 3500 });
    expect(r.rows.map((x) => [x.vehicle.id, x.reason])).toEqual([
      [1, null],
      [4, null],
      [2, "500 kg short"],
      [3, "add its capacity in Fleet"],
    ]);
    expect(r.usableCount).toBe(2);
    expect(r.note.text).toBe("2 of 4 available vehicles fit this trip (3,500 kg). The best fit is first.");
  });

  it("keeps the vehicle object itself so the page can render and assign it", () => {
    const r = rankVehicles({ vehicles: BOARD, weight: 3500, requiredType: "box truck" });
    expect(r.rows[0].vehicle).toBe(BOARD[0]);
    expect(r.rows.find((x) => x.vehicle.id === 2).reason).toBe("not a box truck");
  });
});
