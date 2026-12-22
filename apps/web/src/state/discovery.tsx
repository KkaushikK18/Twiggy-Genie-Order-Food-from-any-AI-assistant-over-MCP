import { createContext, useContext, useMemo, useState, type ReactNode } from 'react';

export type Sort = 'relevance' | 'rating' | 'eta' | 'price';
export type Filters = {
  cuisine?: string;
  query?: string;
  veg?: boolean;
  under300?: boolean;
  within30?: boolean;
  spicy?: boolean;
  jain?: boolean;
  rating4?: boolean;
  sort: Sort;
  /** Advanced filters */
  maxPrice?: number;
  maxEta?: number;
  maxSpice?: number;
  exclude?: string[];
};

export const EMPTY_FILTERS: Filters = { sort: 'relevance' };

/**
 * Maps UI filters to search_restaurants parameters. Every constraint is sent
 * to the server, which requires a single dish to satisfy all of them at once.
 */
export function toSearchParams(f: Filters) {
  const maxPrice = [f.under300 ? 300 : undefined, f.maxPrice].filter((x): x is number => x !== undefined);
  const price = maxPrice.length ? Math.min(...maxPrice) : undefined;
  const etas = [f.within30 ? 30 : undefined, f.maxEta].filter((x): x is number => x !== undefined);
  return {
    cuisine: f.cuisine,
    query: f.query,
    veg_only: f.veg,
    diet: f.jain ? 'jain' : undefined,
    min_rating: f.rating4 ? 4 : undefined,
    min_spice: f.spicy ? 3 : undefined,
    max_spice: f.maxSpice,
    max_price: price,
    // "Under ₹300" is strict; a typed advanced limit is "up to".
    max_price_exclusive: f.under300 && price === 300 ? true : undefined,
    max_eta_minutes: etas.length ? Math.min(...etas) : undefined,
    exclude_allergens: f.exclude,
    sort: f.sort === 'relevance' ? undefined : f.sort,
  };
}

export function activeCount(f: Filters): number {
  return [f.veg, f.under300, f.within30, f.spicy, f.jain, f.rating4, f.maxPrice, f.maxEta, f.maxSpice !== undefined, f.exclude?.length].filter(Boolean).length;
}

type Value = { filters: Filters; setFilters: (f: Filters | ((old: Filters) => Filters)) => void };
const Ctx = createContext<Value | null>(null);

export function DiscoveryProvider({ children }: { children: ReactNode }) {
  const [filters, setFilters] = useState<Filters>(EMPTY_FILTERS);
  const value = useMemo(() => ({ filters, setFilters }), [filters]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useDiscovery(): Value {
  const v = useContext(Ctx);
  if (!v) throw new Error('useDiscovery outside provider');
  return v;
}

/** Heuristic only for routing the Enter key: requests that read like instructions go to Genie. */
export function looksConversational(text: string): boolean {
  return /₹|\d|\b(under|below|within|minutes?|mins?|order|find|suggest|show|recommend|something|want|get me|without|no|bina|bhai|kuch|dikhao|teekha|tikha|chahiye|spicy|cheap|less|make|i'?m|i am|my usual|what should)\b/i.test(text);
}
