import { useEffect, useRef, useState, useCallback } from 'react';
import { CircleCheck, CircleX, Clock3, Loader2, Plus, Star, Flame, Languages, Sparkles, ArrowDown, ArrowUpRight, History, Volume2, Square, ArrowRight, Check } from 'lucide-react';
import type { Exchange } from '@twiggy/contracts';
import { useApp, type OrderRow, type Step } from '../../state/AppState.js';
import { allergenLabel, displayTurn, rupees, STATUS_LABEL, TOOL_LABEL } from '../../services/format.js';
import { MASCOT } from '../../services/images.js';
import { navigate } from '../../services/router.js';
import { CheckoutReview } from '../checkout/CheckoutReview.js';
import { DietMark, DishPhoto } from '../shared/bits.js';
import { genieControl } from './Composer.js';
import { RichText } from './Markdown.js';

const LIVE_LABEL: Record<string, string> = {
  search_restaurants: 'Finding the best dishes',
  get_menu: 'Looking through the menu',
  add_to_cart: 'Updating your bag',
  view_cart: 'Checking your bag',
  preview_order: 'Preparing your order review',
  place_order: 'Placing your order',
  track_order: 'Checking your order status',
  cancel_order: 'Updating your order',
};

function TraceRows({ steps }: { steps: (Step | Exchange['tools'][number])[] }) {
  return (
    <ol className="trace">
      {steps.map((s, i) => {
        const state = 'state' in s ? s.state : s.code ? 'failed' : 'done';
        return (
          <li key={i} className={`trace-step ${state}`}>
            {state === 'running' ? <Loader2 size={13} className="spin" /> : state === 'failed' ? <CircleX size={13} /> : <CircleCheck size={13} />}
            <span>{TOOL_LABEL[s.name] ?? s.name}</span>
            <code>{s.name}</code>
            <span className="step-status">{state === 'done' ? 'Done' : state === 'failed' ? 'Failed' : 'Running'}</span>
            <small>
              {s.ms !== undefined ? `${s.ms} ms` : ''}
              {s.count !== undefined ? ` · ${s.count} results` : ''}
              {s.code ? ` · ${s.code}` : ''}
            </small>
          </li>
        );
      })}
    </ol>
  );
}

function LiveThinking({ status, steps }: { status: string; steps: Step[] }) {
  const running = [...steps].reverse().find((s) => s.state === 'running');
  const label = running
    ? `${LIVE_LABEL[running.name] ?? TOOL_LABEL[running.name] ?? 'Working on it'}…`
    : status || (steps.length ? 'Putting together your reply…' : 'Thinking…');

  return (
    <div className="genie-thinking">
      <div className="thinking-pill">
        <span className="thinking-dots" aria-hidden="true">
          <i />
          <i />
          <i />
        </span>
        <span className="thinking-label">{label}</span>
        {steps.length > 0 && (
          <span className="thinking-count">
            {steps.length} {steps.length === 1 ? 'step' : 'steps'}
          </span>
        )}
      </div>
      {steps.length > 0 && (
        <details className="trace-details live-details">
          <summary>View live steps</summary>
          <TraceRows steps={steps} />
        </details>
      )}
    </div>
  );
}

function Trace({ steps, mode }: { steps: (Step | Exchange['tools'][number])[]; mode?: string }) {
  const fallback = mode === 'Local fallback' && (
    <p className="fallback-note">Genie used local rules because Gemini didn’t return a usable result.</p>
  );
  if (!steps.length) return fallback || null;
  return (
    <>
      {fallback}
      <details className="trace-details">
        <summary>
          How Genie helped · {mode ?? 'Local rules'} · {steps.length} {steps.length === 1 ? 'step' : 'steps'}
        </summary>
        <TraceRows steps={steps} />
      </details>
    </>
  );
}

