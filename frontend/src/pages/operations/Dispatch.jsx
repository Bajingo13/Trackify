import LoadFailure, { StaleData } from "../../components/shared/LoadFailure";
import { useState, useMemo, useRef, useEffect, useCallback } from "react";
import AppShell from "../../components/layout/AppShell";
import { useAutoRefresh, relativeTime } from "../../hooks/useAutoRefresh";
import {
  Search, Truck, User, MapPin, Calendar, Clock, AlertTriangle,
  CheckCircle2, XCircle, ArrowRight, RotateCcw, Filter, ChevronDown, X, FileText,
} from "lucide-react";
import TripStatusBadge from "../../components/operations/TripStatusBadge";
import { getDispatchBoard, validateAssignment, assignTrip, fmtDate, fmtDateTime } from "../../services/operations/dispatchService";
import { licenceExpiry } from "../../services/fleet/licenceExpiry";
import { useRealtime } from "../../services/realtime";
import VehicleCard from "../../components/fleet/VehicleCard";
import VehiclePhoto from "../../components/fleet/VehiclePhoto";
import DispatchHero from "../../components/operations/DispatchHero";
import SmartRecommendations from "../../components/operations/SmartRecommendations";
import { rankVehicles } from "../../components/operations/cargoFit";
import { useToast } from "../../components/shared/Toast";
import { estimateLiveEta, formatEtaClock } from "../../services/operations/liveEta";
import "../../styles/operations.css";

const V_STYLE = {
  pass: { cls: "ops-validation-passed", Icon: CheckCircle2, color: "#15803D" },
  fail: { cls: "ops-validation-failed", Icon: XCircle, color: "#B91C1C" },
  warn: { cls: "ops-validation-failed", Icon: AlertTriangle, color: "#B45309" },
  pending: { cls: "", Icon: Clock, color: "var(--trackify-text-muted)" },
};

const FIT_TONE = {
  ok: { color: "var(--ok)", Icon: CheckCircle2 },
  error: { color: "var(--danger)", Icon: AlertTriangle },
  muted: { color: "var(--text-3)", Icon: null },
};

/** "3 of 5 available vehicles fit this trip (3,500 kg)…" above a vehicle list. */
function FitNote({ note }) {
  if (!note) return null;
  const { color, Icon } = FIT_TONE[note.tone] || FIT_TONE.muted;
  return (
    <div
      role={note.tone === "error" ? "alert" : undefined}
      style={{ display: "flex", alignItems: "flex-start", gap: 6, fontSize: 12, lineHeight: 1.45, color, margin: "0 0 8px" }}
    >
      {Icon && <Icon size={14} aria-hidden="true" style={{ flexShrink: 0, marginTop: 1 }} />}
      <span>{note.text}</span>
    </div>
  );
}

/** Why a vehicle can't take the chosen trip, in kilograms or by type. */
function CantTake({ reason }) {
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 4, marginTop: 4, fontSize: 12, fontWeight: 600, color: "var(--danger)" }}>
      <XCircle size={12} aria-hidden="true" style={{ flexShrink: 0 }} />
      <span>Can't take this trip · {reason}</span>
    </div>
  );
}

const BLOCKED_STYLE = { opacity: 0.6, cursor: "not-allowed" };

// Two columns where there is room (desktop dialog), one on a phone, so the
// cards and the validation checks are never squeezed into half a phone width.
const twoUp = (gap) => ({
  display: "grid",
  gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 300px), 1fr))",
  gap,
});

