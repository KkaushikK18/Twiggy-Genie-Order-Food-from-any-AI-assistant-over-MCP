import { useSyncExternalStore } from 'react';

/**
 * Resolves catalogue ids to the supplied illustrative photography.
 * Mapping files are fetched once and cached for the session. When a mapping
 * is missing the caller gets null and renders a neutral fallback, never an
 * unrelated image.
 */
type Maps = { dishes: Record<string, string>; restaurants: Record<string, string>; categories: Record<string, string> };

let maps: Maps | null = null;
let loading: Promise<void> | null = null;
const listeners = new Set<() => void>();

async function fetchJson(path: string): Promise<Record<string, string>> {
  try {
    const r = await fetch(path);
    return r.ok ? await r.json() : {};
  } catch {
    return {};
  }
}

export function loadImageMaps(): Promise<void> {
  loading ??= Promise.all([fetchJson('/dish-images.json'), fetchJson('/restaurant-images.json'), fetchJson('/category-images.json')]).then(
    ([dishes, restaurants, categories]) => {
      maps = { dishes, restaurants, categories };
      listeners.forEach((l) => l());
    },
  );
  return loading;
}

function subscribe(l: () => void) {
  listeners.add(l);
  void loadImageMaps();
  return () => listeners.delete(l);
}

/** Re-renders once the mappings arrive. */
export function useImageMaps(): boolean {
  return useSyncExternalStore(subscribe, () => maps !== null, () => false);
}

export function getDishImage(dishId: string | null | undefined): string | null {
  return (dishId && maps?.dishes[dishId]) || null;
}

/** size "card" is the 640×320 variant, "banner" the 1200×600 original. */
export function getRestaurantImage(restaurantId: string, size: 'card' | 'banner' = 'card'): string | null {
  const url = maps?.restaurants[restaurantId];
  if (!url) return null;
  return size === 'card' ? url.replace(/\.webp$/, '-card.webp') : url;
}

export function getCategoryImage(cuisine: string): string | null {
  return maps?.categories[cuisine] ?? null;
}

export function categoryNames(): string[] {
  return maps ? Object.keys(maps.categories) : [];
}

/**
 * Asset metadata: which generated covers show meat, fish or egg. Used only to
 * avoid showing a conflicting cover to a vegetarian, Jain or eggetarian user;
 * the catalogue stays authoritative for actual dish eligibility.
 */
const COVER_CONTENT: Record<string, 'nonveg' | 'egg'> = {
  'biryani-2': 'nonveg',
  'healthy-2': 'nonveg',
  'seafood-1': 'nonveg',
  'seafood-2': 'nonveg',
  'desserts-2': 'egg',
};

export function coverConflicts(restaurantId: string, diet: string | undefined): boolean {
  const url = maps?.restaurants[restaurantId];
  const key = url?.split('/').pop()?.replace(/\.webp$/, '');
  const content = key ? COVER_CONTENT[key] : undefined;
  if (!content || !diet || diet === 'nonveg') return false;
  if (content === 'egg') return diet !== 'eggetarian';
  return true;
}

export const MASCOT = {
  small: '/images/mascot/genie-128.webp',
  medium: '/images/mascot/genie-256.webp',
  large: '/images/mascot/genie-512.webp',
};