function Welcome({ compact }: { compact: boolean }) {
  const { user, snapshot, meal, genieBusy, setDraft, cart } = useApp();
  const first = user?.name.trim().split(/\s+/)[0];
  const cap = Math.min(300, user?.profile.budget ?? 300);
  const hasDesserts = ['Bengaluru', 'Delhi', 'Pune'].includes(user?.address?.city ?? '');
  const prompts = [
    { Icon: Flame, title: 'Something spicy', hint: 'Under ' + rupees(cap), ask: 'Show me something spicy under ' + rupees(cap) },
    { Icon: Clock3, title: 'In a hurry', hint: 'Within 25 minutes', ask: 'Show me options within 25 minutes' },
    { Icon: Sparkles, title: meal ? meal.meal + ' ideas' : 'Surprise me', hint: 'For right now', ask: 'What should I eat now?' },
    hasDesserts
      ? { Icon: Languages, title: 'Try Hinglish', hint: 'Kuch meetha', ask: 'Kuch meetha dikhao under ₹150' }
      : { Icon: Languages, title: 'Try Hinglish', hint: 'Kuch teekha', ask: 'Kuch teekha dikhao under ' + rupees(cap) },
  ];
  function suggest(text: string) {
    setDraft(text);
    const input = genieControl<HTMLTextAreaElement>('drawer', 'input') ?? genieControl<HTMLTextAreaElement>('workspace', 'input');
    input?.focus();
  }
  return (
    <div className={compact ? 'genie-welcome compact' : 'genie-welcome'}>
      <img src={MASCOT.large} alt="" width={124} height={124} />
      <h2>{first ? 'Hi ' + first + ', what sounds good?' : 'What sounds good?'}</h2>
      <p>Tell me what you’re craving in English or Hinglish. I’ll check the menu against your preferences.</p>
      <div className="prompt-grid">
        {prompts.map(({ Icon, title, hint, ask }) => (
          <button key={title} disabled={genieBusy} onClick={() => suggest(ask)}>
            <Icon size={20} />
            <span>
              {title}
              <small>{hint}</small>
            </span>
            <ArrowUpRight size={15} />
          </button>
        ))}
        {snapshot?.usual && snapshot.memory && (
          <button className="usual" disabled={genieBusy} onClick={() => suggest('my usual')}>
            <History size={18} />
            Your usual {snapshot.usual.name}
            {snapshot.usual.restaurant_name ? ' from ' + snapshot.usual.restaurant_name : ''}?
          </button>
        )}
        {cart?.item_count ? (
          <button className="usual" disabled={genieBusy} onClick={() => suggest('preview')}>
            Review my bag · {rupees(cart.total)}
          </button>
        ) : null}
      </div>
    </div>
  );
}

const ORDER_STEPS = [
  { key: 'PLACED', label: 'Placed', caption: 'Order sent to the kitchen' },
  { key: 'ACCEPTED', label: 'Accepted', caption: 'Restaurant accepted your order' },
  { key: 'PREPARING', label: 'Preparing', caption: 'Freshly cooking your meal' },
  { key: 'OUT_FOR_DELIVERY', label: 'On the way', caption: 'Rider is headed to you' },
  { key: 'DELIVERED', label: 'Delivered', caption: 'Delivered. Enjoy your meal!' },
] as const;

