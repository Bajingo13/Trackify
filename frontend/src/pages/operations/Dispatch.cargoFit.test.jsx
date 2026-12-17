import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  board: vi.fn(),
  recommendations: vi.fn(),
  assign: vi.fn(),
  toast: vi.fn(),
}));

vi.mock("../../components/layout/AppShell", () => ({ default: ({ children }) => <div>{children}</div> }));
vi.mock("../../components/operations/DispatchHero", () => ({ default: () => <div>Dispatch summary</div> }));
vi.mock("../../components/fleet/VehiclePhoto", () => ({ default: ({ type }) => <span aria-label={`${type} vehicle`} /> }));
vi.mock("../../services/realtime", () => ({ useRealtime: () => {} }));
vi.mock("../../components/shared/Toast", () => ({ useToast: () => ({ addToast: state.toast }) }));
vi.mock("../../services/operations/dispatchService", () => ({
  getDispatchBoard: (...args) => state.board(...args),
  getDispatchRecommendations: (...args) => state.recommendations(...args),
  assignTrip: (...args) => state.assign(...args),
  validateAssignment: () => ({ checks: [], ready: false }),
  fmtDate: (value) => String(value || "—"),
  fmtDateTime: (value) => String(value || "Not scheduled"),
}));

const trip = {
  id: 42,
  trip_ticket_id: 42,
  ticketNo: "TT-2026-000050",
  customer: "Mindanao Hardware",
  origin: "Davao City",
  destination: "Tagum",
  scheduledDeparture: "2026-12-20 06:00:00",
  cargoDescription: "Cement",
  cargoWeight: 3500,
  requiredVehicleType: "",
  status: "approved",
};

const vehicles = [
  { id: 1, plateNo: "BIG 6000", type: "Box Truck", capacity: 6000, registrationExpiry: "2027-08-20" },
  { id: 2, plateNo: "SML 3000", type: "Closed Van", capacity: 3000, registrationExpiry: "2027-08-20" },
  { id: 3, plateNo: "FIT 4000", type: "Box Truck", capacity: 4000, registrationExpiry: "2027-08-20" },
  { id: 4, plateNo: "NOC 0000", type: "Closed Van", capacity: 0, registrationExpiry: "2027-08-20" },
];

const { default: DispatchPage } = await import("./Dispatch");

function vehicleColumn(container) {
  return container.querySelectorAll(".ops-dispatch-column")[2];
}
function rowFor(container, plate) {
  return within(vehicleColumn(container)).getByText(plate).closest(".ops-res-row");
}
function platesInOrder(scope) {
  return [...scope.querySelectorAll(".ops-res-name, .tk-mono")]
    .map((n) => n.textContent)
    .filter((t) => /^[A-Z]{3} \d{4}$/.test(t));
}

describe("Dispatch vehicles follow the picked trip's cargo weight", () => {
  beforeEach(() => {
    state.board.mockReset().mockResolvedValue({
      unassignedTrips: [trip],
      availableDrivers: [],
      availableVehicles: vehicles,
    });
    state.recommendations.mockReset().mockResolvedValue({ recommendationId: null, trip: { id: 42 }, drivers: [], vehicles: [] });
    state.assign.mockReset();
    state.toast.mockReset();
  });

  it("before a trip is picked, every vehicle is pickable and nothing is said about weight", async () => {
    const { container } = render(<DispatchPage />);
    await screen.findAllByText("TT-2026-000050");
    expect(screen.queryByText(/Can't take this trip/)).not.toBeInTheDocument();
    expect(rowFor(container, "SML 3000").getAttribute("aria-disabled")).toBeNull();
  });

  it("after picking a 3,500 kg trip: fitting vehicles first (smallest first), the rest greyed out with the reason", async () => {
    const { container } = render(<DispatchPage />);
    await screen.findAllByText("TT-2026-000050");
    fireEvent.click(screen.getAllByText("TT-2026-000050")[0].closest('[role="button"]'));

    const column = vehicleColumn(container);
    expect(await within(column).findByText(
      "2 of 4 available vehicles fit this trip (3,500 kg). The best fit is first.",
    )).toBeInTheDocument();
    expect(platesInOrder(column)).toEqual(["FIT 4000", "BIG 6000", "SML 3000", "NOC 0000"]);

    const small = rowFor(container, "SML 3000");
    expect(small).toHaveAttribute("aria-disabled", "true");
    expect(small).not.toHaveAttribute("role", "button");
    expect(within(small).getByText(/Can't take this trip · 500 kg short/)).toBeInTheDocument();
    expect(within(rowFor(container, "NOC 0000")).getByText(/add its capacity in Fleet/)).toBeInTheDocument();

    // clicking a vehicle that can't carry it does nothing
    fireEvent.click(small);
    expect(container.querySelector(".tk-pairbar")).toHaveTextContent(/Vehicle\s*Pick one/);

    // one that fits can be picked
    fireEvent.click(rowFor(container, "FIT 4000"));
    expect(container.querySelector(".tk-pairbar")).toHaveTextContent(/FIT 4000/);
  });

  it("when no available vehicle fits, says so plainly", async () => {
    state.board.mockResolvedValue({
      unassignedTrips: [{ ...trip, cargoWeight: 12000 }],
      availableDrivers: [],
      availableVehicles: vehicles,
    });
    const { container } = render(<DispatchPage />);
    await screen.findAllByText("TT-2026-000050");
    fireEvent.click(screen.getAllByText("TT-2026-000050")[0].closest('[role="button"]'));
    const alert = await within(vehicleColumn(container)).findByRole("alert");
    expect(alert).toHaveTextContent("No available vehicle fits this trip (12,000 kg). Free up a vehicle that does, or split the cargo.");
  });

  it("the Assign Resources dialog uses the same order and blocks the ones that can't carry it", async () => {
    render(<DispatchPage />);
    await screen.findAllByText("TT-2026-000050");
    fireEvent.click(screen.getByRole("button", { name: /Assign/ }));

    const dialog = screen.getByText("Assign Resources").closest(".ops-modal");
    expect(within(dialog).getByText(/2 of 4 available vehicles fit this trip/)).toBeInTheDocument();
    expect(platesInOrder(dialog)).toEqual(["FIT 4000", "BIG 6000", "SML 3000", "NOC 0000"]);

    const small = within(dialog).getByText("SML 3000").closest('[aria-disabled="true"]');
    expect(small).toBeTruthy();
    expect(within(small).getByText(/Can't take this trip · 500 kg short/)).toBeInTheDocument();
    expect(within(small).queryByRole("button")).not.toBeInTheDocument();
  });
});
