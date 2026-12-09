/**
 * Geocoding + routing helpers.
 *
 * Keyless by default:
 *   - geocoding  → Nominatim (OpenStreetMap)          https://nominatim.openstreetmap.org
 *   - routing    → public OSRM demo server            https://router.project-osrm.org
 *
 * Optional upgrades via env (higher production limits):
 *   ORS_API_KEY        → routing switches to OpenRouteService
 *   NOMINATIM_URL      → point at a self-hosted Nominatim
 *   OSRM_URL           → point at a self-hosted OSRM
 */

const NOMINATIM = (process.env.NOMINATIM_URL || "https://nominatim.openstreetmap.org").replace(/\/$/, "");
const OSRM = (process.env.OSRM_URL || "https://router.project-osrm.org").replace(/\/$/, "");
const ORS_KEY = process.env.ORS_API_KEY || "";
const UA = "AstreaBlueTrackify/1.0 (fleet ops app)";

const num = (v) => (v == null || v === "" || Number.isNaN(Number(v)) ? null : Number(v));

/** fetch with a hard timeout so a slow demo server can't hang the request. */
async function fetchT(url, opts = {}, ms = 8000) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  try {
    return await fetch(url, { ...opts, signal: ctl.signal });
  } finally {
    clearTimeout(t);
  }
}

/*
 * Geocoding lives in geo.address.js — it talks to Nominatim, which has its
 * own rate limit and failure modes, while everything below talks to OSRM.
 * Re-exported so existing callers (the backfill scripts, the geo routes)
 * keep using one geocoder rather than two drifting copies.
 */
export { geocode, geocodeStructured, reverseGeocode, precisionOf, formatAddress } from "./geo.address.js";

/**
 * Driving route between two {lat,lng} points, optionally through ordered
 * waypoints (intermediate trip stops).
 * @param {{lat,lng}} from
 * @param {{lat,lng}} to
 * @param {{lat,lng}[]} [waypoints]  ordered stops between from and to
 * @returns { distanceKm, durationMin, geometry } | null   (geometry = GeoJSON LineString)
 */
export async function route(from, to, waypoints = []) {
  const a = { lat: num(from?.lat), lng: num(from?.lng) };
  const b = { lat: num(to?.lat), lng: num(to?.lng) };
  if (a.lat == null || a.lng == null || b.lat == null || b.lng == null) return null;

  const wps = (Array.isArray(waypoints) ? waypoints : [])
    .map((w) => ({ lat: num(w?.lat), lng: num(w?.lng) }))
    .filter((w) => w.lat != null && w.lng != null);

  // ordered [lng,lat] pairs: origin -> stops -> destination
  const points = [[a.lng, a.lat], ...wps.map((w) => [w.lng, w.lat]), [b.lng, b.lat]];

  // Try OpenRouteService first when a key is set; fall through to the OSRM
  // demo server if ORS is unreachable or returns nothing.
  if (ORS_KEY) {
    try {
      const r = await fetchT("https://api.openrouteservice.org/v2/directions/driving-car/geojson", {
        method: "POST",
        headers: { Authorization: ORS_KEY, "Content-Type": "application/json" },
        body: JSON.stringify({ coordinates: points }),
      });
      if (r.ok) {
        const j = await r.json();
        const f = j.features?.[0];
        const s = f?.properties?.summary;
        if (f && s) {
          return {
            distanceKm: Math.round((s.distance / 1000) * 100) / 100,
            durationMin: Math.round(s.duration / 60),
            geometry: f.geometry,
          };
        }
      }
    } catch (e) {
      console.warn(`[geo] ORS route failed, falling back to OSRM: ${e.message}`);
    }
  }

  try {
    // `simplified` keeps the road shape but drops it from ~15k points to ~1-2k
    // on a long route — enough to draw, small enough to cache on the row.
    const coordPath = points.map(([lng, lat]) => `${lng},${lat}`).join(";");
    const url = `${OSRM}/route/v1/driving/${coordPath}?overview=simplified&geometries=geojson`;
    const r = await fetchT(url, { headers: { "User-Agent": UA } });
    if (!r.ok) return null;
    const j = await r.json();
    const rt = j.routes?.[0];
    if (!rt || !rt.geometry) return null;
    return {
      distanceKm: Math.round((rt.distance / 1000) * 100) / 100,
      durationMin: Math.round(rt.duration / 60),
      geometry: rt.geometry,
    };
  } catch (e) {
    console.error(`[geo] route failed: ${e.message}`);
    return null;
  }
}

