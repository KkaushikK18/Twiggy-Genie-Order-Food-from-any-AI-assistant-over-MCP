import { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, Bike, Check, ChefHat, ChevronRight, CircleCheck, Clock3, History, MapPin, ReceiptText, RotateCcw, Store, XCircle } from 'lucide-react';
import type { TrackOrderOutput } from '@twiggy/contracts';
import { useApp, type OrderRow } from '../../state/AppState.js';
import { api, ApiError } from '../../services/api.js';
import { rupees, STATUS_LABEL } from '../../services/format.js';
import { navigate } from '../../services/router.js';
import { DishPhoto, EmptyState, ErrorState, RestaurantPhoto, Spinner } from '../shared/bits.js';
import { useReorder } from './reorder.js';

const STEPS = ['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED'];
const FINAL = ['DELIVERED', 'CANCELLED'];
const IST = 'Asia/Kolkata';
const when = (iso: string) => new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: IST });
const time = (iso: string) => new Date(iso).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', timeZone: IST });
/** Share of the delivery journey completed, from the server's status. */
const progress = (status: string) => (status === 'CANCELLED' ? 0 : Math.max(0, STEPS.indexOf(status)) / (STEPS.length - 1));

const HEADLINE: Record<string, string> = {
  PLACED: 'Order placed',
  ACCEPTED: 'The restaurant accepted your order',
  PREPARING: 'Your food is being prepared',
  OUT_FOR_DELIVERY: 'Your order is on its way',
  DELIVERED: 'Delivered. Enjoy!',
  CANCELLED: 'Order cancelled',
};
const DETAIL: Record<string, string> = {
  PLACED: 'Waiting for the restaurant to accept it.',
  ACCEPTED: 'The kitchen will start on it shortly.',
  PREPARING: 'The kitchen is cooking your order.',
  OUT_FOR_DELIVERY: 'A rider has picked it up.',
  DELIVERED: 'Hope it hit the spot.',
  CANCELLED: 'No charge applies. Orders are simulated.',
};
const STEP_ICON: Record<string, typeof Check> = { PLACED: ReceiptText, ACCEPTED: Store, PREPARING: ChefHat, OUT_FOR_DELIVERY: Bike, DELIVERED: CircleCheck };

function useNow(ms: number) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), ms);
    return () => window.clearInterval(t);
  }, [ms]);
  return now;
}

function useOrder(id: string) {
  const { pulse } = useApp();
  const [order, setOrder] = useState<TrackOrderOutput | null>(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    api<TrackOrderOutput>('orders/' + encodeURIComponent(id), { signal: controller.signal })
      .then((o) => {
        setOrder(o);
        setError('');
      })
      .catch((e) => (e as Error).name !== 'AbortError' && setError((e as Error).message));
    return () => controller.abort();
  }, [id, pulse, attempt]);
  // While an order is moving, re-read it even if the event stream is down.
  useEffect(() => {
    if (!order || FINAL.includes(order.status)) return;
    const t = window.setTimeout(() => setAttempt((a) => a + 1), 10000);
    return () => window.clearTimeout(t);
  }, [order]);
  return { order, error, reload: () => setAttempt((a) => a + 1) };
}

function useCancel() {
  const { confirm, toast, refresh } = useApp();
  return async (o: { order_id: string }, done: () => void) => {
    if (
      !(await confirm({
        title: 'Cancel this order?',
        body: 'Orders can be cancelled until the restaurant starts preparing them.',
        confirm: 'Cancel order',
        cancel: 'Keep order',
        tone: 'danger',
      }))
    )
      return;
    try {
      await api(`orders/${encodeURIComponent(o.order_id)}/cancel`, { body: { reason: 'Cancelled from order tracking' } });
      toast('Order cancelled', 'success');
    } catch (e) {
      toast(e instanceof ApiError ? e.message : 'Could not cancel. Check the order status.', 'error');
    } finally {
      done();
      void refresh();
    }
  };
}