function AssignmentPanel({ trip, drivers, vehicles, onClose, onAssign }) {
  const [selectedDriver, setSelectedDriver] = useState(null);
  const [selectedVehicle, setSelectedVehicle] = useState(null);
  const [recommendation, setRecommendation] = useState(null);
  const validation = useMemo(() => {
    return validateAssignment(trip, selectedDriver, selectedVehicle);
  }, [trip, selectedDriver, selectedVehicle]);
  // Vehicles that fit come first (smallest that fits first); the rest stay
  // listed but can't be picked, each saying why.
  const fit = useMemo(() => rankVehicles({
    vehicles,
    weight: trip?.cargoWeight,
    requiredType: trip?.requiredVehicleType,
  }), [vehicles, trip]);

  return (
    <div className="ops-modal-overlay soft-modal-backdrop" onClick={onClose}>
      <div className="ops-modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 780 }}>
        <div className="ops-modal-header">
          <div>
            <h3 className="ops-modal-title">Assign Resources</h3>
            <span style={{ fontSize: 13, color: "var(--trackify-text-secondary)" }}>
              {trip.ticketNo} — {trip.customer}
            </span>
          </div>
          <button className="ops-btn ops-btn-ghost" onClick={onClose}>
            <X size={18} />
          </button>
        </div>

        <div className="ops-modal-body">
          <SmartRecommendations
            trip={trip}
            onSnapshot={setRecommendation}
          />
          <div style={twoUp(16)}>
            <div>
              <h4 className="ops-section-title" style={{ display: "flex", alignItems: "center", gap: 6 }}>
                <User size={14} /> Select Driver
              </h4>
              <div style={{ display: "flex", flexDirection: "column", gap: 6, maxHeight: 220, overflowY: "auto" }}>
                {drivers.map((d) => (
                  <div
                    key={d.id}
                    className={`ops-dispatch-card ${selectedDriver?.id === d.id ? "selected" : ""}`}
                    onClick={() => setSelectedDriver(d)}
                    style={{ padding: "10px 12px" }}
                  >
                    <div className="ops-dispatch-card-title">{d.name}</div>
                    <div className="ops-dispatch-card-detail">
                      Licence: {d.licenseNo}{d.licenseType ? ` · ${d.licenseType}` : ""}
                    </div>
                    <div className="ops-dispatch-card-detail">
                      Expires: {fmtDate(d.licenseExpiry)}
                      {licenceExpiry(d.licenseExpiry).state === "expiring" && (
                        <span style={{ color: "#B45309", marginLeft: 4, fontWeight: 600 }}>Expiring soon</span>
                      )}
                    </div>
                    <div className="ops-dispatch-card-detail">
                      {d.employeeNo || "—"}{d.phone ? ` · ${d.phone}` : ""}
                    </div>
                  </div>
                ))}
                {drivers.length === 0 && (
                  <div className="ops-empty" style={{ padding: 16 }}>
                    <div className="ops-empty-desc">No available drivers</div>
                  </div>
                )}
              </div>
            </div>

            <div>
              <h4 className="ops-section-title" style={{ display: "flex", alignItems: "center", gap: 6 }}>
                <Truck size={14} /> Select Vehicle
              </h4>
              <FitNote note={fit.note} />
              <div style={{ display: "flex", flexDirection: "column", gap: 8, maxHeight: 260, overflowY: "auto" }}>
                {fit.rows.map(({ vehicle: v, reason }) => (
                  <div key={v.id} aria-disabled={reason ? true : undefined} style={reason ? BLOCKED_STYLE : undefined}>
                    <VehicleCard
                      variant="compact"
                      vehicle={toVehicleCard(v)}
                      loadKg={trip?.cargoWeight ?? null}
                      selected={selectedVehicle?.id === v.id}
                      onClick={reason ? undefined : () => setSelectedVehicle(v)}
                      footer={
                        <div>
                          <div className="ops-dispatch-card-detail" style={{ fontSize: 11 }}>
                            Reg: {fmtDate(v.registrationExpiry)}
                          </div>
                          {reason && <CantTake reason={reason} />}
                        </div>
                      }
                    />
                  </div>
                ))}
                {vehicles.length === 0 && (
                  <div className="ops-empty" style={{ padding: 16 }}>
                    <div className="ops-empty-desc">No available vehicles</div>
                  </div>
                )}
              </div>
            </div>
          </div>

          <div style={{ marginTop: 20 }}>
            <h4 className="ops-section-title" style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <CheckCircle2 size={14} /> Assignment Validation
            </h4>
            <div style={twoUp(6)}>
              {validation.checks.map((check, i) => {
                const s = V_STYLE[check.state] || V_STYLE.pending;
                const Icon = s.Icon;
                return (
                  <div
                    key={i}
                    className={`ops-validation-item ${s.cls}`}
                    style={s.cls ? undefined : { border: "1px solid var(--trackify-border)", background: "var(--trackify-surface)", opacity: 0.75 }}
                  >
                    <Icon size={15} style={{ color: s.color, flexShrink: 0 }} />
                    <div>
                      <div style={{ fontWeight: 600, fontSize: 12 }}>{check.label}</div>
                      <div style={{ fontSize: 11, opacity: 0.8 }}>{check.message}</div>
                    </div>
                  </div>
                );
              })}
            </div>
            <div style={{
              marginTop: 12,
              padding: "10px 14px",
              borderRadius: 8,
              background: validation.ready ? "#DCFCE7" : "#FEF2F2",
              color: validation.ready ? "#15803D" : "#B91C1C",
              fontSize: 13,
              fontWeight: 600,
              textAlign: "center",
            }}>
              {validation.ready
                ? "Ready for assignment"
                : !selectedDriver || !selectedVehicle
                  ? "Select a driver and a vehicle to continue"
                  : "Assignment blocked — fix the issues above"}
            </div>
          </div>
        </div>

        <div className="ops-modal-footer">
          <button className="ops-btn ops-btn-secondary" onClick={onClose}>Cancel</button>
          <button
            className="ops-btn ops-btn-primary"
            disabled={!validation.ready}
            onClick={() => {
              if (validation.ready) {
                onAssign(trip, selectedDriver, selectedVehicle, recommendation?.recommendationId);
                onClose();
              }
            }}
          >
            {validation.ready ? "Confirm Assignment" : "Assign"}
          </button>
        </div>
      </div>
    </div>
  );
}