/**
 * Snap a raw GPS trail to the road network so the drawn trail follows streets
 * instead of cutting straight lines across bends, water and blocks.
 * @param {{lat:number,lng:number}[]} points  ordered fixes (oldest → newest)
 * @returns GeoJSON LineString | null   (null → caller should draw the raw trail)
 */
export async function matchTrail(points) {
  const pts = (points || [])
    .map((p) => ({ lat: num(p.lat), lng: num(p.lng) }))
    .filter((p) => p.lat != null && p.lng != null);
  if (pts.length < 2) return null;
  // OSRM /match caps at 100 coordinates; thin evenly if longer.
  const capped =
    pts.length <= 100 ? pts : pts.filter((_, i) => i % Math.ceil(pts.length / 100) === 0);

  const coords = capped.map((p) => `${p.lng},${p.lat}`).join(";");
  const radiuses = capped.map(() => 50).join(";"); // 50 m search radius per point

  try {
    const url = `${OSRM}/match/v1/driving/${coords}?geometries=geojson&overview=full&radiuses=${radiuses}&tidy=true`;
    const r = await fetchT(url, { headers: { "User-Agent": UA } });
    if (!r.ok) return null;
    const j = await r.json();
    if (j.code !== "Ok" || !j.matchings?.length) return null;
    // Stitch all matched legs into one LineString.
    const line = [];
    for (const m of j.matchings) {
      const c = m.geometry?.coordinates || [];
      for (const pt of c) {
        const last = line[line.length - 1];
        if (!last || last[0] !== pt[0] || last[1] !== pt[1]) line.push(pt);
      }
    }
    return line.length >= 2 ? { type: "LineString", coordinates: line } : null;
  } catch (e) {
    console.warn(`[geo] trail match failed: ${e.message}`);
    return null;
  }
}

/** Haversine distance in km between two {lat,lng} — used to sum a GPS trail. */
export function haversineKm(p1, p2) {
  const R = 6371;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(p2.lat - p1.lat);
  const dLng = toRad(p2.lng - p1.lng);
  const lat1 = toRad(p1.lat);
  const lat2 = toRad(p2.lat);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/**
 * Distance represented by a GPS trail after removing fixes that cannot safely
 * contribute to a vehicle odometer. Missing accuracy is accepted for older
 * rows; a recorded poor accuracy is not. A jump is accepted only when the
 * elapsed time makes it possible at road speed.
 */
export function analyseTrail(points, {
  maxAccuracyMeters = 100,
  maxSpeedKph = 160,
} = {}) {
  const source = Array.isArray(points) ? points : [];
  const usable = source
    .map((p) => {
      const recordedAt = p?.recorded_at ?? p?.at;
      return {
      lat: Number(p?.latitude ?? p?.lat),
      lng: Number(p?.longitude ?? p?.lng),
      accuracy: (p?.accuracy_meters ?? p?.accuracyMeters) == null
        ? null
        : Number(p.accuracy_meters ?? p.accuracyMeters),
      at: recordedAt == null ? Number.NaN : new Date(recordedAt).getTime(),
      };
    })
    .filter((p) => (
      Number.isFinite(p.lat)
      && Number.isFinite(p.lng)
      && Math.abs(p.lat) <= 90
      && Math.abs(p.lng) <= 180
      && (p.accuracy == null || (Number.isFinite(p.accuracy) && p.accuracy >= 0 && p.accuracy <= maxAccuracyMeters))
      && Number.isFinite(p.at)
    ));

  if (usable.length === 0) {
    return { distanceKm: 0, totalPoints: source.length, usedPoints: 0, ignoredPoints: source.length };
  }

  let km = 0;
  let previous = usable[0];
  let usedPoints = 1;
  for (let i = 1; i < usable.length; i += 1) {
    const current = usable[i];
    const segmentKm = haversineKm(previous, current);
    const elapsedHours = (current.at - previous.at) / 3_600_000;

    // Repeated fixes add nothing. Keep the newer timestamp so the speed of the
    // next real movement is measured from when the truck last reported here.
    if (segmentKm < 0.001) {
      if (current.at >= previous.at) previous = current;
      continue;
    }

    // Same-time, out-of-order, or physically impossible jumps are GPS noise.
    // Do not advance `previous`: the next good fix is compared with the last
    // point the trail could actually have reached.
    if (elapsedHours <= 0 || segmentKm / elapsedHours > maxSpeedKph) continue;

    km += segmentKm;
    usedPoints += 1;
    previous = current;
  }
  return {
    distanceKm: km,
    totalPoints: source.length,
    usedPoints,
    ignoredPoints: Math.max(0, source.length - usedPoints),
  };
}

export const filteredTrailKm = (points, options) => analyseTrail(points, options).distanceKm;
