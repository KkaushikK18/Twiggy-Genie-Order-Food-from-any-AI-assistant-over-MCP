import { useEffect, useState } from 'react';
import { ShieldAlert, Clock3, MapPin, ShieldCheck } from 'lucide-react';
import type { Review } from '@twiggy/contracts';
import { useApp } from '../../state/AppState.js';
import { DishPhoto } from '../shared/bits.js';
import { rupees } from '../../services/format.js';

/**
 * The server-held approval flow. "Confirm" sends a fresh explicit "yes" turn;
 * the server checks it against the exact preview it issued (version, quote,
 * expiry, single use). A second, visibly distinct approval is required above
 * ₹2,000 or above the default budget.
 */
export function CheckoutReview({ review: r }: { review: Review }) {
  const { send, genieBusy } = useApp();
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, []);
  const left = Math.ceil((Date.parse(r.expires_at) - now) / 1000);
  const expired = !(left > 0);
  const reasons = r.extra_confirmation_reasons
    .map((x) => (x === 'total_above_2000' ? 'the total is above ₹2,000' : 'it is above your default budget'))
    .join(' and ');
  return (
    <section
      className={['review', r.second ? 'extra' : '', expired ? 'expired' : ''].join(' ')}
      aria-label={r.second ? 'Second confirmation' : 'Order review'}
    >
      <span className="panel-kicker">
        <ShieldCheck size={15} /> {expired ? 'QUOTE EXPIRED' : r.second ? 'ONE MORE CHECK' : 'REVIEW YOUR ORDER'}
      </span>
      <strong className="review-title">{!expired && r.second ? `Confirm ${rupees(r.total)} again` : r.restaurant.name}</strong>
      {!expired && !r.second && reasons && <p className="note warn">You’ll need to confirm twice because {reasons}.</p>}
      {!expired && r.second && (
        <p className="note warn">
          <ShieldAlert size={14} /> No order has been placed yet. Because {reasons}, please approve this exact amount a second time.
        </p>
      )}
      <p className="review-meta">
        {r.second && <strong>{r.restaurant.name}</strong>}
        <span>
          <Clock3 size={14} />
          {r.eta_minutes !== null ? `About ${r.eta_minutes} min` : 'ETA unavailable'}
        </span>
        <span>
          <MapPin size={14} />
          {r.delivery_address}
        </span>
      </p>
      <div className="review-lines">
        {r.items.map((l) => (
          <div key={l.line_id} className="row review-item">
            <div className="review-photo">
              <DishPhoto dishId={l.dish_id} name={l.name} decorative />
            </div>
            <span>
              {l.quantity} × {l.name}
            </span>
            <b>{rupees(l.line_total)}</b>
          </div>
        ))}
        <div className="row">
          <span>Subtotal</span>
          <b>{rupees(r.subtotal)}</b>
        </div>
        <div className="row">
          <span>Delivery fee</span>
          <b>{rupees(r.delivery_fee)}</b>
        </div>
        <div className="row">
          <span>Taxes</span>
          <b>{rupees(r.taxes)}</b>
        </div>
        <div className="row total">
          <span>Total payable</span>
          <b>{rupees(r.total)}</b>
        </div>
      </div>
      {r.budget_limit !== null && <small>Budget limit {rupees(r.budget_limit)}</small>}
      {r.warnings.map((w) => (
        <small key={w} className="review-warning">
          {w}
        </small>
      ))}
      <small className="expiry" aria-live={expired ? 'polite' : 'off'}>
        {left > 0
          ? `This quote is held for ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`
          : 'This quote has expired. Refresh it to continue.'}
      </small>
      <div className="actions">
        <button
          className="primary"
          disabled={genieBusy}
          onClick={() => void send(left > 0 && Date.parse(r.expires_at) > Date.now() ? 'yes' : 'preview')}
        >
          {expired ? 'Refresh quote' : (r.second ? 'Confirm again · ' : 'Confirm ') + rupees(r.total)}
        </button>
        <button className="secondary" disabled={genieBusy} onClick={() => void send('not yet')}>
          Not yet
        </button>
      </div>
      <small className="muted">Simulated order. No payment is taken.</small>
    </section>
  );
}
