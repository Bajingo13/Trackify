import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("./VehiclePhoto", () => ({ default: () => <span data-testid="truck" /> }));

const { default: VehicleCard } = await import("./VehicleCard");

const truck = { id: 1, plateNo: "FIT 4000", type: "Box Truck", capacityKg: 4000, odometerReading: 42000, status: "Available" };

describe("VehicleCard load line (Dispatch picker)", () => {
  it("says the room left in kilograms, never a percentage", () => {
    render(<VehicleCard vehicle={truck} variant="compact" loadKg={3500} />);
    expect(screen.getByText("500 kg room to spare")).toBeInTheDocument();
    expect(screen.getByText("3,500 of 4,000 kg")).toBeInTheDocument();
    expect(screen.queryByText(/%/)).not.toBeInTheDocument();
  });

  it("an exact fit says it is full", () => {
    render(<VehicleCard vehicle={truck} variant="compact" loadKg="4000.00" />);
    expect(screen.getByText("Full load, no room to spare")).toBeInTheDocument();
  });

  it("an overload says by how many kilograms", () => {
    render(<VehicleCard vehicle={{ ...truck, capacityKg: 3000 }} variant="compact" loadKg={3500} />);
    expect(screen.getByText("500 kg over capacity")).toBeInTheDocument();
    expect(screen.getByText("3,500 of 3,000 kg")).toBeInTheDocument();
  });

  it("no cargo weight, or no recorded capacity: no load line at all", () => {
    const { rerender } = render(<VehicleCard vehicle={truck} variant="compact" />);
    expect(screen.queryByText(/room to spare|over capacity/)).not.toBeInTheDocument();
    rerender(<VehicleCard vehicle={{ ...truck, capacityKg: null }} variant="compact" loadKg={3500} />);
    expect(screen.queryByText(/room to spare|over capacity/)).not.toBeInTheDocument();
  });
});
