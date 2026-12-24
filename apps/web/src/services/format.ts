import type { CartView } from '@twiggy/contracts';

export const CITIES = ['Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Chennai', 'Pune'] as const;

export const DIETS: Record<string, string> = {
  veg: 'Vegetarian',
  nonveg: 'Non-vegetarian',
  jain: 'Jain',
  eggetarian: 'Eggetarian',
};

export const ALLERGEN_OPTIONS: { id: string; label: string }[] = [
  { id: 'peanut', label: 'Peanut' },
  { id: 'tree_nut', label: 'Tree nuts' },
  { id: 'dairy', label: 'Dairy' },
  { id: 'egg', label: 'Egg' },
  { id: 'gluten', label: 'Gluten' },
  { id: 'soy', label: 'Soy' },
  { id: 'shellfish', label: 'Shellfish' },
  { id: 'fish', label: 'Fish' },
  { id: 'sesame', label: 'Sesame' },
];

export function allergenLabel(a: string): string {
  if (a.startsWith('other:')) return a.slice(6);
  return ALLERGEN_OPTIONS.find((o) => o.id === a)?.label ?? a.replace(/_/g, ' ');
}

export function rupees(n: number | null | undefined): string {
  if (n === null || n === undefined) return '—';
  return '₹' + n.toLocaleString('en-IN', { maximumFractionDigits: 2 });
}

const IST = 'Asia/Kolkata';

export function istParts(d: Date) {
  const weekday = d.toLocaleDateString('en-IN', { weekday: 'long', timeZone: IST }).toUpperCase();
  const day = d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: IST }).toUpperCase();
  const time = d.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: IST }).toUpperCase();
  const hour = Number(d.toLocaleString('en-GB', { hour: '2-digit', hour12: false, timeZone: IST }));
  return { weekday, day, time, hour };
}

/** Same IST meal windows as the server context service. */
export function mealFor(hour: number): string {
  return hour < 6 || hour >= 22 ? 'Late night' : hour < 11 ? 'Breakfast' : hour < 15 ? 'Lunch' : hour < 18 ? 'Snack time' : 'Dinner';
}

export function etaRange(min: number | null, max: number | null): string | null {
  if (min === null || max === null) return null;
  return min === max ? `${min} min` : `${min}–${max} min`;
}

export const STATUS_LABEL: Record<string, string> = {
  PLACED: 'Placed',
  ACCEPTED: 'Accepted',
  PREPARING: 'Preparing',
  OUT_FOR_DELIVERY: 'Out for delivery',
  DELIVERED: 'Delivered',
  CANCELLED: 'Cancelled',
};

export const TOOL_LABEL: Record<string, string> = {
  search_restaurants: 'Searching restaurants',
  get_menu: 'Reading the menu',
  add_to_cart: 'Updating your bag',
  view_cart: 'Checking your bag',
  preview_order: 'Preparing your order review',
  place_order: 'Placing your order',
  track_order: 'Checking order status',
  cancel_order: 'Cancelling the order',
};

/** Friendly display for control phrases the UI sends on the user's behalf. */
export function displayTurn(text: string): string {
  const t = text.trim().toLowerCase();
  if (t === 'preview') return 'Review my order';
  if (t === 'yes') return 'Yes, place it';
  if (t === 'not yet') return 'Not yet';
  if (t === 'allow over budget') return 'Allow over budget';
  return text;
}

export function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join('');
}

export const baseDishName = (name: string) => name.replace(/\s+\((Regular|Large|Special|Combo)\)$/i, '').trim();

/** Show only server-confirmed order constraints, separately from saved preferences. */
export function bagLimits(limits?: CartView['constraints']) {
  return limits
    ? [
        limits.diet && DIETS[limits.diet],
        ...limits.exclude_allergens.map((a) => 'No ' + allergenLabel(a).toLowerCase()),
        limits.max_total !== null && (limits.max_total_exclusive ? 'Under ' : 'Up to ') + rupees(limits.max_total),
        limits.max_eta_minutes !== null && 'Within ' + limits.max_eta_minutes + ' min',
      ].filter((label): label is string => !!label)
    : [];
}

/** Cleans currency, separators and markdown so browser text-to-speech reads replies naturally. */
export function formatForSpeech(text: string): string {
  return text
    .replace(/[*_`~]/g, '')
    .replace(/₹\s*(\d[\d,]*(?:\.\d+)?)/g, '$1 rupees')
    .replaceAll('₹', ' rupees ')
    .replace(/(\d+(?:\.\d+)?)\s*\/\s*5\b/g, '$1 out of 5')
    .replace(/\b(\d+)\s*min\b/gi, '$1 minutes')
    .replace(/\s*[·|]\s*/g, ', ')
    .replace(/\s+/g, ' ')
    .trim();
}
