import type { DishSummary, RestaurantSummary, SearchRestaurantsOutput } from './tools.js';

/** Restaurant card data for the discovery homepage. All values come from search_restaurants. */
export type DiscoverRestaurant = RestaurantSummary & {
  /** Lowest price among dishes that match the active filters and the user's policy. */
  from_price: number | null;
  /** Fastest and slowest delivery ETA among those matching dishes. */
  eta_min: number | null;
  eta_max: number | null;
  matching_dish_count: number;
  /** Highest-ranked matching dish, used when a cover photo conflicts with the user's diet. */
  top_dish_id: string | null;
};

export type DiscoverPick = {
  dish: DishSummary;
  restaurant: { restaurant_id: string; name: string; cuisine: string };
  /** Short, data-backed explanations ("Under ₹300", "From your previous orders"). */
  reasons: string[];
};

export type DiscoverResponse = {
  city: string | null;
  restaurants: DiscoverRestaurant[];
  picks: DiscoverPick[];
  applied_policy: SearchRestaurantsOutput['applied_policy'];
  notes: string[];
  usual: { dish_id: string; restaurant_id: string; name: string; count: number } | null;
};
