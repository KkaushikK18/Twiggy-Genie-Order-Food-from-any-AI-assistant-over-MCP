import { CITY_CENTRES, normaliseCity, type CityName } from '@twiggy/contracts';
type Weather = { temperature: number; rain: boolean };
const cache = new Map<CityName, { until: number; value: Promise<Weather | null> }>();
async function current(city: CityName): Promise<Weather | null> {
  const { lat, lng } = CITY_CENTRES[city];
  try {
    const res = await fetch(
      'https://api.open-meteo.com/v1/forecast?latitude=' +
        lat +
        '&longitude=' +
        lng +
        '&current=temperature_2m,precipitation',
      { signal: AbortSignal.timeout(2500), redirect: 'error' },
    );
    if (!res.ok) return null;
    const c = (await res.json()).current;
    if (!Number.isFinite(c?.temperature_2m) || !Number.isFinite(c?.precipitation)) return null;
    return { temperature: Math.round(c.temperature_2m), rain: c.precipitation > 0 };
  } catch {
    return null;
  }
}
export async function mealContext(raw: string, now: Date) {
  const city = normaliseCity(raw);
  let weather: Weather | null = null;
  if (city) {
    const old = cache.get(city);
    if (!old || old.until <= Date.now()) {
      const entry = { until: Date.now() + 600000, value: current(city) };
      cache.set(city, entry);
      void entry.value.then((v) => {
        if (!v) entry.until = Date.now() + 30000;
      });
    }
    weather = await cache.get(city)!.value;
  }
  return describe(now, weather);
}
export function describe(now: Date, weather: Weather | null) {
  const h = new Date(now.getTime() + 330 * 60000).getUTCHours();
  const meal =
    h < 6 || h >= 22 ? 'Late night' : h < 11 ? 'Breakfast' : h < 15 ? 'Lunch' : h < 18 ? 'Snack time' : 'Dinner';
  const match = weather?.rain
    ? 'hot snacks'
    : weather && weather.temperature >= 32
      ? 'cool treats'
      : weather && weather.temperature < 18
        ? 'warm meals'
        : meal;
  return {
    meal,
    match,
    weather,
    label: meal + (weather ? ' · ' + weather.temperature + '°C' + (weather.rain ? ' · Rain' : '') : ''),
  };
}
export function preferred(name: string, key: string) {
  const categories: Record<string, RegExp> = {
    'hot snacks': /samosa|pakora|vada|tikki|pav bhaji|kachori|bajji/i,
    'cool treats': /lassi|kulfi|ice cream|falooda|cold coffee|buttermilk|juice/i,
    'warm meals': /soup|dal|khichdi|curry|rasam|sambar/i,
    Breakfast: /dosa|idli|poha|paratha|upma|vada/i,
    Lunch: /biryani|thali|rice|rajma|chole/i,
    'Snack time': /chaat|samosa|puri|pav|roll|sandwich|vada/i,
    Dinner: /dal|curry|paneer|biryani|thali|masala/i,
    'Late night': /wrap|roll|noodles|sandwich|pizza|burger/i,
  };
  return !!categories[key]?.test(name);
}
