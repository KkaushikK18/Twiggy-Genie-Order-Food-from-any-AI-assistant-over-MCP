import { ArrowRight, CloudRain, Moon, RotateCcw, Sun, Sunrise, Thermometer, Utensils } from 'lucide-react';
import { useApp } from '../../state/AppState.js';
import { rupees } from '../../services/format.js';
import { navigate } from '../../services/router.js';
import { RestaurantPhoto, Spinner } from '../shared/bits.js';
import { useReorder } from '../orders/reorder.js';

const day = (iso: string) => new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' });

/**
 * One-tap reordering from delivered orders, newest first, one card per restaurant.
 * Hidden when the user turned off "Remember my usual", which asks Twiggy not to
 * suggest food from earlier orders.
 */
export function OrderAgainRail() {
  const { orders, snapshot } = useApp();
  const { reorder, pending } = useReorder();
  if (!snapshot?.memory) return null;
  const seen = new Set<string>();
  const recent = orders
    .filter((o) => o.status === 'DELIVERED')
    .sort((a, b) => Date.parse(b.placed_at) - Date.parse(a.placed_at))
    .filter((o) => !seen.has(o.restaurant.restaurant_id) && seen.add(o.restaurant.restaurant_id))
    .slice(0, 3);
  if (!recent.length) return null;
  return (
    <section className="section-block order-again" aria-labelledby="again-heading">
      <div className="section-heading">
        <div>
          <h2 id="again-heading">Order again</h2>
          <p>From your delivered orders. Prices and your food rules are checked again.</p>
        </div>
        <button className="text-action" onClick={() => navigate('/orders')}>
          All orders <ArrowRight size={15} />
        </button>
      </div>
      <div className="again-grid">
        {recent.map((o) => (
          <article key={o.order_id} className="again-card">
            <span className="again-photo">
              <RestaurantPhoto id={o.restaurant.restaurant_id} name={o.restaurant.name} />
            </span>
            <div className="again-copy">
              <strong>{o.restaurant.name}</strong>
              <small>
                Delivered {day(o.placed_at)} · {rupees(o.total)}
              </small>
            </div>
            <button
              className="secondary-button small"
              disabled={!!pending}
              aria-label={`Order again from ${o.restaurant.name}`}
              onClick={() => void reorder(o)}
            >
              {pending === o.order_id ? <Spinner label="Adding" /> : <RotateCcw size={14} />} Reorder
            </button>
          </article>
        ))}
      </div>
    </section>
  );
}

/**
 * Explains how the moment shapes Genie's picks. The server boosts dishes that
 * suit the weather (rain, heat, cold) or else the meal period, so this mirrors
 * apps/server/src/genie/context.ts rather than guessing.
 */
export function MomentBar() {
  const { meal, user, askGenie, genieBusy } = useApp();
  if (!meal || !user) return null;
  const w = meal.weather;
  const city = user.address?.city;
  const weatherLed = meal.match !== meal.meal;
  const Icon = w?.rain
    ? CloudRain
    : w && w.temperature >= 32
      ? Sun
      : w && w.temperature < 18
        ? Thermometer
        : meal.meal === 'Breakfast'
          ? Sunrise
          : meal.meal === 'Late night'
            ? Moon
            : Utensils;
  const title = w
    ? `${w.rain ? (w.forecast ? 'Rain expected' : 'Raining') : `${w.temperature}°C`}${city ? ' in ' + city : ''} · ${meal.meal}`
    : `${meal.meal}${city ? ' in ' + city : ''}`;
  const body = weatherLed
    ? `Picks that suit the weather rank higher right now: ${meal.match}.`
    : `Picks that suit ${meal.meal.toLowerCase()} rank higher right now.`;
  return (
    <section className="moment-bar" aria-label="Recommendations for right now">
      <span className={'moment-icon ' + (w?.rain ? 'rain' : w && w.temperature >= 32 ? 'hot' : w && w.temperature < 18 ? 'cold' : '')} aria-hidden="true">
        <Icon size={20} />
      </span>
      <div>
        <strong>{title}</strong>
        <p>{body}</p>
      </div>
      <button className="genie-chip" disabled={genieBusy} onClick={() => askGenie('What should I eat now?')}>
        Ask Genie what fits <ArrowRight size={14} />
      </button>
    </section>
  );
}
