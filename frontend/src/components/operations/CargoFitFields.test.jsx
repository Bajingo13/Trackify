import { useState } from "react";
import { describe, expect, it } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import CargoFitFields from "./CargoFitFields";

const FIT = {
  types: [
    { type: "Refrigerated Van", capacitiesKg: [3000], maxKg: 3000 },
    { type: "Closed Van", capacitiesKg: [5000], maxKg: 5000 },
    { type: "Flatbed Truck", capacitiesKg: [10000], maxKg: 10000 },
  ],
  largestKg: 10000,
};

function Harness({ initialWeight = "", initialType = "", fit = FIT }) {
  const [weight, setWeight] = useState(initialWeight);
  const [type, setType] = useState(initialType);
  return (
    <CargoFitFields weight={weight} onWeightChange={setWeight} requiredType={type} onTypeChange={setType} fit={fit} />
  );
}

describe("the trip form's cargo fields", () => {
  it("shows the typed weight with separators and how many vehicles can carry it", () => {
    render(<Harness />);
    fireEvent.change(screen.getByLabelText("Weight (kg)"), { target: { value: "3500" } });
    expect(screen.getByText("3,500 kg")).toBeInTheDocument();
    expect(screen.getByText("2 vehicles can carry this. You'll choose one in Dispatch.")).toBeInTheDocument();
  });

  it("a mistyped weight shows the problem right away, as an alert", () => {
    render(<Harness />);
    fireEvent.change(screen.getByLabelText("Weight (kg)"), { target: { value: "50000" } });
    expect(screen.getByText("50,000 kg")).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "No vehicle can carry 50,000 kg. The largest one carries 10,000 kg. Check the weight, or split the cargo into more trips.",
    );
  });

  it("the type list follows the weight: a too-small type is listed with its capacity but can't be picked", () => {
    render(<Harness initialWeight="3500" />);
    fireEvent.click(screen.getByRole("combobox", { name: "Required vehicle type" }));
    const options = screen.getAllByRole("option").map((o) => o.textContent);
    expect(options).toEqual([
      "Any vehicle that can carry 3,500 kg",
      "Closed Van · up to 5,000 kg",
      "Flatbed Truck · up to 10,000 kg",
      "Refrigerated Van · up to 3,000 kg · too small",
    ]);
    const tooSmall = screen.getByRole("option", { name: /Refrigerated Van/ });
    expect(tooSmall).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(tooSmall);
    expect(screen.getByRole("combobox", { name: "Required vehicle type" })).toHaveTextContent("Any vehicle that can carry 3,500 kg");

    fireEvent.click(screen.getByRole("option", { name: /Closed Van/ }));
    expect(screen.getByRole("combobox", { name: "Required vehicle type" })).toHaveTextContent("Closed Van · up to 5,000 kg");
  });

  it("raising the weight past the chosen type explains what to change", () => {
    render(<Harness initialWeight="2000" initialType="Refrigerated Van" />);
    expect(screen.queryByRole("alert")).toBeNull();
    fireEvent.change(screen.getByLabelText("Weight (kg)"), { target: { value: "3500" } });
    expect(screen.getByRole("alert")).toHaveTextContent(
      'The largest Refrigerated Van carries 3,000 kg, less than 3,500 kg. Choose a larger type, or "Any vehicle".',
    );
  });
});