/** Arrival line from the server estimate. It never invents progress the server has not reported. */
function Arrival({ o, now }: { o: TrackOrderOutput; now: number }) {
  const at = (s: string) => o.timeline.find((e) => e.status === s)?.at;
  if (o.status === 'DELIVERED') {
    const done = at('DELIVERED');
    return (
      <div className="arrival done">
        <strong>{done ? time(done) : 'Delivered'}</strong>
        <span>{done ? 'Delivered at' : 'Arrival time unavailable'}</span>
      </div>
    );
  }
  if (o.status === 'CANCELLED') {
    const c = at('CANCELLED');
    return (
      <div className="arrival cancelled">
        <strong>{c ? time(c) : '—'}</strong>
        <span>Cancelled at</span>
      </div>
    );
  }
  if (!o.estimated_delivery_at)
    return (
      <div className="arrival">
        <strong>—</strong>
        <span>Arrival estimate unavailable</span>
      </div>
    );
  const left = Math.ceil((Date.parse(o.estimated_delivery_at) - now) / 60000);
  return (
    <div className={left > 0 ? 'arrival' : 'arrival late'}>
      <strong>{left > 0 ? `${left} min` : time(o.estimated_delivery_at)}</strong>
      <span>{left > 0 ? `Arriving around ${time(o.estimated_delivery_at)}` : 'Running a little behind the estimate'}</span>
    </div>
  );
}

