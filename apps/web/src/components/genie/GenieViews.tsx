import { useState, useEffect, useRef } from 'react';
import { ArrowLeft, Expand, RotateCcw, ShoppingBag, WifiOff, ShieldCheck, ChevronDown, MapPin, Clock3 } from 'lucide-react';
import { useApp } from '../../state/AppState.js';
import { allergenLabel, DIETS, rupees } from '../../services/format.js';
import { MASCOT } from '../../services/images.js';
import { navigate } from '../../services/router.js';
import { CloseButton, Sheet } from '../shared/Overlay.js';
import { DietMark, DishPhoto } from '../shared/bits.js';
import { AddControl } from '../dishes/AddControl.js';
import { Composer } from './Composer.js';
import { Conversation } from './Conversation.js';

function LiveBag() {
  const { cart, user, open, genieBusy, send, snapshot } = useApp();
  if (!user) return null;
  const limits = cart?.constraints;
  const active = limits
    ? [
        limits.diet && DIETS[limits.diet],
        ...limits.exclude_allergens.map((a) => 'No ' + allergenLabel(a).toLowerCase()),
        limits.max_total !== null && (limits.max_total_exclusive ? 'Under ' : 'Up to ') + rupees(limits.max_total),
        limits.max_eta_minutes !== null && 'Within ' + limits.max_eta_minutes + ' min',
      ].filter(Boolean)
    : [];
  return (
    <>
      <h3>
        <ShoppingBag size={18} /> Your bag <span>{cart?.item_count ?? 0}</span>
      </h3>
      {!cart ? (
        <p role="status">Loading your bag…</p>
      ) : cart.items.length ? (
        <>
          <div className="bag-venue">
            <strong>{cart.restaurant?.name}</strong>
            {cart.eta_minutes !== null && (
              <small>
                <Clock3 size={14} /> {cart.eta_minutes} min
              </small>
            )}
          </div>
          {cart.items.map((l) => (
            <div className="workspace-line" key={l.line_id}>
              <div className="bag-photo">
                <DishPhoto dishId={l.dish_id} name={l.name} decorative />
              </div>
              <span>
                <DietMark vegType={l.veg_type} />
                {l.name}
              </span>
              <AddControl
                lineId={l.line_id}
                dish={{ dish_id: l.dish_id, restaurant_id: cart.restaurant?.restaurant_id ?? '', name: l.name, eligible: true }}
                compact
              />
              <b>{rupees(l.line_total)}</b>
            </div>
          ))}
          <div className="row total">
            <span>Total</span>
            <b>{rupees(cart.total)}</b>
          </div>
          {cart.blocking_issues.map((b, i) => (
            <p key={i} className="note blocked">
              {b.message}
            </p>
          ))}
          {cart.warnings.map((w, i) => (
            <p key={i} className="note warn">
              {w}
            </p>
          ))}
          {!snapshot?.review && cart.checkout_eligible && (
            <button className="checkout-button" disabled={genieBusy} onClick={() => void send('preview')}>
              Review in chat
            </button>
          )}
          <button className="secondary-button" onClick={() => open({ kind: 'cart' })}>
            Open bag
          </button>
        </>
      ) : (
        <div className="empty-live-bag">
          <ShoppingBag size={28} />
          <strong>Ready when you are</strong>
          <span>Add a dish from the chat to see your total here.</span>
        </div>
      )}
      {active.length > 0 && (
        <section className="order-limits">
          <strong>Current bag limits</strong>
          <p>{active.join(' · ')}</p>
        </section>
      )}
      <section className="safety-box">
        <strong>
          <ShieldCheck size={17} /> Saved preferences
        </strong>
        <div>{[DIETS[user.profile.diet], ...user.profile.allergens.map((a) => 'No ' + allergenLabel(a).toLowerCase())].join(' · ')}</div>
        <div>{user.profile.budget === null ? 'No default budget' : rupees(user.profile.budget) + ' default budget'}</div>
        <div>
          <MapPin size={14} /> {user.address?.city}
        </div>
        <button className="text-link small" onClick={() => open({ kind: 'profile', section: 'preferences' })}>
          Edit preferences
        </button>
      </section>
    </>
  );
}

