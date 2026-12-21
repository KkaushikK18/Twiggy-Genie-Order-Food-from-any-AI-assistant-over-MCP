import { z } from 'zod';
import type { CartView, DishSummary, PreviewOrderOutput } from './tools.js';
export const ChatTurn = z
  .object({
    id: z.uuid(),
    revision: z.number().int().nonnegative(),
    text: z.string().trim().min(1).max(600),
    cartVersion: z.number().int().optional(),
    cartId: z.string().optional(),
    line: z.string().max(80).optional(),
    qty: z.number().int().min(0).max(50).optional(),
  })
  .strict();
export type Turn = z.infer<typeof ChatTurn>;
export type Offer = DishSummary & { restaurant: string };
export type Review = Omit<PreviewOrderOutput, 'confirmation_id' | 'next_action'> & { second: boolean };
export type Trace = { name: string; ms: number; count?: number; code?: string };
export type Exchange = {
  id: string;
  text: string;
  answer: string;
  tools: Trace[];
  options?: Offer[];
  order?: string;
  mode?: string;
};
export type Snapshot = {
  revision: number;
  history: Exchange[];
  review?: Review;
  cart: CartView;
  memory: boolean;
  usual?: { name: string; count: number };
  busy: boolean;
};
