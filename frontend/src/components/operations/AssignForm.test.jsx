import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import AssignForm from "./AssignForm";

const state = vi.hoisted(() => ({ resources: null }));
vi.mock("../../services/operations/tripService", () => ({
  getAssignableResources: () => Promise.resolve(state.resources),
}));

const vehicle = (id, plate, type, capacityKg) => ({ id, label: plate, sub: type, plate, type, capacityKg });

describe("Assign driver & vehicle", () => {
  beforeEach(() => {
    state.resources = {
      drivers: [{ id: 7, label: "Juan Dela Cruz", sub: "E-0007" }],
      vehicles: [
        vehicle(1, "ABC 1236", "Refrigerated Van", 3000),
        vehicle(2, "ABC 1234", "Closed Van", 5000),
        vehicle(3, "CEB 2002", "Flatbed Truck", 10000),
      ],
    };
  });

  it("lists vehicles that can carry the trip first, and a too-small one can't be picked", async () => {
    const onSubmit = vi.fn();
    render(<AssignForm trip={{ cargoWeight: "3500.00", requiredVehicleType: "" }} onCancel={() => {}} onSubmit={onSubmit} />);

    expect(await screen.findByText("2 of 3 available vehicles fit this trip (3,500 kg). The best fit is first.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("combobox", { name: "Vehicle" }));
    expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual([
      "ABC 1234 · Closed Van · carries 5,000 kg",
      "CEB 2002 · Flatbed Truck · carries 10,000 kg",
      "ABC 1236 · Refrigerated Van · carries 3,000 kg · 500 kg short",
    ]);
    fireEvent.click(screen.getByRole("option", { name: /Refrigerated Van/ }));
    expect(screen.getByRole("button", { name: "Assign" })).toBeDisabled();
  });

  it("assigns the driver and a vehicle that fits", async () => {
    const onSubmit = vi.fn();
    render(<AssignForm trip={{ cargoWeight: 3500, requiredVehicleType: "" }} onCancel={() => {}} onSubmit={onSubmit} />);
    fireEvent.click(await screen.findByRole("combobox", { name: "Driver" }));
    fireEvent.click(screen.getByRole("option", { name: /Juan Dela Cruz/ }));
    fireEvent.click(screen.getByRole("combobox", { name: "Vehicle" }));
    fireEvent.click(screen.getByRole("option", { name: /ABC 1234/ }));
    fireEvent.click(screen.getByRole("button", { name: "Assign" }));
    expect(onSubmit).toHaveBeenCalledWith({ driverId: 7, vehicleId: 2 }, expect.any(Function));
  });

  it("when no available vehicle fits, it says so as an alert", async () => {
    render(<AssignForm trip={{ cargoWeight: 12000, requiredVehicleType: "" }} onCancel={() => {}} onSubmit={() => {}} />);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "No available vehicle fits this trip (12,000 kg). Free up a vehicle that does, or split the cargo.",
    );
  });
});
