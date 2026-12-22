import { Clock3, Sparkles, Star } from 'lucide-react';
import type { DishSummary } from '@twiggy/contracts';
import { useApp } from '../../state/AppState.js';
import { rupees } from '../../services/format.js';
import { DietMark, DishPhoto } from '../shared/bits.js';
import { AddControl } from './AddControl.js';

export function DishCard({ dish, restaurant, reason, eager = false }: { dish: DishSummary; restaurant: string; reason?: string; eager?: boolean }) {
  const { open } = useApp();
  const label = dish.jain_friendly ? 'Jain-friendly' : dish.spice_level >= 4 ? 'Spicy' : null;
  return (
    <article className="dish-card" data-menu-dish={dish.dish_id} data-venue={dish.restaurant_id}>
      <button className="dish-photo" onClick={() => open({ kind: 'dish', dish, restaurantName: restaurant })} aria-label={`View ${dish.name} details`}>
        <DishPhoto dishId={dish.dish_id} name={dish.name} eager={eager} decorative />
        {label && <span className="dish-label">{label}</span>}
        <DietMark vegType={dish.veg_type} className="veg-mark" />
      </button>
      <div className="dish-info">
        <div className="dish-title-row">
          <div>
            <h3>
              <button className="text-link" onClick={() => open({ kind: 'dish', dish, restaurantName: restaurant })}>
                {dish.name}
              </button>
            </h3>
            <p>{restaurant}</p>
          </div>
          <strong className="rupee">{rupees(dish.price)}</strong>
        </div>
        <div className="dish-meta">
          <span aria-label={`Rated ${dish.rating}`}>
            <Star size={13} fill="currentColor" /> {dish.rating}
          </span>
          {dish.eta_minutes !== null && (
            <span aria-label={`About ${dish.eta_minutes} minutes`}>
              <Clock3 size={13} /> {dish.eta_minutes} min
            </span>
          )}
        </div>
        <div className="dish-bottom">
          {reason ? (
            <span className="personal-reason" title={reason}>
              <Sparkles size={12} />
              {reason}
            </span>
          ) : (
            <span />
          )}
          <AddControl dish={dish} />
        </div>
      </div>
    </article>
  );
}