function DispatchTripCard({ trip, onClick, selected }) {
  const scheduledEta = estimateLiveEta({ trip, tracking: null });
  return (
    <div
      className={`ops-dispatch-card is-pickable${selected ? " is-picked" : ""}`}
      role="button"
      tabIndex={0}
      aria-pressed={!!selected}
      onClick={onClick}
      onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onClick?.(); } }}
    >
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start" }}>
        <div>
          <div className="ops-dispatch-card-title">{trip.ticketNo}</div>
          <div className="ops-dispatch-card-detail" style={{ fontWeight: 500 }}>{trip.customer}</div>
        </div>
        <TripStatusBadge status={trip.status} />
      </div>
      <div style={{ marginTop: 8, display: "flex", flexDirection: "column", gap: 4 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, color: "var(--trackify-text-secondary)" }}>
          <MapPin size={12} style={{ flexShrink: 0 }} />
          <span>{trip.origin} → {trip.destination}</span>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, color: "var(--trackify-text-secondary)" }}>
          <Calendar size={12} style={{ flexShrink: 0 }} />
          <span>{fmtDateTime(trip.scheduledDeparture)}</span>
        </div>
        {scheduledEta.etaAt != null && (
          <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, color: "var(--trackify-text-secondary)" }}>
            <Clock size={12} style={{ flexShrink: 0 }} />
            <span>Scheduled ETA: {formatEtaClock(scheduledEta.etaAt)}</span>
          </div>
        )}
        <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, color: "var(--trackify-text-secondary)" }}>
          <Truck size={12} style={{ flexShrink: 0 }} />
          <span>
            {trip.cargoDescription || "Cargo per trip ticket"}
            {trip.cargoWeight != null ? ` · ${trip.cargoWeight.toLocaleString()} kg` : ""}
            {trip.priority && trip.priority !== "normal" ? ` · ${trip.priority} priority` : ""}
          </span>
        </div>
      </div>
    </div>
  );
}

