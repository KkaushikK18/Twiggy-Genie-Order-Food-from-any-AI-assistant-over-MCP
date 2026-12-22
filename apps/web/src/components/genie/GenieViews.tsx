import { ArrowLeft, Expand, RotateCcw, ShoppingBag, Wifi, WifiOff } from 'lucide-react';
import { useApp } from '../../state/AppState.js';
import { allergenLabel, DIETS, rupees } from '../../services/format.js';
import { MASCOT } from '../../services/images.js';
import { navigate } from '../../services/router.js';
import { CloseButton, Sheet } from '../shared/Overlay.js';
import { DietMark } from '../shared/bits.js';
import { AddControl } from '../dishes/AddControl.js';
import { Composer } from './Composer.js';
import { Conversation } from './Conversation.js';

function GenieHeader({ inDrawer }: { inDrawer: boolean }) {
  const { close, send, snapshot, genieBusy, offline } = useApp();
  return (
    <div className="genie-header">
      <img src={MASCOT.small} alt="" width={36} height={36} />
      <div>
        <h2>Genie</h2>
        <small className={offline ? 'offline' : ''}>
          {offline ? <WifiOff size={11} /> : <Wifi size={11} />} {offline ? 'Reconnecting · checking every 15 s' : 'Your Twiggy food sidekick'}
        </small>
      </div>
      <div className="genie-header-actions">
        <button
          aria-label="New conversation"
          title="New conversation"
          disabled={genieBusy || !snapshot?.history.length}
          onClick={() => void send('new conversation')}
        >
          <RotateCcw size={16} />
        </button>
        {inDrawer && (
          <button
            aria-label="Open full Genie workspace"
            title="Expand"
            onClick={() => {
              close();
              navigate('/genie');
            }}
          >
            <Expand size={16} />
          </button>
        )}
      </div>
    </div>
  );
}

export function GenieDrawer({ voice }: { voice?: boolean }) {
  const { close } = useApp();
  return (
    <Sheet label="Genie" onClose={close} className="genie-drawer">
      <CloseButton onClick={close} label="Close Genie" />
      <GenieHeader inDrawer />
      <Conversation compact />
      <Composer startVoice={voice} />
    </Sheet>
  );
}

export function GenieWorkspace() {
  const { cart, open, user } = useApp();
  if (!user) return null;
  return (
    <div className="genie-workspace page-width">
      <section className="workspace-chat">
        <button className="back-link" onClick={() => navigate('/')}>
          <ArrowLeft size={16} /> Back to browsing
        </button>
        <GenieHeader inDrawer={false} />
        <Conversation />
        <Composer />
      </section>
      <aside className="workspace-cart" aria-label="Your bag">
        <h3>
          <ShoppingBag size={16} /> Your bag <span>{cart?.item_count ?? 0}</span>
        </h3>
        {cart?.items.length ? (
          <>
            <p className="cart-restaurant">{cart.restaurant?.name}</p>
            {cart.items.map((l) => (
              <div className="workspace-line" key={l.line_id}>
                <span>
                  <DietMark vegType={l.veg_type} /> {l.name}
                </span>
                <AddControl lineId={l.line_id} dish={{ dish_id: l.dish_id, restaurant_id: cart.restaurant?.restaurant_id ?? '', name: l.name, eligible: true }} compact />
                <b>{rupees(l.line_total)}</b>
              </div>
            ))}
            <div className="row total">
              <span>Total</span>
              <b>{rupees(cart.total)}</b>
            </div>
            {cart.blocking_issues.map((b) => (
              <p key={b.message} className="note blocked">
                {b.message}
              </p>
            ))}
            <button className="checkout-button" onClick={() => open({ kind: 'cart' })}>
              Open bag
            </button>
          </>
        ) : (
          <p className="muted small">Dishes you or Genie add appear here.</p>
        )}
        <div className="safety-box">
          <strong>Always applied</strong>
          <small>
            {[DIETS[user.profile.diet], ...user.profile.allergens.map((a) => 'No ' + allergenLabel(a).toLowerCase())].join(' · ')}
          </small>
          <button className="text-link small" onClick={() => open({ kind: 'profile', section: 'preferences' })}>
            Edit preferences
          </button>
        </div>
      </aside>
    </div>
  );
}
