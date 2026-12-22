import { useEffect, useState } from 'react';
import { ArrowLeft, Check, ChevronRight, History, RotateCcw, XCircle } from 'lucide-react';
import type { TrackOrderOutput } from '@twiggy/contracts';
import { useApp } from '../../state/AppState.js';
import { api, ApiError } from '../../services/api.js';
import { rupees, STATUS_LABEL } from '../../services/format.js';
import { navigate } from '../../services/router.js';
import { EmptyState, ErrorState, RestaurantPhoto } from '../shared/bits.js';

const STEPS = ['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED'];
const when = (iso: string) => new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' });
const time = (iso: string) => new Date(iso).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' });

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
    if (!order || ['DELIVERED', 'CANCELLED'].includes(order.status)) return;
    const t = window.setTimeout(() => setAttempt((a) => a + 1), 10000);
    return () => window.clearTimeout(t);
  }, [order]);
  return { order, error, retry: () => setAttempt((a) => a + 1), reload: () => setAttempt((a) => a + 1) };
}

function useOrderActions() {
  const { confirm, toast, addDish, refresh, open } = useApp();
  async function cancel(o: { order_id: string }, done: () => void) {
    if (!(await confirm({ title: 'Cancel this order?', body: 'Orders can be cancelled while they are placed or accepted.', confirm: 'Cancel order', cancel: 'Keep order', tone: 'danger' })))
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
  }
  /** Re-adds each item at today's price and eligibility; the server re-validates everything. */
  const [reordering,setReordering]=useState(false);
  async function reorder(o: TrackOrderOutput) {
    if(reordering)return; setReordering(true);
    let added = 0;
    for (const item of o.items) {
      if (await addDish({ dish_id: item.dish_id, restaurant_id: o.restaurant.restaurant_id, name: item.name }, item.quantity)) added++;
      else break;
    }
    setReordering(false);
    if (added < o.items.length) toast('Added '+added+' of '+o.items.length+'. Not added: '+o.items.slice(added).map(i=>i.name).join(', '),'error');
    if (added) {
      if(added===o.items.length) toast(`Added ${added} of ${o.items.length} dishes at current prices`, 'success');
      open({ kind: 'cart' });
    }
  }
  return { cancel, reorder,reordering };
}

export function OrderTracker({ id }: { id: string }) {
  const { order: o, error, retry, reload } = useOrder(id);
  const { cancel, reorder,reordering } = useOrderActions();
  if (error)
    return (
      <div className="page-width content">
        <ErrorState message={error} onRetry={retry} />
      </div>
    );
  if (!o)
    return (
      <div className="page-width content">
        <div className="skeleton-block tall" aria-busy="true" />
      </div>
    );
  const reached = (s: string) => o.timeline.find((e) => e.status === s);
  const current = o.status === 'CANCELLED' ? -1 : STEPS.indexOf(o.status);
  return (
    <div className="page-width content order-page">
      <button className="back-link" onClick={() => navigate('/orders')}>
        <ArrowLeft size={16} /> All orders
      </button>
      <div className="order-head">
        <div className="order-cover">
          <RestaurantPhoto id={o.restaurant.restaurant_id} name={o.restaurant.name} />
        </div>
        <div>
          <span className="eyebrow">ORDER {o.order_id.toUpperCase()}</span>
          <h1>{o.status === 'DELIVERED' ? 'Delivered. Enjoy!' : o.status === 'CANCELLED' ? 'Order cancelled' : STATUS_LABEL[o.status]}</h1>
          <p className="muted">
            {o.restaurant.name} · placed {when(o.placed_at)} · {rupees(o.total)}
          </p>
          {o.estimated_delivery_at && !['DELIVERED', 'CANCELLED'].includes(o.status) && (
            <p className="eta-line">
              Estimated arrival around {time(o.estimated_delivery_at)} ({o.eta_minutes} min estimate)
            </p>
          )}
        </div>
      </div>
      <ol className={`timeline ${o.status === 'CANCELLED' ? 'cancelled' : ''}`} aria-label="Order progress">
        {STEPS.map((s, i) => {
          const at = reached(s);
          const state = current >= i ? (current === i && s !== 'DELIVERED' ? 'current' : 'done') : 'upcoming';
          return (
            <li key={s} className={o.status === 'CANCELLED' ? (at ? 'done' : 'upcoming') : state} aria-current={state === 'current' ? 'step' : undefined}>
              <span className="dot">{state === 'done' || (o.status === 'CANCELLED' && at) ? <Check size={12} /> : null}</span>
              <span className="label">{STATUS_LABEL[s]}</span>
              <small>{at ? time(at.at) : ''}</small>
            </li>
          );
        })}
        {o.status === 'CANCELLED' && (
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
      <section className="order-items" aria-label="Items">
        {o.items.map((i) => (
          <div key={i.dish_id} className="row">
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
      <div className="modal-actions left">
        {o.can_cancel && (
          <button className="danger-button" onClick={() => void cancel(o, reload)}>
            Cancel order
          </button>
        )}
        {['DELIVERED', 'CANCELLED'].includes(o.status) && (
          <button className="secondary-button" disabled={reordering} onClick={() => void reorder(o)}>
            <RotateCcw size={14} /> Order again
          </button>
        )}
      </div>
    </div>
  );
}

export function OrdersPage() {
  const { orders, snapshot } = useApp();
  return (
    <div className="page-width content orders-page">
      <button className="back-link" onClick={() => navigate('/')}>
        <ArrowLeft size={16} /> Back to browsing
      </button>
      <h1>My orders</h1>
      <p className="muted">Simulated deliveries. Status updates arrive live while this page is open.</p>
      {!snapshot ? (
        <div className="skeleton-block tall" aria-busy="true" />
      ) : orders.length === 0 ? (
        <EmptyState title="No orders yet" body="Your orders will appear here." action="Find something to eat" onAction={() => navigate('/')} icon={<History size={21} />} />
      ) : (
        <div className="order-list">
          {orders.map((o) => (
            <button key={o.order_id} className="order-card" onClick={() => navigate('/orders/' + o.order_id)}>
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
              <ChevronRight size={16} />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
