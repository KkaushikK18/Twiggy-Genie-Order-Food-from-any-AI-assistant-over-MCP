import { useEffect, useRef, useState, useCallback } from 'react';
import { CircleCheck, CircleX, Clock3, Loader2, Plus, Star, Flame, Languages, Sparkles, ArrowDown, ArrowUpRight, History, Volume2, Square } from 'lucide-react';
import type { Exchange } from '@twiggy/contracts';
import { useApp, type Step } from '../../state/AppState.js';
import { allergenLabel, displayTurn, rupees, STATUS_LABEL, TOOL_LABEL } from '../../services/format.js';
import { MASCOT } from '../../services/images.js';
import { navigate } from '../../services/router.js';
import { CheckoutReview } from '../checkout/CheckoutReview.js';
import { DietMark, DishPhoto } from '../shared/bits.js';
import { genieControl } from './Composer.js';

function Trace({ steps, mode, live = false }: { steps: (Step | Exchange['tools'][number])[]; mode?: string; live?: boolean }) {
  const fallback = mode === 'Local fallback' && (
    <p className="fallback-note">Genie used local rules because Gemini didn’t return a usable result.</p>
  );
  if (!steps.length) return fallback || null;
  const rows = steps.map((s, i) => {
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
  });
  if (live) return <ol className="trace live">{rows}</ol>;
  return (
    <>
      {fallback}
      <details className="trace-details">
        <summary>
          How Genie helped · {mode ?? 'Local rules'} · {steps.length} {steps.length === 1 ? 'step' : 'steps'}
        </summary>
        <ol className="trace">{rows}</ol>
      </details>
    </>
  );
}

function Welcome({ compact }: { compact: boolean }) {
  const { user, snapshot, meal, genieBusy, setDraft, cart } = useApp();
  const first = user?.name.trim().split(/\s+/)[0];
  const cap = Math.min(300, user?.profile.budget ?? 300);
  const prompts = [
    { Icon: Flame, title: 'Something spicy', hint: 'Under ' + rupees(cap), ask: 'Show me something spicy under ' + rupees(cap) },
    { Icon: Clock3, title: 'In a hurry', hint: 'Within 25 minutes', ask: 'Show me options within 25 minutes' },
    { Icon: Sparkles, title: meal ? meal.meal + ' ideas' : 'Surprise me', hint: 'For right now', ask: 'What should I eat now?' },
    { Icon: Languages, title: 'Try Hinglish', hint: 'Kuch meetha', ask: 'Kuch meetha dikhao under ₹150' },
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
            Your usual · {snapshot.usual.name}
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

export function Conversation({ compact = false }: { compact?: boolean }) {
  const { snapshot, live, send, genieBusy, orders, close, speakingId, speak, silence } = useApp();
  const canSpeak = typeof window !== 'undefined' && !!window.speechSynthesis;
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
                  <p>{e.answer}</p>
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
                            <small>Allergens: {d.allergens.map(allergenLabel).join(', ') || 'none listed'}</small>
                          </div>
                          <b className="rupee">{rupees(d.price)}</b>
                          {last && (
                            <button
                              className="offer-add"
                              aria-label={'Add ' + d.name}
                              disabled={genieBusy}
                              onClick={() => void send('The ' + ['first', 'second', 'third', 'fourth'][k] + ' one')}
                            >
                              <Plus size={15} /> Add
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
                  {last && e.actions?.includes('SHOW_ALTERNATIVES') && (
                    <button className="genie-chip" disabled={genieBusy} onClick={() => void send('show alternatives')}>
                      Show alternatives
                    </button>
                  )}
                  {e.order && (
                    <button
                      className="receipt"
                      onClick={() => {
                        close();
                        navigate('/orders/' + e.order);
                      }}
                    >
                      <CircleCheck size={15} /> {order ? STATUS_LABEL[order.status] : 'Order'} · View order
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
                {live.fallback && <p className="fallback-note">Switching to local rules…</p>}
                <Trace steps={live.steps} live />
                {live.answer ? (
                  <>
                    <p>{live.answer}</p>
                    {speakingId === 'live' && (
                      <div className="reply-audio">
                        <button type="button" className="listen-button playing" aria-label="Stop reading reply" onClick={silence}>
                          <Square size={12} /> Speaking… Stop
                        </button>
                      </div>
                    )}
                  </>
                ) : (
                  live.status && <p className="progress">{live.status}</p>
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