export function OrderTracker({ id }: { id: string }) {
  const { user, offline } = useApp();
  const { order: o, error, reload } = useOrder(id);
  const cancel = useCancel();
  const { reorder, pending } = useReorder();
  const now = useNow(15000);
  if (error)
    return (
      <div className="page-width content">
        <ErrorState message={error} onRetry={reload} />
      </div>
    );
  if (!o)
    return (
      <div className="page-width content">
        <div className="skeleton-block tall" aria-busy="true" />
      </div>
    );
  const reached = (s: string) => o.timeline.find((e) => e.status === s);
  const cancelled = o.status === 'CANCELLED';
  const current = cancelled ? -1 : STEPS.indexOf(o.status);
  const moving = !FINAL.includes(o.status);
  // A just-placed order gets a confirmation moment; reloading later shows the plain tracker.
  const fresh = !cancelled && now - Date.parse(o.placed_at) < 120000;
  const share = Math.round(progress(o.status) * 100);
  return (
    <div className="page-width content order-page">
      <button className="back-link" onClick={() => navigate('/orders')}>
        <ArrowLeft size={16} /> All orders
      </button>
      {fresh && (
        <section className="order-success" role="status">
          <span className="success-mark" aria-hidden="true">
            <Check size={26} strokeWidth={3} />
          </span>
          <div>
            <strong>Order confirmed · {rupees(o.total)}</strong>
            <p>
              {o.restaurant.name} has your order. This page updates live, and you can leave it any time.
            </p>
          </div>
        </section>
      )}
      <div className="track-layout">
        <section className={`track-hero status-${o.status.toLowerCase()}`} aria-labelledby="track-heading">
          <div className="track-top">
            <span className="eyebrow">ORDER {o.order_id.toUpperCase()}</span>
            {moving && (
              <span className={offline ? 'live-pill offline' : 'live-pill'} role="status">
                <i aria-hidden="true" /> {offline ? 'Reconnecting…' : 'Live'}
              </span>
            )}
          </div>
          <div className="track-title">
            <div>
              <h1 id="track-heading">{HEADLINE[o.status] ?? STATUS_LABEL[o.status] ?? o.status}</h1>
              <p className="muted">{DETAIL[o.status] ?? ''}</p>
            </div>
            <Arrival o={o} now={now} />
          </div>
          {!cancelled && (
            <div
              className="track-progress"
              role="progressbar"
              aria-label="Delivery progress"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={share}
              aria-valuetext={STATUS_LABEL[o.status]}
            >
              <span style={{ width: share + '%' }} />
            </div>
          )}
          <ol className={`timeline ${cancelled ? 'cancelled' : ''}`} aria-label="Order progress">
            {STEPS.map((s, i) => {
              const at = reached(s);
              const state = current >= i ? (current === i && s !== 'DELIVERED' ? 'current' : 'done') : 'upcoming';
              const Icon = STEP_ICON[s] ?? Check;
              const cls = cancelled ? (at ? 'done' : 'upcoming') : state;
              return (
                <li key={s} className={cls} aria-current={!cancelled && state === 'current' ? 'step' : undefined}>
                  <span className="dot">{cls === 'done' ? <Check size={12} /> : <Icon size={12} />}</span>
                  <span className="label">{STATUS_LABEL[s]}</span>
                  <small>{at ? time(at.at) : ''}</small>
                </li>
              );
            })}
            {cancelled && (
              <li className="cancelled-step current">
                <span className="dot">
                  <XCircle size={12} />
                </span>
                <span className="label">Cancelled</span>
                <small>{reached('CANCELLED') ? time(reached('CANCELLED')!.at) : ''}</small>
              </li>
            )}
          </ol>
          <p className="muted small">{o.note}</p>
          <div className="modal-actions left">
            {o.can_cancel && (
              <button className="danger-button" onClick={() => void cancel(o, reload)}>
                Cancel order
              </button>
            )}
            {FINAL.includes(o.status) && (
              <button className="secondary-button" disabled={!!pending} onClick={() => void reorder(o)}>
                {pending === o.order_id ? <Spinner label="Adding" /> : <RotateCcw size={14} />} Order again
              </button>
            )}
          </div>
          {o.can_cancel && <small className="muted">You can cancel until the restaurant starts preparing.</small>}
        </section>
        <aside className="track-side" aria-label="Order details">
          <button className="track-venue" onClick={() => navigate('/restaurants/' + o.restaurant.restaurant_id)}>
            <span className="order-cover">
              <RestaurantPhoto id={o.restaurant.restaurant_id} name={o.restaurant.name} />
            </span>
            <span>
              <strong>{o.restaurant.name}</strong>
              <small>View menu</small>
            </span>
            <ChevronRight size={16} />
          </button>
          <div className="track-facts">
            <span>
              <Clock3 size={14} /> Placed {when(o.placed_at)}
            </span>
            {user?.address && (
              <span>
                <MapPin size={14} /> {user.address.line1}
                {user.address.city && !user.address.line1.includes(user.address.city) ? ', ' + user.address.city : ''}
              </span>
            )}
          </div>
          <section className="order-items" aria-label="Items">
            {o.items.map((i) => (
              <div key={i.dish_id} className="row order-line">
                <span className="order-line-photo">
                  <DishPhoto dishId={i.dish_id} name={i.name} decorative />
                </span>
                <span>
                  {i.quantity} × {i.name}
                </span>
                <b>{rupees(i.line_total)}</b>
              </div>
            ))}
            <div className="row total">
              <span>Total</span>
              <b>{rupees(o.total)}</b>
            </div>
          </section>
        </aside>
      </div>
    </div>
  );
}

type Filter = 'all' | 'DELIVERED' | 'CANCELLED';

function ActiveCard({ o }: { o: OrderRow }) {
  return (
    <button className="active-order" onClick={() => navigate('/orders/' + o.order_id)}>
      <span className="order-thumb">
        <RestaurantPhoto id={o.restaurant.restaurant_id} name={o.restaurant.name} />
      </span>
      <span className="order-copy">
        <strong>{o.restaurant.name}</strong>
        <small>
          {STATUS_LABEL[o.status] ?? o.status} · placed {when(o.placed_at)}
        </small>
        <span className="mini-progress" aria-hidden="true">
          <i style={{ width: Math.round(progress(o.status) * 100) + '%' }} />
        </span>
      </span>
      <b>{rupees(o.total)}</b>
      <span className="track-link">
        Track <ChevronRight size={15} />
      </span>
    </button>
  );
}