function ResourceCard({ item, type, selected, onSelect, recommendation, blockedReason = null }) {
  const clickable = typeof onSelect === "function" && !blockedReason;
  const rowProps = clickable
    ? {
        role: "button",
        tabIndex: 0,
        "aria-pressed": !!selected,
        onClick: onSelect,
        onKeyDown: (e) => {
          if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onSelect(); }
        },
      }
    : {};
  const cls = `ops-res-row${clickable ? " is-pickable" : ""}${selected ? " is-picked" : ""}`;
  // A vehicle that can't take the chosen trip only says why; a "Best Match"
  // badge or the recommender's own capacity note beside it would just confuse.
  if (blockedReason) recommendation = null;
  const crossBranch = recommendation?.reasons?.find((reason) => /cross-branch/i.test(reason));
  const rankLabel = recommendation?.rank === 1 ? "Best Match" : recommendation?.rank ? `Recommended #${recommendation.rank}` : null;
  const matchReason = recommendation?.reasons?.find((reason) => !/cross-branch/i.test(reason));
  const matchBadge = rankLabel ? (
    <span className="smart-match-badge" title={(recommendation.reasons || []).join(" · ")}>
      {rankLabel}
    </span>
  ) : null;

  if (type === "driver") {
    // a licence inside its warning window is worth flagging before you assign the trip
    const expiringSoon = licenceExpiry(item.licenseExpiry).state === "expiring";

    return (
      <div className={cls} {...rowProps}>
        <span className="ops-res-avatar" aria-hidden="true">
          <User size={18} />
        </span>
        <div style={{ minWidth: 0, flex: 1 }}>
          <div className="ops-res-line">
            <span className="ops-res-name">{item.name}</span>
            <span className="ops-res-code">{item.employeeNo || item.phone || "—"}</span>
          </div>
          <div className="ops-res-meta">
            {item.licenseNo} · expires {fmtDate(item.licenseExpiry)}
          </div>
          {matchReason && <div className="smart-match-reason">{matchReason}</div>}
          {crossBranch && <div className="smart-cross-branch">{crossBranch}</div>}
        </div>
        <span className="smart-resource-aside">
          {matchBadge}
          {expiringSoon && <span className="ops-res-flag">Expiring</span>}
        </span>
      </div>
    );
  }

  return (
    <div
      className={cls}
      {...rowProps}
      aria-disabled={blockedReason ? true : undefined}
      style={blockedReason ? BLOCKED_STYLE : undefined}
    >
      <div style={{ minWidth: 0, flex: 1 }}>
        <div className="ops-res-line">
          <span className="ops-res-name">{item.plateNo}</span>
          <span className="ops-res-code">{item.type}</span>
        </div>
        <div className="ops-res-meta">
          {item.capacity != null ? `${Number(item.capacity).toLocaleString()} kg` : "—"}
          {item.odometer != null ? ` · ${Math.round(Number(item.odometer)).toLocaleString()} km` : ""}
          {item.registrationExpiry ? ` · reg ${fmtDate(item.registrationExpiry)}` : ""}
        </div>
        {matchReason && <div className="smart-match-reason">{matchReason}</div>}
        {crossBranch && <div className="smart-cross-branch">{crossBranch}</div>}
        {blockedReason && <CantTake reason={blockedReason} />}
      </div>
      <span className="smart-resource-aside">
        {matchBadge}
        <VehiclePhoto type={item.type} height={44} style={{ flexShrink: 0, opacity: 0.95 }} />
      </span>
    </div>
  );
}

/** dispatch-board vehicle shape -> the shape VehicleCard renders */
export function toVehicleCard(v = {}) {
  return {
    id: v.vehicle_id ?? v.id,
    plateNo: v.plateNo ?? "—",
    type: v.type ?? "—",
    brand: v.brand || "",
    model: v.model || "",
    capacityKg: v.capacity != null ? Number(v.capacity) : null,
    odometerReading: v.odometer != null ? Number(v.odometer) : 0,
    kmToService: v.kmToService ?? null,
    serviceStatus: v.serviceStatus ?? null,
    homeBranch: v.homeBranch || "",
    currentTrip: v.currentTrip || null,
    status: "Available",
  };
}

