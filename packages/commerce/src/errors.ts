import type { ErrorCode, ErrorEnvelope } from '@twiggy/contracts';

const DEFAULT_NEXT: Partial<Record<ErrorCode, string[]>> = {
  DIET_CONFLICT: ['search_restaurants', 'get_menu'],
  ALLERGEN_CONFLICT: ['search_restaurants', 'get_menu'],
  SAFETY_UNKNOWN: ['search_restaurants', 'get_menu'],
  BUDGET_EXCEEDED: ['view_cart', 'add_to_cart'],
  RESTAURANT_CLOSED: ['search_restaurants'],
  DISH_UNAVAILABLE: ['get_menu'],
  CART_RESTAURANT_CONFLICT: ['view_cart', 'add_to_cart'],
  CART_EMPTY: ['search_restaurants', 'add_to_cart'],
  CART_CHANGED: ['view_cart', 'preview_order'],
  VERSION_CONFLICT: ['view_cart'],
  CONFIRMATION_INVALID: ['preview_order'],
  CONFIRMATION_EXPIRED: ['preview_order'],
  CONFIRMATION_SUPERSEDED: ['preview_order'],
  CONFIRMATION_USED: ['track_order'],
  QUOTE_CHANGED: ['view_cart', 'preview_order'],
  EXTRA_CONFIRMATION_INVALID: ['place_order', 'preview_order'],
  NOT_CANCELLABLE: ['track_order'],
  DISH_NOT_FOUND: ['search_restaurants', 'get_menu'],
  RESTAURANT_NOT_FOUND: ['search_restaurants'],
  LINE_NOT_FOUND: ['view_cart'],
  ORDER_NOT_FOUND: [],
};

const RETRYABLE: ReadonlySet<ErrorCode> = new Set(['VERSION_CONFLICT', 'RATE_LIMITED', 'INTERNAL_ERROR']);

export class CommerceError extends Error {
  constructor(
    public readonly code: ErrorCode,
    message: string,
    public readonly details?: Record<string, unknown>,
    public readonly nextActions?: string[],
  ) {
    super(message);
    this.name = 'CommerceError';
  }

  toEnvelope(): ErrorEnvelope {
    return {
      error: {
        code: this.code,
        message: this.message,
        retryable: RETRYABLE.has(this.code),
        next_actions: this.nextActions ?? DEFAULT_NEXT[this.code] ?? [],
        ...(this.details ? { details: this.details } : {}),
      },
    };
  }
}

export function toErrorEnvelope(e: unknown): ErrorEnvelope {
  if (e instanceof CommerceError) return e.toEnvelope();
  return {
    error: { code: 'INTERNAL_ERROR', message: 'Something went wrong. No changes were made.', retryable: true, next_actions: [] },
  };
}

export const HTTP_STATUS: Partial<Record<ErrorCode, number>> = {
  UNAUTHORIZED: 401,
  VALIDATION_ERROR: 400,
  NOT_FOUND: 404,
  DISH_NOT_FOUND: 404,
  RESTAURANT_NOT_FOUND: 404,
  ORDER_NOT_FOUND: 404,
  LINE_NOT_FOUND: 404,
  VERSION_CONFLICT: 409,
  CART_CHANGED: 409,
  QUOTE_CHANGED: 409,
  CART_RESTAURANT_CONFLICT: 409,
  CONFIRMATION_USED: 409,
  RATE_LIMITED: 429,
  INTERNAL_ERROR: 500,
};
