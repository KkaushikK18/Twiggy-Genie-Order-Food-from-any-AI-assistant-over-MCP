import { sql } from 'drizzle-orm';
import type { Db } from '@twiggy/db';
import type { Usual } from './controller.js';

/**
 * The user's "usual": the same dish from the same restaurant in at least two
 * delivered orders, respecting the memory switch and forget cutoff.
 */
export async function usualFor(db: Db, userId: string): Promise<Usual | undefined> {
  const result =
    await db.execute(sql`select i.dish_id dish,o.restaurant_id restaurant,max(o.restaurant_name) as restaurant_name,max(i.dish_name) as name,count(distinct o.id)::int as count
 from orders o join order_items i on o.id=i.order_id join genie_threads t on t.user_id=o.user_id
 where o.user_id=${userId} and o.status='DELIVERED' and t.memory and (t.forget_before is null or o.placed_at>t.forget_before)
 group by i.dish_id,o.restaurant_id having count(distinct o.id)>=2 order by count(distinct o.id) desc,max(o.placed_at) desc limit 1`);
  return result.rows[0] as Usual | undefined;
}
