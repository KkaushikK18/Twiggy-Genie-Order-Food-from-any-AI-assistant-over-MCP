/**
 * Cities served by the official dataset, with documented city-centre coordinates.
 * Centres are used for evaluator accounts created by POST /api/eval/token and for
 * users who do not provide coordinates (marked approximate).
 */
export const CITY_CENTRES = {
  Bengaluru: { lat: 12.9716, lng: 77.5946, landmark: 'MG Road' },
  Mumbai: { lat: 19.076, lng: 72.8777, landmark: 'Kurla' },
  Delhi: { lat: 28.6139, lng: 77.209, landmark: 'Connaught Place' },
  Hyderabad: { lat: 17.385, lng: 78.4867, landmark: 'Abids' },
  Chennai: { lat: 13.0827, lng: 80.2707, landmark: 'Egmore' },
  Pune: { lat: 18.5204, lng: 73.8567, landmark: 'Shivajinagar' },
} as const;

export type CityName = keyof typeof CITY_CENTRES;
export const CITY_NAMES = Object.keys(CITY_CENTRES) as CityName[];

const ALIASES: Record<string, CityName> = {
  bengaluru: 'Bengaluru',
  bangalore: 'Bengaluru',
  blr: 'Bengaluru',
  mumbai: 'Mumbai',
  bombay: 'Mumbai',
  delhi: 'Delhi',
  'new delhi': 'Delhi',
  ncr: 'Delhi',
  hyderabad: 'Hyderabad',
  secunderabad: 'Hyderabad',
  chennai: 'Chennai',
  madras: 'Chennai',
  pune: 'Pune',
  poona: 'Pune',
};

/** Returns the canonical city name, or null for cities the catalogue does not serve. */
export function normaliseCity(input: string): CityName | null {
  const key = input.trim().toLowerCase().replace(/\s+/g, ' ');
  return ALIASES[key] ?? null;
}
