import { EventEmitter } from 'node:events';
import type { Db } from '@twiggy/db';

export interface CommerceConfig {
  /** Seconds after placement for ACCEPTED, PREPARING, OUT_FOR_DELIVERY, DELIVERED. */
  simulatorOffsetsSeconds: [number, number, number, number];
  confirmationTtlMs: number;
  extraConfirmationTtlMs: number;
  /** "enforce": open_hours (IST) gate ordering. "ignore": only the is_open flag does. */
  openHoursPolicy: 'enforce' | 'ignore';
  /** Assumed average rider speed for travel time. */
  riderSpeedKmh: number;
  maxLineQuantity: number;
  maxCartItems: number;
}

export const DEFAULT_CONFIG: CommerceConfig = {
  simulatorOffsetsSeconds: [20, 50, 90, 130],
  confirmationTtlMs: 5 * 60_000,
  extraConfirmationTtlMs: 5 * 60_000,
  openHoursPolicy: 'enforce',
  riderSpeedKmh: 20,
  maxLineQuantity: 50,
  maxCartItems: 100,
};

export interface OrderEventMessage {
  userId: string;
  orderId: string;
  status: string;
  at: string;
}

export interface CartEventMessage {
  userId: string;
  cartId: string;
  version: number;
}

/** Emitted only after the owning transaction committed. */
export class CommerceEvents extends EventEmitter<{ thread: [{userId:string}]; order: [OrderEventMessage]; cart: [CartEventMessage] }> {}

export interface CommerceContext {
  db: Db;
  /** Injected clock. Tests use a fixed clock; production uses system time. Never exposed publicly. */
  now: () => Date;
  config: CommerceConfig;
  events: CommerceEvents;
}

export function createCommerceContext(db: Db, overrides: Partial<CommerceConfig> = {}, now: () => Date = () => new Date()): CommerceContext {
  return { db, now, config: { ...DEFAULT_CONFIG, ...overrides }, events: new CommerceEvents() };
}

export interface Principal {
  userId: string;
}
