export interface LatLng {
  lat: number;
  lng: number;
}

const EARTH_RADIUS_KM = 6371;

export function haversineKm(a: LatLng, b: LatLng): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

/** travel = ceil(distance_km * 60 / speed) minutes. */
export function travelMinutes(distanceKm: number, speedKmh: number): number {
  return Math.ceil((distanceKm * 60) / speedKmh);
}

export interface EtaInfo {
  distanceKm: number;
  travelMinutes: number;
}

export function travelInfo(from: LatLng, to: LatLng | null, speedKmh: number): EtaInfo | null {
  if (!to) return null;
  const distanceKm = haversineKm(from, to);
  return { distanceKm: Math.round(distanceKm * 100) / 100, travelMinutes: travelMinutes(distanceKm, speedKmh) };
}

/** Dish ETA = prep + travel. Cart ETA assumes parallel prep: max(prep) + travel. */
export function etaMinutes(prepMinutes: number[], travel: EtaInfo | null): number | null {
  if (!travel || prepMinutes.length === 0) return null;
  return Math.max(...prepMinutes) + travel.travelMinutes;
}
