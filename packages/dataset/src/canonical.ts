import { z } from 'zod';
import { DishDietSchema } from '@twiggy/contracts';

/**
 * Internal, source-independent catalogue schema. Every adapter maps its
 * source records into these shapes; nothing downstream sees source fields.
 */
export const CanonicalRestaurantSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  city: z.string().min(1),
  cuisine: z.string().min(1),
  description: z.string(),
  lat: z.number(),
  lng: z.number(),
  rating: z.number(),
  priceBand: z.number().int(),
  openHours: z.string(),
  opensAtMinute: z.number().int().min(0).max(1440),
  closesAtMinute: z.number().int().min(0).max(1440),
  isOpen: z.boolean(),
});
export type CanonicalRestaurant = z.infer<typeof CanonicalRestaurantSchema>;

export const CanonicalDishSchema = z.object({
  id: z.string().min(1),
  restaurantId: z.string().min(1),
  name: z.string().min(1),
  baseName: z.string().min(1),
  vegType: DishDietSchema,
  jainFriendly: z.boolean(),
  spiceLevel: z.number().int(),
  allergens: z.array(z.string()),
  allergensKnown: z.boolean(),
  pricePaise: z.number().int(),
  prepMinutes: z.number().int(),
  rating: z.number(),
  isAvailable: z.boolean(),
});
export type CanonicalDish = z.infer<typeof CanonicalDishSchema>;

export interface CanonicalDataset {
  source: string;
  restaurants: CanonicalRestaurant[];
  dishes: CanonicalDish[];
  /** Adapter-level issues found while normalising (unknown values, unparsable fields). */
  issues: DatasetIssue[];
  files: Record<string, string>;
}

export interface DatasetIssue {
  severity: 'error' | 'warning';
  code: string;
  message: string;
  recordId?: string;
}

/** "Paneer Biryani (Large)" -> "Paneer Biryani". Keeps "Veg Thali (Coastal)". */
export function baseDishName(name: string): string {
  return name.replace(/\s+\((Regular|Large|Special|Combo)\)$/i, '').trim();
}

/** Parses "HH:MM-HH:MM" into minutes from midnight. Closing <= opening means overnight. */
export function parseOpenHours(value: string): { opens: number; closes: number } | null {
  const m = /^\s*(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})\s*$/.exec(value);
  if (!m) return null;
  const [h1, m1, h2, m2] = [m[1], m[2], m[3], m[4]].map(Number);
  if (h1 > 24 || h2 > 24 || m1 > 59 || m2 > 59) return null;
  return { opens: h1 * 60 + m1, closes: h2 * 60 + m2 };
}
