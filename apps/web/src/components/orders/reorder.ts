import { useState } from 'react';
import type { TrackOrderOutput } from '@twiggy/contracts';
import { useApp } from '../../state/AppState.js';
import { api, ApiError } from '../../services/api.js';

type Reorderable = Pick<TrackOrderOutput, 'order_id' | 'restaurant'> & { items?: TrackOrderOutput['items'] };

/**
 * "Order again": rebuilds the bag from an earlier order at today's prices.
 * The server re-checks every dish against the current diet, allergies, budget
 * and opening hours, so a dish that no longer fits is refused, not forced in.
 */
export function useReorder() {
  const { addDish, toast, open, cart, group, confirm, mutate } = useApp();
  const [pending, setPending] = useState<string | null>(null);

  async function reorder(o: Reorderable) {
    if (pending) return;
    // A host's bag is the shared group bag; replacing it would remove guests' dishes.
    if (group?.host && !group.status) {
      toast('Finish or end your group order before ordering again.', 'error');
      return;
    }
    setPending(o.order_id);
    try {
      const items = o.items ?? (await api<TrackOrderOutput>('orders/' + encodeURIComponent(o.order_id))).items;
      if (!items.length) return;
      if (cart?.items.length) {
        const ok = await confirm({
          title: 'Replace your bag?',
          body: `Your bag has items from ${cart.restaurant?.name ?? 'another restaurant'}. Ordering again replaces them with your ${
            o.restaurant.name
          } order at today’s prices.`,
          confirm: 'Replace bag',
          cancel: 'Keep my bag',
          tone: 'danger',
        });
        if (!ok) return;
        await mutate({ operation: 'clear', expected_version: cart.version, expected_cart_id: cart.cart_id });
      }
      let added = 0;
      for (const item of items) {
        if (!(await addDish({ dish_id: item.dish_id, restaurant_id: o.restaurant.restaurant_id, name: item.name }, item.quantity))) break;
        added++;
      }
      if (added === items.length) toast(`Added ${added} ${added === 1 ? 'dish' : 'dishes'} at today’s prices. Review before ordering.`, 'success');
      else
        toast(
          `Added ${added} of ${items.length}. Stopped at ${items[added]!.name}, so the rest were not added.`,
          'error',
        );
      if (added) open({ kind: 'cart' });
    } catch (e) {
      toast(e instanceof ApiError || e instanceof Error ? e.message : 'Could not order again.', 'error');
    } finally {
      setPending(null);
    }
  }
  return { reorder, pending };
}