function ChatOrderCard({ orderId, order, offline, onOpen }: { orderId: string; order?: OrderRow; offline: boolean; onOpen: () => void }) {
  const status = order?.status ?? 'PLACED';
  const cancelled = status === 'CANCELLED';
  const delivered = status === 'DELIVERED';
  const activeIdx = ORDER_STEPS.findIndex((s) => s.key === status);
  const currentIdx = activeIdx >= 0 ? activeIdx : 0;
  const pct = (currentIdx / (ORDER_STEPS.length - 1)) * 100;
  const currentMeta = cancelled
    ? { label: STATUS_LABEL.CANCELLED, caption: 'This order was cancelled' }
    : { label: STATUS_LABEL[status] ?? ORDER_STEPS[currentIdx].label, caption: ORDER_STEPS[currentIdx].caption };
  return (
    <div
      className={`chat-order-card ${cancelled ? 'is-cancelled' : delivered ? 'is-delivered' : 'is-live'}`}
      role="group"
      aria-label={`Order status: ${currentMeta.label}`}
    >
      <div className="chat-order-head">
        <div className="chat-order-title">
          <span className="chat-order-icon" aria-hidden="true">
            {cancelled ? <CircleX size={16} /> : delivered ? <CircleCheck size={16} /> : <Check size={14} strokeWidth={3} />}
          </span>
          <div>
            <strong>{order?.restaurant.name ?? 'Order placed'}</strong>
            <small>
              {currentMeta.caption}
              {order ? ' · ' + rupees(order.total) : ''}
            </small>
          </div>
        </div>
        {!cancelled && !delivered && (
          <span className={offline ? 'live-pill offline' : 'live-pill'}>
            <i aria-hidden="true" />
            {offline ? 'Updating' : 'Live'}
          </span>
        )}
        {delivered && <span className="chat-order-badge ok">Delivered</span>}
        {cancelled && <span className="chat-order-badge cancelled">Cancelled</span>}
      </div>

      {!cancelled && (
        <div className="chat-order-track" aria-label="Order progress">
          <div className="chat-order-bar" aria-hidden="true">
            <span className="chat-order-fill" style={{ width: `${pct}%` }} />
          </div>
          <ol className="chat-order-steps">
            {ORDER_STEPS.map((step, i) => {
              const done = delivered || i < currentIdx;
              const current = !delivered && i === currentIdx;
              return (
                <li key={step.key} className={done ? 'done' : current ? 'current' : ''} aria-current={current ? 'step' : undefined}>
                  <span className="chat-step-dot" aria-hidden="true">
                    {done && <Check size={9} strokeWidth={3.5} />}
                  </span>
                  <span className="chat-step-label">{step.label}</span>
                </li>
              );
            })}
          </ol>
        </div>
      )}

      <div className="chat-order-foot">
        <code>{orderId}</code>
        <button type="button" className="chat-order-link" onClick={onOpen}>
          View order <ArrowRight size={13} />
        </button>
      </div>
    </div>
  );
}

