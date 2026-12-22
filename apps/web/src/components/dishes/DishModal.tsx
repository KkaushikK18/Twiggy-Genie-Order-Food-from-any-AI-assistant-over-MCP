import { useState } from 'react';
import { Clock3, Minus, Plus, ShieldAlert, Star } from 'lucide-react';
import type { DishSummary } from '@twiggy/contracts';
import { useApp } from '../../state/AppState.js';
import { allergenLabel, rupees } from '../../services/format.js';
import { navigate } from '../../services/router.js';
import { CloseButton, Modal } from '../shared/Overlay.js';
import { DietMark, DishPhoto, SpiceLevel, Spinner } from '../shared/bits.js';

export function DishModal({ dish, restaurantName }: { dish: DishSummary; restaurantName?: string }) {
  const { close, addDish, cart, pendingDish, genieBusy, user, group } = useApp();
  const [qty, setQty] = useState(1);
  const shared=group?.host && !group.status ? group : null;
  const self=shared?.people.find(p=>p.self)?.alias;
  const inCart = cart?.items.find(l=>l.dish_id===dish.dish_id && (!shared || shared.items.some(i=>i.line_id===l.line_id && self && i.alias===self)))?.quantity ?? 0;
  const diet = dish.veg_type === 'veg' ? 'Vegetarian' : dish.veg_type === 'egg' ? 'Contains egg' : 'Non-vegetarian';
  return (
    <Modal label={dish.name} onClose={close} className="dish-modal">
      <CloseButton onClick={close} label="Close dish details" />
      <div className="dish-modal-photo">
        <DishPhoto dishId={dish.dish_id} name={dish.name} eager />
      </div>
      <div className="dish-modal-body">
        <div className="dish-modal-title">
          <div>
            <h2>{dish.name}</h2>
            {restaurantName && (
              <button
                className="text-link muted"
                onClick={() => {
                  close();
                  navigate('/restaurants/' + dish.restaurant_id);
                }}
              >
                {restaurantName}
              </button>
            )}
          </div>
          <strong className="rupee big">{rupees(dish.price)}</strong>
        </div>
        <ul className="fact-list">
          <li>
            <DietMark vegType={dish.veg_type} /> {diet}
            {dish.jain_friendly && <span className="pill">Jain-friendly</span>}
          </li>
          <li>
            <SpiceLevel level={dish.spice_level} /> Spice {dish.spice_level}/5
          </li>
          <li>
            <Star size={14} fill="currentColor" className="star" /> {dish.rating} rating
          </li>
          <li>
            <Clock3 size={14} /> {dish.eta_minutes !== null ? `About ${dish.eta_minutes} min delivery (prep ${dish.prep_minutes} min)` : `Prep ${dish.prep_minutes} min`}
          </li>
        </ul>
        <div className="allergen-box">
          <strong>Listed allergens</strong>
          <span>{dish.allergens.length ? dish.allergens.map(allergenLabel).join(', ') : 'None listed in the menu data'}</span>
          <small>Based on listed allergens. Cross-contact in the kitchen cannot be ruled out.</small>
        </div>
        {dish.warnings.filter((w) => !w.startsWith('Based on listed allergens')).map((w) => (
          <p key={w} className="note warn">
            <ShieldAlert size={14} /> {w}
          </p>
        ))}
        {!dish.eligible && (
          <div className="note blocked" role="alert">
            <ShieldAlert size={14} />
            <span>
              Not available for you: {dish.blocked_reasons.join('. ')}
              {user && '. Your saved diet and allergies always apply.'}
            </span>
          </div>
        )}
        <p className="illustrative">Photo is illustrative. The menu data is authoritative for diet, allergens and price.</p>
        {dish.eligible && (
          <div className="dish-modal-actions">
            <div className="quantity-control big" role="group" aria-label="Quantity to add">
              <button aria-label="Fewer" disabled={qty <= 1} onClick={() => setQty((q) => Math.max(1, q - 1))}>
                <Minus size={15} />
              </button>
              <span>{qty}</span>
              <button aria-label="More" disabled={qty >= 50 - inCart} onClick={() => setQty((q) => Math.min(50, q + 1))}>
                <Plus size={15} />
              </button>
            </div>
            <button
              className="checkout-button"
              disabled={!cart || !!shared?.locked || qty+inCart>50 || genieBusy || pendingDish === dish.dish_id}
              onClick={async () => {
                if (await addDish(dish, qty)) close();
              }}
            >
              {pendingDish === dish.dish_id ? <Spinner label="Adding" /> : null}
              Add {qty} to bag{inCart ? ` (${inCart} in bag)` : ''}
            </button>
          </div>
        )}
      </div>
    </Modal>
  );
}
