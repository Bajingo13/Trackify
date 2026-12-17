import { describe, expect, it } from "vitest";
import { cargoFit, formatKg, parseWeight } from "./cargoFit";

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