export function Conversation({ compact = false }: { compact?: boolean }) {
  const { snapshot, live, send, genieBusy, orders, offline, close, speakingId, speak, silence, meal } = useApp();
  const canSpeak = typeof window !== 'undefined' && (!!window.speechSynthesis || meal?.tts === true);
  const feed = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  const [away, setAway] = useState(false);
  const lastId = snapshot?.history.at(-1)?.id;
  // Keep a long review anchored at its first line until the user scrolls.
  const align = useCallback(() => {
    const el = feed.current;
    if (!el || !el.clientHeight) return;
    const review = el.querySelector<HTMLElement>('.review');
    const start = review ? review.getBoundingClientRect().top - el.getBoundingClientRect().top + el.scrollTop - 10 : el.scrollHeight;
    el.scrollTop = Math.max(0, start);
    setAway(false);
  }, []);
  // A new quote or second approval must start at the item list, even after a long streamed turn.
  const quoteKey = !live && snapshot?.review ? snapshot.review.expires_at + String(snapshot.review.second) : '';
  useEffect(() => {
    if (!quoteKey) return;
    follow.current = true;
    align();
  }, [quoteKey, align]);
  const jump = useCallback(() => {
    const el = feed.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
      follow.current = true;
      setAway(false);
    }
  }, []);
  useEffect(() => {
    if (!lastId) return;
    const observer = new ResizeObserver(() => {
      if (follow.current || quoteKey) align();
    });
    observer.observe(feed.current!);
    return () => observer.disconnect();
  }, [lastId, align, quoteKey]);
  useEffect(() => {
    if (live?.sent) jump();
  }, [live?.sent, jump]);
  const history = snapshot?.history ?? [];
  useEffect(() => {
    const el = feed.current;
    if (el && follow.current && (lastId || live)) align();
  }, [lastId, live?.answer, live?.steps, snapshot?.review?.expires_at, align]);

  return (
    <div className="chat-scroll">
      <div
        className="feed"
        onScroll={(e) => {
          const el = e.currentTarget;
          const review = el.querySelector<HTMLElement>('.review');
          const offset = review ? review.getBoundingClientRect().top - el.getBoundingClientRect().top : Infinity;
          follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80 || Math.abs(offset - 10) < 2;
          setAway(!follow.current && offset > el.clientHeight);
        }}
        ref={feed}
        role="log"
        aria-label="Conversation with Genie"
        aria-live="polite"
      >
        {!snapshot && <p role="status">Loading your conversation…</p>}
        {snapshot && !history.length && !live && <Welcome compact={compact} />}
        {history.map((e, n) => {
          const last = n === history.length - 1 && !live;
          const order = e.order ? orders.find((o) => o.order_id === e.order) : undefined;
          return (
            <article key={e.id} className="exchange">
              <div className="bubble user">{displayTurn(e.text)}</div>
              <div className="genie-reply">
                <img className="avatar" src={MASCOT.small} alt="" width={28} height={28} />
                <div className="reply-body">
                  <RichText text={e.answer} />
                  {canSpeak && e.answer && (
                    <div className="reply-audio">
                      <button
                        type="button"
                        className={speakingId === e.id ? 'listen-button playing' : 'listen-button'}
                        aria-label={speakingId === e.id ? 'Stop reading reply' : 'Listen to reply'}
                        aria-pressed={speakingId === e.id}
                        onClick={() => (speakingId === e.id ? silence() : speak(e.answer, e.id))}
                      >
                        {speakingId === e.id ? <Square size={12} /> : <Volume2 size={13} />}
                        {speakingId === e.id ? 'Stop' : 'Listen'}
                      </button>
                    </div>
                  )}
                  {e.options && e.options.length > 0 && (
                    <ol className="offer-list" aria-label="Suggested dishes">
                      {e.options.map((d, k) => (
                        <li className="offer" key={d.dish_id}>
                          <span className="offer-photo">
                            {e.options!.length > 1 && (
                              <span className="offer-index" aria-hidden="true">
                                {k + 1}
                              </span>
                            )}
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
                            <small>Allergens: {d.allergens.map(allergenLabel).join(', ') || 'none listed'}</small>
                          </div>
                          <b className="rupee">{rupees(d.price)}</b>
                          {last && (
                            <button
                              className="offer-add"
                              aria-label={'Add ' + d.name}
                              disabled={genieBusy}
                              onClick={() =>
                                void send('The ' + (['first', 'second', 'third', 'fourth', 'fifth', 'sixth'][k] ?? String(k + 1)) + ' one')
                              }
                            >
                              <Plus size={15} /> Add
                            </button>
                          )}
                        </li>
                      ))}
                    </ol>
                  )}
                  {last && e.actions?.includes('ALLOW_OVER_BUDGET') && (
                    <button className="genie-chip" disabled={genieBusy} onClick={() => void send('allow over budget')}>
                      Review the higher total
                    </button>
                  )}
                  {last && e.actions?.includes('SHOW_ALTERNATIVES') && (
                    <button className="genie-chip" disabled={genieBusy} onClick={() => void send('show alternatives')}>
                      Show alternatives
                    </button>
                  )}
                  {e.order && (
                    <ChatOrderCard
                      orderId={e.order}
                      order={order}
                      offline={offline}
                      onOpen={() => {
                        close();
                        navigate('/orders/' + e.order);
                      }}
                    />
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
            <div className={live.answer ? 'genie-reply' : 'genie-reply thinking'}>
              <img className="avatar" src={MASCOT.small} alt="" width={28} height={28} />
              <div className="reply-body" role="status">
                {live.fallback && <p className="fallback-note">Switching to local rules…</p>}
                {live.answer ? (
                  <>
                    <RichText text={live.answer} />
                    {speakingId === 'live' && (
                      <div className="reply-audio">
                        <button type="button" className="listen-button playing" aria-label="Stop reading reply" onClick={silence}>
                          <Square size={12} /> Speaking… Stop
                        </button>
                      </div>
                    )}
                    {live.steps.length > 0 && (
                      <details className="trace-details live-details">
                        <summary>View live steps · {live.steps.length}</summary>
                        <TraceRows steps={live.steps} />
                      </details>
                    )}
                  </>
                ) : (
                  <LiveThinking status={live.status} steps={live.steps} />
                )}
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
      {away && !!history.length && (
        <button className="jump-latest" onClick={jump}>
          <ArrowDown size={15} />
          Latest
        </button>
      )}
    </div>
  );
}
