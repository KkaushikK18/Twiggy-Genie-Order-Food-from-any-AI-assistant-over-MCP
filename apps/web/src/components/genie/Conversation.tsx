import { useEffect, useRef } from 'react';
import { CircleCheck, CircleX, Clock3, Loader2, Plus, Star } from 'lucide-react';
import type { Exchange } from '@twiggy/contracts';
import { useApp, type Step } from '../../state/AppState.js';
import { displayTurn, rupees, STATUS_LABEL, TOOL_LABEL } from '../../services/format.js';
import { MASCOT } from '../../services/images.js';
import { navigate } from '../../services/router.js';
import { CheckoutReview } from '../checkout/CheckoutReview.js';
import { DietMark, DishPhoto } from '../shared/bits.js';

function Trace({ steps, mode, live = false }: { steps: (Step | Exchange['tools'][number])[]; mode?: string; live?: boolean }) {
  if (!steps.length) return null;
  const rows = steps.map((s, i) => {
    const state = 'state' in s ? s.state : s.code ? 'failed' : 'done';
    return (
      <li key={i} className={`trace-step ${state}`}>
        {state === 'running' ? <Loader2 size={13} className="spin" /> : state === 'failed' ? <CircleX size={13} /> : <CircleCheck size={13} />}
        <span>{TOOL_LABEL[s.name] ?? s.name}</span>
        <code>{s.name}</code>
        <small>
          {s.ms !== undefined ? `${s.ms} ms` : ''}
          {s.count !== undefined ? ` · ${s.count} results` : ''}
          {s.code ? ` · ${s.code}` : ''}
        </small>
      </li>
    );
  });
  if (live) return <ol className="trace live">{rows}</ol>;
  return (
    <details className="trace-details">
      <summary>
        {mode ?? 'Genie'} · {steps.length} {steps.length === 1 ? 'step' : 'steps'}
      </summary>
      <ol className="trace">{rows}</ol>
    </details>
  );
}

function Welcome({ compact }: { compact: boolean }) {
  const { user, snapshot, send, meal, genieBusy } = useApp();
  const first = user?.name.split(/\s+/)[0];
  const prompts = [
    { title: 'Something spicy under ₹300', ask: 'Something spicy under ₹300' },
    { title: 'Vegetarian within 25 minutes', ask: 'Show me vegetarian options within 25 minutes' },
    { title: meal ? `${meal.meal} ideas for right now` : 'Ideas for right now', ask: 'What should I eat now?' },
    { title: 'A dessert under ₹150', ask: 'Show me desserts under ₹150' },
  ];
  return (
    <div className={`genie-welcome ${compact ? 'compact' : ''}`}>
      <img src={compact ? MASCOT.medium : MASCOT.large} alt="Genie" width={compact ? 84 : 150} height={compact ? 84 : 150} />
      <h2>{first ? `Hi ${first}, what sounds good?` : 'What sounds good?'}</h2>
      <p>Tell me your mood, budget or how fast you need it. I only suggest dishes that fit your diet and allergies, and I always ask before ordering.</p>
      <div className="prompt-grid">
        {prompts.map((p) => (
          <button key={p.title} disabled={genieBusy} onClick={() => void send(p.ask)}>
            {p.title}
          </button>
        ))}
        {snapshot?.usual && (
          <button className="usual" disabled={genieBusy} onClick={() => void send('my usual')}>
            Your usual: {snapshot.usual.name} · {snapshot.usual.count} orders
          </button>
        )}
      </div>
    </div>
  );
}

export function Conversation({ compact = false }: { compact?: boolean }) {
  const { snapshot, live, send, genieBusy, orders, close } = useApp();
  const feed = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  const history = snapshot?.history ?? [];
  useEffect(() => {
    const el = feed.current;
    if (el && follow.current) el.scrollTop = el.scrollHeight;
  }, [history.length, live?.answer, live?.steps.length, snapshot?.review]);

  return (
    <div className="feed" onScroll={e=>{const el=e.currentTarget;follow.current=el.scrollHeight-el.scrollTop-el.clientHeight<80}} ref={feed} role="log" aria-label="Conversation with Genie" aria-live="polite">
      {!history.length && !live && <Welcome compact={compact} />}
      {history.map((e, n) => {
        const last = n === history.length - 1;
        const order = e.order ? orders.find((o) => o.order_id === e.order) : undefined;
        return (
          <article key={e.id} className="exchange">
            <div className="bubble user">{displayTurn(e.text)}</div>
            <div className="genie-reply">
              <img className="avatar" src={MASCOT.small} alt="" width={28} height={28} />
              <div className="reply-body">
                <p>{e.answer}</p>
                {e.options && e.options.length > 0 && (
                  <div className="offer-list">
                    {e.options.map((d, k) => (
                      <div className="offer" key={d.dish_id}>
                        <span className="offer-photo">
                          <DishPhoto dishId={d.dish_id} name={d.name} decorative />
                        </span>
                        <div className="offer-copy">
                          <strong>
                            <DietMark vegType={d.veg_type} /> {d.name}
                          </strong>
                          <small>{d.restaurant}</small>
                          <small className="offer-meta">
                            <Star size={11} fill="currentColor" /> {d.rating}
                            {d.eta_minutes !== null && (
                              <>
                                {' '}
                                · <Clock3 size={11} /> {d.eta_minutes} min
                              </>
                            )}{' '}
                            · Spice {d.spice_level}/5{d.jain_friendly ? ' · Jain' : ''}
                          </small>
                          <small>Allergens: {d.allergens.join(', ') || 'none listed'}</small>
                        </div>
                        <b className="rupee">{rupees(d.price)}</b>
                        {last && (
                          <button
                            className="offer-add"
                            aria-label={'Add ' + d.name}
                            disabled={genieBusy}
                            onClick={() => void send('The ' + ['first', 'second', 'third', 'fourth'][k] + ' one')}
                          >
                            <Plus size={15} />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
                {last && e.actions?.includes('ALLOW_OVER_BUDGET') && (
                  <button className="genie-chip" disabled={genieBusy} onClick={() => void send('allow over budget')}>
                    Review the higher total
                  </button>
                )}
                {last && e.actions?.includes('SHOW_ALTERNATIVES') && <button className="genie-chip" disabled={genieBusy} onClick={()=>void send('show alternatives')}>Show alternatives</button>}
                {e.order && (
                  <button
                    className="receipt"
                    onClick={() => {
                      close();
                      navigate('/orders/' + e.order);
                    }}
                  >
                    <CircleCheck size={15} /> {order ? STATUS_LABEL[order.status] : 'Order'} · {e.order} · Track
                  </button>
                )}
                <Trace steps={e.tools} mode={e.mode} />
              </div>
            </div>
          </article>
        );
      })}
      {snapshot?.review && !live && <CheckoutReview review={snapshot.review} />}
      {live && (
        <article className="exchange">
          <div className="bubble user">{displayTurn(live.sent)}</div>
          <div className="genie-reply">
            <img className="avatar" src={MASCOT.small} alt="" width={28} height={28} />
            <div className="reply-body" role="status">
              <Trace steps={live.steps} live />
              {live.answer ? <p>{live.answer}</p> : live.status && <p className="progress">{live.status}</p>}
            </div>
          </div>
        </article>
      )}
      {!live && snapshot?.busy && (
        <p className="progress" role="status">
          Finishing a request from another tab…
        </p>
      )}
    </div>
  );
}
