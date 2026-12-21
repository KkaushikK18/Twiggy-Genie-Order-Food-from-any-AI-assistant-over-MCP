import { z } from 'zod';

/** Dietary profile of a user. */
export const DIETS = ['veg', 'jain', 'eggetarian', 'nonveg'] as const;
export type Diet = (typeof DIETS)[number];
export const DietSchema = z.enum(DIETS);

/** Dietary category of a single dish. Jain is a separate boolean flag on veg dishes. */
export const DISH_DIETS = ['veg', 'egg', 'nonveg'] as const;
export type DishDiet = (typeof DISH_DIETS)[number];
export const DishDietSchema = z.enum(DISH_DIETS);

/**
 * Allergens tracked by the official dataset (dish.allergens lists these).
 * Peanut and tree_nut are deliberately distinct, as are dairy and egg.
 */
export const TRACKED_ALLERGENS = ['peanut', 'tree_nut', 'dairy', 'egg', 'gluten', 'soy', 'shellfish'] as const;
export type TrackedAllergen = (typeof TRACKED_ALLERGENS)[number];

/**
 * Allergens a user may declare that the dataset does not list per dish.
 * They are checked conservatively by dish-name keywords and always reported
 * as "not verified by listed allergens".
 */
export const UNTRACKED_ALLERGENS = ['fish', 'sesame', 'mustard', 'celery', 'sulphite'] as const;
export type UntrackedAllergen = (typeof UNTRACKED_ALLERGENS)[number];

export const ALLERGENS = [...TRACKED_ALLERGENS, ...UNTRACKED_ALLERGENS] as const;
export type Allergen = (typeof ALLERGENS)[number];
export const AllergenSchema = z.enum(ALLERGENS);

export const ORDER_STATUSES = [
  'PLACED',
  'ACCEPTED',
  'PREPARING',
  'OUT_FOR_DELIVERY',
  'DELIVERED',
  'CANCELLED',
] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];
export const OrderStatusSchema = z.enum(ORDER_STATUSES);

/** Spice scale used across the catalogue: 0 = not spicy, 5 = very hot. */
export const SPICE_MIN = 0;
export const SPICE_MAX = 5;

/** Orders strictly above this amount (in paise) need a second explicit confirmation. */
export const HIGH_VALUE_THRESHOLD_PAISE = 200_000;

export const ERROR_CODES = [
  'UNAUTHORIZED',
  'VALIDATION_ERROR',
  'NOT_FOUND',
  'DISH_NOT_FOUND',
  'RESTAURANT_NOT_FOUND',
  'ORDER_NOT_FOUND',
  'LINE_NOT_FOUND',
  'DIET_CONFLICT',
  'ALLERGEN_CONFLICT',
  'SAFETY_UNKNOWN',
  'BUDGET_EXCEEDED',
  'CONSTRAINT_VIOLATION',
  'RESTAURANT_CLOSED',
  'DISH_UNAVAILABLE',
  'CART_RESTAURANT_CONFLICT',
  'CART_EMPTY',
  'CART_CHANGED',
  'VERSION_CONFLICT',
  'QUANTITY_LIMIT',
  'CONFIRMATION_INVALID',
  'CONFIRMATION_EXPIRED',
  'CONFIRMATION_USED',
  'CONFIRMATION_SUPERSEDED',
  'EXTRA_CONFIRMATION_REQUIRED',
  'EXTRA_CONFIRMATION_INVALID',
  'QUOTE_CHANGED',
  'NOT_CANCELLABLE',
  'CITY_NOT_SERVED',
  'NO_DELIVERY_ADDRESS',
  'RATE_LIMITED',
  'INTERNAL_ERROR',
] as const;
export type ErrorCode = (typeof ERROR_CODES)[number];
export const ErrorCodeSchema = z.enum(ERROR_CODES);

export const ErrorEnvelopeSchema = z.object({
  error: z.object({
    code: ErrorCodeSchema,
    message: z.string(),
    retryable: z.boolean(),
    next_actions: z.array(z.string()),
    details: z.record(z.string(), z.unknown()).optional(),
  }),
});
export type ErrorEnvelope = z.infer<typeof ErrorEnvelopeSchema>;