export function OrdersPage() {
  const { orders, snapshot } = useApp();
  const { reorder, pending } = useReorder();
  const [filter, setFilter] = useState<Filter>('all');
  const active = orders.filter((o) => !FINAL.includes(o.status));
  const past = orders.filter((o) => FINAL.includes(o.status));
  const shown = filter === 'all' ? past : past.filter((o) => o.status === filter);
  const stats = useMemo(() => {
    const delivered = orders.filter((o) => o.status === 'DELIVERED');
    return { delivered: delivered.length, spent: delivered.reduce((s, o) => s + o.total, 0) };
  }, [orders]);
  const count = (f: Filter) => (f === 'all' ? past.length : past.filter((o) => o.status === f).length);
  return (
    <div className="page-width content orders-page">
      <button className="back-link" onClick={() => navigate('/')}>
        <ArrowLeft size={16} /> Back to browsing
      </button>
      <div className="orders-head">
        <div>
          <h1>My orders</h1>
          <p className="muted">Simulated deliveries. Status updates arrive live while this page is open.</p>
        </div>
        {orders.length > 0 && (
          <dl className="order-stats">
            <div>
              <dt>Orders</dt>
              <dd>{orders.length}</dd>
            </div>
            <div>
              <dt>Delivered</dt>
              <dd>{stats.delivered}</dd>
            </div>
            <div>
              <dt>Spent on delivered</dt>
              <dd>{rupees(stats.spent)}</dd>
            </div>
          </dl>
        )}
      </div>
      {!snapshot ? (
        <div className="skeleton-block tall" aria-busy="true" />
      ) : orders.length === 0 ? (
        <EmptyState
          title="No orders yet"
          body="Your orders will appear here, with live tracking and one-tap reordering."
          action="Find something to eat"
          onAction={() => navigate('/')}
          icon={<History size={21} />}
        />
      ) : (
        <>
          {active.length > 0 && (
            <section className="orders-section" aria-labelledby="active-heading">
              <h2 id="active-heading">In progress</h2>
              <div className="order-list">
                {active.map((o) => (
                  <ActiveCard key={o.order_id} o={o} />
                ))}
              </div>
            </section>
          )}
          {past.length > 0 && (
            <section className="orders-section" aria-labelledby="past-heading">
              <div className="orders-section-head">
                <h2 id="past-heading">Past orders</h2>
                <div className="order-filters" role="group" aria-label="Filter past orders">
                  {(['all', 'DELIVERED', 'CANCELLED'] as Filter[]).map((f) => (
                    <button key={f} className={filter === f ? 'filter-chip selected' : 'filter-chip'} aria-pressed={filter === f} onClick={() => setFilter(f)}>
                      {f === 'all' ? 'All' : STATUS_LABEL[f]} · {count(f)}
                    </button>
                  ))}
                </div>
              </div>
              {shown.length === 0 ? (
                <p className="muted small">No {filter === 'all' ? 'past' : STATUS_LABEL[filter]!.toLowerCase()} orders.</p>
              ) : (
                <div className="order-list">
                  {shown.map((o) => (
                    <article key={o.order_id} className="order-card">
                      <button className="order-open" onClick={() => navigate('/orders/' + o.order_id)} aria-label={`Open order from ${o.restaurant.name}, ${when(o.placed_at)}`}>
                        <span className="order-thumb">
                          <RestaurantPhoto id={o.restaurant.restaurant_id} name={o.restaurant.name} />
                        </span>
                        <span className="order-copy">
                          <strong>{o.restaurant.name}</strong>
                          <small>
                            {when(o.placed_at)} · {o.order_id}
                          </small>
                        </span>
                        <span className={`status-pill status-${o.status.toLowerCase()}`}>{STATUS_LABEL[o.status] ?? o.status}</span>
                        <b>{rupees(o.total)}</b>
                      </button>
                      <button
                        className="reorder-button"
                        disabled={!!pending}
                        aria-label={`Order again from ${o.restaurant.name}`}
                        onClick={() => void reorder(o)}
                      >
                        {pending === o.order_id ? <Spinner label="Adding" /> : <RotateCcw size={14} />}
                        <span>Reorder</span>
                      </button>
                    </article>
                  ))}
                </div>
              )}
            </section>
          )}
        </>
      )}
    </div>
  );
}
