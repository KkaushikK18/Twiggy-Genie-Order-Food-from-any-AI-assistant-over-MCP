import { useEffect, useRef } from 'react';
import { ArrowRight, MapPin, Clock3, CircleCheck, ShieldAlert, ShoppingBag, Sparkles, Trash2 } from 'lucide-react';
import { useApp } from '../../state/AppState.js';
import { allergenLabel, bagLimits, rupees } from '../../services/format.js';
import { navigate } from '../../services/router.js';
import { AddControl } from '../dishes/AddControl.js';
import { CheckoutReview } from '../checkout/CheckoutReview.js';
import { DietMark, DishPhoto, Spinner } from '../shared/bits.js';
import { CloseButton, Sheet } from '../shared/Overlay.js';

export function CartDrawer() {
  const { cart, user, snapshot, close, open, send, genieBusy, group, mutate, confirm, toast, lastOrder, clearLastOrder, live, orders } = useApp();
  const review = snapshot?.review;
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    const panel = title.current?.closest('.cart-panel');
    if (panel) panel.scrollTop = 0;
  }, [review?.expires_at, review?.second, lastOrder?.order_id]);
  const active = bagLimits(cart?.constraints);
  const placed = lastOrder ? orders.find((o) => o.order_id === lastOrder.order_id) : undefined;
  const count = cart?.item_count ?? 0;
  const hostUnlocked = !!group?.host && !group.status && !group.locked;
  const owner = (lineId: string) => {
    if (!group?.host || group.status) return null;
    const alias = group.items.find((x) => x.line_id === lineId)?.alias;
    const p = group.people.find((x) => x.alias === alias);
    return p ? (p.self ? 'You' : p.name) : null;
  };
  const mine = (lineId: string) => {
    if (!group?.host || group.status) return true;
    return group.items.find((x) => x.line_id === lineId)?.alias === group.people.find((p) => p.self)?.alias;
  };

  return (
    <Sheet label="Your bag" onClose={close} className="cart-panel">
      <CloseButton onClick={close} label="Close bag" />
      <span className="panel-kicker">{group && !group.status ? (group.host ? 'YOUR GROUP BAG' : 'YOUR PERSONAL BAG') : 'YOUR ORDER'}</span>
      <h2 ref={title} id="cart-title">
        Your bag{' '}
        <span>
          {count} {count === 1 ? 'item' : 'items'}
        </span>
      </h2>

      {!!count && (
        <ol className="bag-steps" aria-label="Checkout progress">
          {['Bag', 'Review', ...(review?.requires_extra_confirmation ? ['Confirm again'] : [])].map((step, i) => (
            <li key={step} aria-current={i === (!review ? 0 : review.second ? 2 : 1) ? 'step' : undefined}>
              {step}
            </li>
          ))}
        </ol>
      )}
      {lastOrder && !review && !count && (
        <div className="placed-card" role="status">
          <CircleCheck size={20} />
          <div>
            <strong>Order placed · {rupees(lastOrder.total)}</strong>
            <small>
              {placed ? placed.restaurant.name + ' · ' : ''}
              {lastOrder.order_id} · simulated delivery
            </small>
            <small>Live tracking is ready. You can close this and keep browsing.</small>
          </div>
          <button
            className="primary-button small"
            onClick={() => {
              const id = lastOrder.order_id;
              clearLastOrder();
              close();
              navigate('/orders/' + id);
            }}
          >
            Track order
          </button>
        </div>
      )}

      {!cart ? (
        <p role="status">Loading your bag…</p>
      ) : review ? (
        <CheckoutReview review={review} />
      ) : live ? (
        <p className="muted small">
          <Spinner /> {live.status || 'Working on it…'}
        </p>
      ) : !cart?.items.length ? (
        <div className="empty-cart">
          <ShoppingBag size={24} />
          <strong>Your next favourite goes here.</strong>
          <span>Choose a dish or tell Genie what you’re craving.</span>
          <div className="modal-actions">
            <button
              className="secondary-button"
              onClick={() => {
                close();
                navigate('/');
              }}
            >
              Browse food
            </button>
            <button className="genie-chip" onClick={() => open({ kind: 'genie' })}>
              <Sparkles size={14} /> Ask Genie
            </button>
          </div>
        </div>
      ) : (
        <>
          <p className="cart-restaurant">
            {cart.restaurant?.name}
            {cart.restaurant && !cart.restaurant.accepting_orders && <span className="pill danger">Closed</span>}
          </p>
          <div className="bag-location">
            <MapPin size={15} />
            {user?.address?.city}
            <Clock3 size={15} />
            {cart.eta_minutes !== null ? 'About ' + cart.eta_minutes + ' min' : 'ETA unavailable'}
          </div>
          <div className="cart-items">
            {cart.items.map((l) => (
              <div className="cart-item" key={l.line_id}>
                <span className="cart-thumb">
                  <DishPhoto dishId={l.dish_id} name={l.name} decorative />
                </span>
                <div>
                  <strong>
                    <DietMark vegType={l.veg_type} /> {l.name}
                  </strong>
                  <small>
                    {rupees(l.unit_price)} each{owner(l.line_id) ? ' · ' + owner(l.line_id) : ''}
                  </small>
                  {l.allergens.length > 0 && <small>Contains {l.allergens.map(allergenLabel).join(', ')}</small>}
                </div>
                {mine(l.line_id) ? (
                  <AddControl
                    lineId={l.line_id}
                    dish={{ dish_id: l.dish_id, restaurant_id: cart.restaurant?.restaurant_id ?? '', name: l.name, eligible: true }}
                    compact
                  />
                ) : (
                  <span className="qty-readonly">× {l.quantity}</span>
                )}
                <b>{rupees(l.line_total)}</b>
              </div>
            ))}
          </div>
          {active.length > 0 && (
            <section className="order-limits">
              <strong>Current bag limits</strong>
              <p>{active.join(' · ')}</p>
            </section>
          )}
          {cart.blocking_issues.map((b) => (
            <p key={b.message} className="note blocked" role="alert">
              <ShieldAlert size={14} /> {b.message}
            </p>
          ))}
          {cart.warnings.map((w) => (
            <p key={w} className="note warn">
              {w}
            </p>
          ))}
          <div className="bill">
            <div className="row">
              <span>Subtotal</span>
              <span>{rupees(cart.subtotal)}</span>
            </div>
            <div className="row">
              <span>Delivery</span>
              <span>{rupees(cart.delivery_fee)}</span>
            </div>
            <div className="row">
              <span>Taxes</span>
              <span>{rupees(cart.taxes)}</span>
            </div>
            <div className="row cart-total">
              <span>Total</span>
              <strong>{rupees(cart.total)}</strong>
            </div>
          </div>
          {cart.budget_limit !== null && cart.budget_remaining !== null && (
            <section className={cart.budget_remaining < 0 ? 'budget-meter over' : 'budget-meter'}>
              <div className="row">
                <strong>
                  {rupees(Math.abs(cart.budget_remaining))} {cart.budget_remaining < 0 ? 'over budget' : 'remaining'}
                </strong>
                <span>of {rupees(cart.budget_limit)}</span>
              </div>
              <progress aria-label="Budget used" max={cart.budget_limit} value={Math.min(cart.total, cart.budget_limit)} />
            </section>
          )}
          <p className="cart-caveat">Review the details before confirming. Orders are simulated.</p>
          <button
            className="checkout-button"
            disabled={genieBusy || (!hostUnlocked && !cart.checkout_eligible)}
            onClick={() => {
              if (hostUnlocked) open({ kind: 'group' });
              else void send('preview');
            }}
          >
            {hostUnlocked ? 'Open group to lock' : 'Review order'} <ArrowRight size={16} />
          </button>
          {(!group?.host || group.status) && (
            <button
              className="text-link danger small"
              disabled={genieBusy}
              onClick={async () => {
                if (
                  !(await confirm({
                    title: 'Clear your bag?',
                    body: 'This removes every item from your bag.',
                    confirm: 'Clear bag',
                    tone: 'danger',
                  }))
                )
                  return;
                try {
                  await mutate({ operation: 'clear', expected_version: cart.version, expected_cart_id: cart.cart_id });
                } catch (e) {
                  toast((e as Error).message, 'error');
                }
              }}
            >
              <Trash2 size={13} /> Clear bag
            </button>
          )}
          <button className="text-link small" onClick={() => open({ kind: 'genie' })}>
            <Sparkles size={13} /> Ask Genie about this bag
          </button>
        </>
      )}
    </Sheet>
  );
}