function Chat({ drawer = false, voice = false }: { drawer?: boolean; voice?: boolean }) {
  const { close, send, snapshot, genieBusy, offline, cart, user, live, confirm } = useApp();
  const [expanded, setExpanded] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (live) setExpanded(false);
  }, [live]);
  useEffect(() => {
    const viewport = window.visualViewport;
    const el = root.current?.closest<HTMLElement>(drawer ? '.modal-backdrop' : '.twiggy-app');
    if (!viewport || !el) return;
    function fit() {
      if (!viewport || !el) return;
      el.style.setProperty('--chat-height', viewport.scale === 1 ? viewport.height + 'px' : '100dvh');
      el.style.setProperty('--chat-top', viewport.scale === 1 ? viewport.offsetTop + 'px' : '0px');
    }
    fit();
    viewport.addEventListener('resize', fit);
    viewport.addEventListener('scroll', fit);
    return () => {
      viewport.removeEventListener('resize', fit);
      viewport.removeEventListener('scroll', fit);
      el.style.removeProperty('--chat-height');
      el.style.removeProperty('--chat-top');
    };
  }, [drawer]);
  return (
    <>
      <div className="genie-header" ref={root}>
        {!drawer && (
          <button className="chat-back" aria-label="Back to browsing" title="Back to browsing" onClick={() => navigate('/')}>
            <ArrowLeft size={18} />
          </button>
        )}
        <img src={MASCOT.small} alt="" width={36} height={36} />
        <div>
          <h2>Genie</h2>
          <small className={offline ? 'offline' : ''}>
            {offline ? (
              <>
                <WifiOff size={12} /> Reconnecting
              </>
            ) : (
              user?.address?.city
            )}
          </small>
        </div>
        <div className="genie-header-actions">
          <button
            aria-label="New conversation"
            title="New conversation"
            disabled={genieBusy || !snapshot?.history.length}
            onClick={async () => {
              if (
                await confirm({
                  title: 'Start a new conversation?',
                  body: 'This clears the conversation, draft and pending review. Your bag and preferences stay.',
                  confirm: 'Start fresh',
                  cancel: 'Keep chatting',
                })
              )
                void send('new conversation');
            }}
          >
            <RotateCcw size={17} />
          </button>
          {drawer && (
            <button
              aria-label="Open full Genie workspace"
              title="Expand"
              onClick={() => {
                close();
                navigate('/genie');
              }}
            >
              <Expand size={17} />
            </button>
          )}
        </div>
      </div>
      <button className="bag-peek" title="Bag and preferences" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
        <ShieldCheck size={16} />
        <span>
          {user && DIETS[user.profile.diet]}
          {user?.profile.allergens.length === 1
            ? ' · No ' + allergenLabel(user.profile.allergens[0]!).toLowerCase()
            : user?.profile.allergens.length
              ? ' · ' + user.profile.allergens.length + ' allergies'
              : ''}
        </span>
        <ShoppingBag size={15} />
        {cart?.item_count ? cart.item_count + ' · ' + rupees(cart.total) : 'Your bag'}
        <ChevronDown size={15} />
      </button>
      {expanded && (
        <aside className="inline-bag workspace-cart" aria-label="Live bag">
          <LiveBag />
        </aside>
      )}
      <Conversation compact={drawer} />
      <Composer startVoice={voice} />
    </>
  );
}

export function GenieDrawer({ voice }: { voice?: boolean }) {
  const { close } = useApp();
  return (
    <Sheet label="Genie" onClose={close} className="genie-drawer">
      <CloseButton onClick={close} label="Close Genie" />
      <Chat drawer voice={voice} />
    </Sheet>
  );
}

export function GenieWorkspace() {
  const { user } = useApp();
  if (!user) return null;
  return (
    <div className="genie-workspace page-width">
      <section className="workspace-chat">
        <Chat />
      </section>
      <aside className="workspace-cart desktop-bag" aria-label="Your bag">
        <LiveBag />
      </aside>
    </div>
  );
}