export default function DispatchPage() {
  const { addToast } = useToast();
  const [search, setSearch] = useState("");
  const [priority, setPriority] = useState("all");
  const [sortBy, setSortBy] = useState("departure");
  const [assigningTrip, setAssigningTrip] = useState(null);
  // Picking straight off the board: choose a trip, a driver and a vehicle and
  // the pairing is made here, rather than reopening the same three lists in a
  // dialog. The dialog stays for the full pre-flight checks.
  const [pick, setPick] = useState({ trip: null, driver: null, vehicle: null });
  const [recommendation, setRecommendation] = useState(null);
  const toggle = (key, value, idOf) =>
    setPick((p) => ({ ...p, [key]: idOf(p[key]) === idOf(value) ? null : value }));
  const tripId = (t) => (t ? t.trip_ticket_id ?? t.id : null);
  const driverId = (d) => (d ? d.driver_id ?? d.id : null);
  const vehicleId = (v) => (v ? v.vehicle_id ?? v.id : null);
  const [saving, setSaving] = useState(false);
  const [boardData, setBoardData] = useState({ unassignedTrips: [], availableDrivers: [], availableVehicles: [] });

  const { unassignedTrips, availableDrivers, availableVehicles } = boardData;

  const driverRecommendations = useMemo(() => new Map(
    (recommendation?.drivers || []).map((item) => [String(driverId(item)), item])
  ), [recommendation]);
  const vehicleRecommendations = useMemo(() => new Map(
    (recommendation?.vehicles || []).map((item) => [String(vehicleId(item)), item])
  ), [recommendation]);
  const displayedDrivers = useMemo(() => {
    const existing = new Set(availableDrivers.map((item) => String(driverId(item))));
    return [
      ...availableDrivers,
      ...(recommendation?.drivers || []).filter((item) => item.eligible && !existing.has(String(driverId(item)))),
    ];
  }, [availableDrivers, recommendation]);
  const displayedVehicles = useMemo(() => {
    const existing = new Set(availableVehicles.map((item) => String(vehicleId(item))));
    return [
      ...availableVehicles,
      ...(recommendation?.vehicles || []).filter((item) => item.eligible && !existing.has(String(vehicleId(item)))),
    ];
  }, [availableVehicles, recommendation]);

  // Once a trip is picked, the vehicles column follows its cargo: the ones
  // that fit first (smallest that fits first), the rest greyed out with why.
  const vehicleFit = useMemo(() => (pick.trip
    ? rankVehicles({
        vehicles: displayedVehicles,
        weight: pick.trip.cargoWeight,
        requiredType: pick.trip.requiredVehicleType,
      })
    : null), [displayedVehicles, pick.trip]);
  const boardVehicles = vehicleFit
    ? vehicleFit.rows
    : displayedVehicles.map((vehicle) => ({ vehicle, reason: null }));

  const load = useCallback(async () => {
    setBoardData(await getDispatchBoard());
  }, []);
  // A poll every 60s as a fallback; the WebSocket below is the primary path —
  // any assign/release/start/deliver/close/cancel refreshes the board instantly.
  const { refreshing, lastUpdated, refresh, error, loaded } = useAutoRefresh(load, 60000);
  const loadBoard = refresh;
  const [liveStatus, setLiveStatus] = useState("idle");
  useRealtime((msg) => { if (msg.type === "trip:status") load(); }, setLiveStatus, load);
  const [, tick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => tick((n) => n + 1), 15000);
    return () => clearInterval(id);
  }, []);

  async function handleAssign(trip, driver, vehicle, recommendationId = null) {
    const tripId = trip.trip_ticket_id ?? trip.id;
    const driverId = driver.driver_id ?? driver.id;
    const vehicleId = vehicle.vehicle_id ?? vehicle.id;
    setSaving(true);
    try {
      let res;
      try {
        res = await assignTrip(tripId, driverId, vehicleId, { recommendationId });
      } catch (err) {
        if (err?.data?.code === "CROSS_BRANCH" && window.confirm(`${err.data.message}`)) {
          res = await assignTrip(tripId, driverId, vehicleId, { allowCrossBranch: true, recommendationId });
        } else {
          throw err;
        }
      }
      addToast(res?.message || "Trip assigned", "success");
      setAssigningTrip(null);
      setPick({ trip: null, driver: null, vehicle: null });
      loadBoard();
    } catch (err) {
      addToast(err.message || "Assignment failed", "error");
    } finally {
      setSaving(false);
    }
  }

  const filteredTrips = useMemo(() => {
    const q = search.toLowerCase();
    let list = unassignedTrips.filter((t) => {
      if (priority !== "all" && (t.priority || "normal") !== priority) return false;
      if (!q) return true;
      return (
        (t.ticketNo || "").toLowerCase().includes(q) ||
        (t.customer || "").toLowerCase().includes(q) ||
        (t.origin || "").toLowerCase().includes(q) ||
        (t.destination || "").toLowerCase().includes(q)
      );
    });
    const rank = { urgent: 0, high: 1, normal: 2 };
    list = [...list].sort((a, b) =>
      sortBy === "priority"
        ? (rank[a.priority] ?? 2) - (rank[b.priority] ?? 2)
        : new Date(a.scheduledDeparture || 0) - new Date(b.scheduledDeparture || 0)
    );
    return list;
  }, [unassignedTrips, search, priority, sortBy]);

  const chooseTrip = useCallback((trip) => {
    setPick((current) => {
      const removing = tripId(current.trip) === tripId(trip);
      if (removing) return { trip: null, driver: null, vehicle: null };
      return { trip, driver: null, vehicle: null };
    });
    setRecommendation(null);
  }, []);

  const upcomingDepartures = useMemo(() => {
    return [...unassignedTrips].sort(
      (a, b) => new Date(a.scheduledDeparture || 0) - new Date(b.scheduledDeparture || 0)
    );
  }, [unassignedTrips]);

  const PRIORITY_FILTERS = [
    { value: "all", label: "All" }, { value: "urgent", label: "Urgent" },
    { value: "high", label: "High" }, { value: "normal", label: "Normal" },
  ];

  /*
   * Nothing has ever arrived and the last attempt failed. Rendering the
   * page below would show this screen's empty defaults, which read as
   * real figures, so it says plainly that nothing was loaded.
   */
  if (!loaded && error) {
    return (
      <AppShell>
        <LoadFailure error={error} onRetry={refresh} retrying={refreshing} what="the dispatch board" />
      </AppShell>
    );
  }

  return (
    <AppShell>
      <div className="ops-container ops-dispatch-page">
        {error && (
          <StaleData error={error} onRetry={refresh} retrying={refreshing} lastUpdated={lastUpdated} />
        )}

        <div className="ops-header" style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 12 }}>
          <div className="ops-header-left">
            <h1 className="ops-title">Dispatch</h1>
            <p className="ops-subtitle">Assign drivers and vehicles to approved trips</p>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 10, flexShrink: 0 }}>
            <span style={{ fontSize: 11, color: "var(--trackify-text-muted)" }}>
              {refreshing ? "Refreshing…" : lastUpdated ? `Updated ${relativeTime(lastUpdated)}` : ""}
              <span style={{ marginLeft: 6, color: liveStatus === "open" ? "#22C55E" : "#94A3B8" }}>
                ● {liveStatus === "open" ? "live" : "polling"}
              </span>
            </span>
            <button className="ops-btn ops-btn-secondary" onClick={refresh} disabled={refreshing} style={{ padding: "6px 12px", fontSize: 12 }}>
              <RotateCcw size={13} style={refreshing ? { animation: "spin 0.8s linear infinite" } : undefined} /> Refresh
            </button>
          </div>
        </div>

        <DispatchHero trips={unassignedTrips} drivers={availableDrivers} vehicles={availableVehicles} />

        {(pick.trip || pick.driver || pick.vehicle) && (
          <div className="tk-pairbar">
            <div className="tk-pairbar-slots">
              <span className="tk-slot" data-filled={pick.trip ? "yes" : "no"}>
                <span className="tk-slot-k">Trip</span>
                <span className="tk-slot-v">{pick.trip ? pick.trip.ticketNo : "Pick one"}</span>
              </span>
              <span className="tk-slot" data-filled={pick.driver ? "yes" : "no"}>
                <span className="tk-slot-k">Driver</span>
                <span className="tk-slot-v">
                  {pick.driver ? `${pick.driver.name}${pick.driver.employeeNo ? ` · ${pick.driver.employeeNo}` : ""}` : "Pick one"}
                </span>
              </span>
              <span className="tk-slot" data-filled={pick.vehicle ? "yes" : "no"}>
                <span className="tk-slot-k">Vehicle</span>
                <span className="tk-slot-v">{pick.vehicle ? `${pick.vehicle.plateNo}${pick.vehicle.type ? ` · ${pick.vehicle.type}` : ""}` : "Pick one"}</span>
              </span>
            </div>
            <div style={{ display: "flex", gap: 8, flexShrink: 0 }}>
              <button
                className="ops-btn ops-btn-secondary"
                onClick={() => setPick({ trip: null, driver: null, vehicle: null })}
              >
                Clear
              </button>
              <button
                className="ops-btn ops-btn-primary"
                disabled={!pick.trip || !pick.driver || !pick.vehicle || saving}
                onClick={() => handleAssign(pick.trip, pick.driver, pick.vehicle, recommendation?.recommendationId)}
              >
                {saving ? "Assigning…" : "Assign"}
              </button>
            </div>
          </div>
        )}

        {pick.trip && (
          <SmartRecommendations
            trip={pick.trip}
            onSnapshot={setRecommendation}
          />
        )}

        <div style={{ display: "flex", gap: 10, marginBottom: 12, flexWrap: "wrap", alignItems: "center" }}>
          <div className="ops-search" style={{ maxWidth: 300 }}>
            <Search size={14} style={{ color: "var(--trackify-text-muted)", flexShrink: 0 }} />
            <input
              type="text"
              placeholder="Search unassigned trips..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <div style={{ display: "flex", gap: 4 }}>
            {PRIORITY_FILTERS.map((p) => (
              <button key={p.value} className={`ops-filter-chip ${priority === p.value ? "active" : ""}`} onClick={() => setPriority(p.value)}>
                {p.label}
              </button>
            ))}
          </div>
          <button
            className={`ops-filter-chip ${sortBy === "priority" ? "active" : ""}`}
            onClick={() => setSortBy((s) => (s === "priority" ? "departure" : "priority"))}
            title="Toggle sort order"
          >
            Sort: {sortBy === "priority" ? "Priority" : "Departure"}
          </button>
        </div>

        <div className="ops-dispatch-grid">
          <div className="ops-dispatch-column">
            <div className="ops-dispatch-column-title" style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <FileText size={14} style={{ color: "var(--text-3)" }} />
              <span>Unassigned Trips</span>
              <span style={{ marginLeft: "auto", fontSize: 11, color: "var(--text-3)", background: "var(--surface-sunk)", padding: "2px 8px", borderRadius: "var(--r-xs)" }}>
                {filteredTrips.length}
              </span>
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: 8, overflowY: "auto", flex: 1 }}>
              {filteredTrips.length === 0 ? (
                <div className="ops-empty" style={{ padding: 24 }}>
                  <CheckCircle2 size={28} style={{ color: "var(--text-3)", marginBottom: 8, opacity: 0.5 }} />
                  <div className="ops-empty-title">All dispatched</div>
                  <div className="ops-empty-desc">All approved trips have been assigned</div>
                </div>
              ) : (
                filteredTrips.map((trip) => (
                  <DispatchTripCard
                  key={trip.id}
                  trip={trip}
                  selected={tripId(pick.trip) === tripId(trip)}
                  onClick={() => chooseTrip(trip)}
                />
                ))
              )}
            </div>
          </div>

          <div className="ops-dispatch-column">
            <div className="ops-dispatch-column-title" style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <User size={14} style={{ color: "var(--text-3)" }} />
              <span>Available Drivers</span>
              <span style={{ marginLeft: "auto", fontSize: 11, color: "var(--text-3)", background: "var(--surface-sunk)", padding: "2px 8px", borderRadius: "var(--r-xs)" }}>
                {displayedDrivers.length}
              </span>
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: 8, overflowY: "auto", flex: 1 }}>
              {displayedDrivers.length === 0 ? (
                <div className="ops-empty" style={{ padding: 24 }}>
                  <User size={28} style={{ color: "var(--trackify-text-muted)", marginBottom: 8, opacity: 0.4 }} />
                  <div className="ops-empty-title">No available drivers</div>
                  <div className="ops-empty-desc">All drivers are currently on trips</div>
                </div>
              ) : (
                displayedDrivers.map((driver) => (
                  <ResourceCard
                    key={driver.id}
                    item={driver}
                    type="driver"
                    selected={driverId(pick.driver) === driverId(driver)}
                    onSelect={() => toggle("driver", driver, driverId)}
                    recommendation={driverRecommendations.get(String(driverId(driver)))}
                  />
                ))
              )}
            </div>
          </div>

          <div className="ops-dispatch-column">
            <div className="ops-dispatch-column-title" style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <Truck size={14} style={{ color: "var(--text-3)" }} />
              <span>Available Vehicles</span>
              <span style={{ marginLeft: "auto", fontSize: 11, color: "var(--text-3)", background: "var(--surface-sunk)", padding: "2px 8px", borderRadius: "var(--r-xs)" }}>
                {displayedVehicles.length}
              </span>
            </div>
            <FitNote note={vehicleFit?.note} />
            <div style={{ display: "flex", flexDirection: "column", gap: 8, overflowY: "auto", flex: 1 }}>
              {displayedVehicles.length === 0 ? (
                <div className="ops-empty" style={{ padding: 24 }}>
                  <Truck size={28} style={{ color: "var(--trackify-text-muted)", marginBottom: 8, opacity: 0.4 }} />
                  <div className="ops-empty-title">No available vehicles</div>
                  <div className="ops-empty-desc">All vehicles are assigned or in maintenance</div>
                </div>
              ) : (
                boardVehicles.map(({ vehicle, reason }) => (
                  <ResourceCard
                    key={vehicle.id}
                    item={vehicle}
                    type="vehicle"
                    selected={vehicleId(pick.vehicle) === vehicleId(vehicle)}
                    onSelect={() => toggle("vehicle", vehicle, vehicleId)}
                    recommendation={vehicleRecommendations.get(String(vehicleId(vehicle)))}
                    blockedReason={reason}
                  />
                ))
              )}
            </div>
          </div>
        </div>

        {upcomingDepartures.length > 0 && (
          <div className="ops-card" style={{ marginTop: 16 }}>
            <div className="ops-card-header">
              <h3 className="ops-card-title" style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <Clock size={15} style={{ color: "#2455D6" }} />
                Upcoming Departures
              </h3>
              <span style={{ fontSize: 12, color: "var(--trackify-text-muted)" }}>
                Sorted by departure time
              </span>
            </div>
            <div className="ops-table-wrapper">
              <table className="ops-table">
                <thead>
                  <tr>
                    <th>Trip Ticket</th>
                    <th>Customer</th>
                    <th>Route</th>
                    <th>Departure</th>
                    <th>Cargo</th>
                    <th>Weight</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {upcomingDepartures.map((trip) => (
                    <tr key={trip.id}>
                      <td className="ops-ticket-no">{trip.ticketNo}</td>
                      <td>{trip.customer}</td>
                      <td>{trip.origin} → {trip.destination}</td>
                      <td>{fmtDateTime(trip.scheduledDeparture)}</td>
                      <td>{trip.cargoDescription || "—"}</td>
                      <td>{trip.cargoWeight != null ? `${trip.cargoWeight.toLocaleString()} kg` : "—"}</td>
                      <td>
                        <button
                          className="ops-btn ops-btn-primary"
                          style={{ padding: "4px 10px", fontSize: 11 }}
                          onClick={() => setAssigningTrip(trip)}
                        >
                          <ArrowRight size={12} /> Assign
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>

      {assigningTrip && (
        <AssignmentPanel
          trip={assigningTrip}
          drivers={availableDrivers}
          vehicles={availableVehicles}
          onClose={() => setAssigningTrip(null)}
          onAssign={handleAssign}
          saving={saving}
        />
      )}
    </AppShell>
  );
}
