import { CITY_CENTRES, normaliseCity, type CityName } from '@twiggy/contracts';
type Weather = { temperature: number; rain: boolean; forecast?: boolean };
async function forecast(city: CityName, entry: { until: number }): Promise<Weather | null> {
  const { lat, lng } = CITY_CENTRES[city];
  try {
    const res = await fetch('https://api.met.no/weatherapi/locationforecast/2.0/compact?lat=' + lat + '&lon=' + lng, {
      headers: {
        'User-Agent':
          'TwiggyGenie/1.0 https://github.com/KkaushikK18/Twiggy-Genie-Order-Food-from-any-AI-assistant-over-MCP',
      },
      signal: AbortSignal.timeout(3000),
      redirect: 'error',
    });
    if (!res.ok) return null;
    const now = Date.now();
    const row = (await res.json()).properties.timeseries.find((x: { time: string }) => {
      const age = now - Date.parse(x.time);
      return age >= 0 && age < 3600000;
    });
    const t = row?.data.instant.details.air_temperature;
    const mm = row?.data.next_1_hours?.details.precipitation_amount;
    if (!Number.isFinite(t) || !Number.isFinite(mm)) return null;
    const expires = Date.parse(res.headers.get('expires') ?? '');
    if (Number.isFinite(expires))
      entry.until = Math.min(Date.parse(row.time) + 3600000, Math.max(entry.until, expires));
    return { temperature: Math.round(t), rain: mm > 0, forecast: true };
  } catch {
    return null;
  }
}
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
      entry.value = entry.value.then((v) => v ?? forecast(city, entry));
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
    label:
      meal +
      (weather
        ? (weather.forecast ? ' · Forecast ' : ' · ') + weather.temperature + '°C' + (weather.rain ? ' · Rain' : '')
        : ''),
  };
}
export function preferred(name: string, key: string) {
  const categories: Record<string, RegExp> = {
    'hot snacks': /samosa|pakora|vada|tikki|pav bhaji|kachori|bajji/i,
    'cool treats': /lassi|kulfi|ice cream|falooda|cold coffee|buttermilk|juice/i,
    'warm meals': /soup|dal|khichdi|curry|rasam|sambar/i,
    Breakfast: /dosa|idli|poha|paratha|upma|vada/i,
    Lunch: /biryani|thali|rice|rajma|chole/i,
    'Snack time': /chaat|samosa|puri|pav|roll|sandwich|vada|tikki|pakora|bajji|kachori|momos|bhel|puff/i,
    Dinner: /dal|curry|paneer|biryani|thali|masala/i,
    'Late night': /wrap|roll|noodles|sandwich|pizza|burger/i,
  };
  return !!categories[key]?.test(name);
}
