import { useMemo, useState } from 'react';
import { Check, Copy, Crown, Link2, Lock, Minus, Plus, Share2, ShoppingBag, Trash2, Unlock, UsersRound, X } from 'lucide-react';
import { useApp } from '../../state/AppState.js';
import { navigate } from '../../services/router.js';
import { rupees, STATUS_LABEL } from '../../services/format.js';
import { Sheet } from '../shared/Overlay.js';
import { DishPhoto, Spinner } from '../shared/bits.js';

const TINTS = ['#fde2e4', '#e9e3fb', '#dff3ea', '#fdf0d5', '#e2eefb', '#f8e1f0'];
const STAGES = ['Invite friends', 'Add dishes', 'Host reviews', 'Order placed'];

/**
 * Shared group cart, using the existing /api/group actions. The server enforces
 * host-only checkout, per-member line ownership, shared diet and allergen
 * policy, lock state and cart versions.
 */
export function GroupPanel() {
  const { group: g, snapshot, genieBusy, close, open, send, groupAct, token, discardToken, confirm, toast } = useApp();
  const [link, setLink] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState('');
  const [copied, setCopied] = useState(false);
  const [pageSize, setPageSize] = useState(24);

  async function run(action: string, extra: object = {}) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const secret = await groupAct({ action, id: g?.id, version: g?.version, ...extra });
      if (secret) {
        setLink(location.origin + '/#join=' + secret);
        setCopied(false);
      }
      if (['revoke', 'remove_member', 'leave', 'end'].includes(action)) setLink('');
      if (['join', 'create'].includes(action)) discardToken();
      if (['leave', 'end'].includes(action)) {
        toast(action === 'end' ? 'Group ended' : 'You left the group', 'info');
        close();
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const mine = g?.people.find((p) => p.self);
  const options = useMemo(
    () => g?.options.filter((o) => (o.name + ' ' + o.restaurant).toLowerCase().includes(filter.toLowerCase().trim())) ?? [],
    [g, filter],
  );
  const openCart = g && !g.locked && !g.status;
  // The group and chat snapshots arrive from separate reads during a lock.
  const reviewReady = g && !genieBusy && snapshot?.cart.cart_id === g.id && snapshot.cart.version === g.version;
  const stage = !g ? 0 : g.status ? 3 : g.locked ? 2 : g.items.length || g.people.length > 1 ? 1 : 0;
  const canShare = typeof navigator.share === 'function';
  const tint = (alias: string) => TINTS[(g?.people.findIndex((p) => p.alias === alias) ?? 0) % TINTS.length];

  return (
    <Sheet label="Group order" onClose={close} className="party" wide>
      <div className="party-head">
        <h2>
          <UsersRound size={20} /> Group order
        </h2>
        <button className="close-panel static" aria-label="Close group" onClick={close}>
          <X size={18} />
        </button>
      </div>
      {error && (
        <p role="alert" className="note blocked">
          {error}
        </p>
      )}
      <fieldset disabled={busy}>
        {!g ? (
          <div className="party-intro">
            <p>
              One restaurant, one delivery to the host. Every dish is checked against everyone’s saved diets and listed allergies. Each person edits only their
              own items, and only the host can place the order. There is no bill splitting.
            </p>
            {token ? (
              <div className="modal-actions left">
                <button className="primary-button" onClick={() => void run('join', { token })}>
                  Join group
                </button>
                <button className="secondary-button" onClick={discardToken}>
                  Dismiss invitation
                </button>
              </div>
            ) : (
              <>
                <p className="muted small">Start with an empty personal bag. Friends see your first name, dishes and the shared budget, never your address or allergies.</p>
                <button className="primary-button" onClick={() => void run('create')}>
                  Start group
                </button>
              </>
            )}
          </div>
        ) : (
          <>
            <section className="partyTotal" aria-live="polite">
              <div className="row">
                <strong>{g.status ? STATUS_LABEL[g.status] ?? g.status : g.locked ? 'Locked for review' : 'Open for everyone'}</strong>
                <b>
                  {rupees(g.total)}
                  {g.budget !== null ? ' / ' + rupees(g.budget) : ''}
                </b>
              </div>
              <small>
                {g.restaurant ?? 'The first dish sets the restaurant'} · {g.people.length} at the table
              </small>
            </section>
            {g.budget !== null && !g.status && (
              <progress className="party-budget" aria-label="Group budget used" max={g.budget} value={Math.min(g.total, g.budget)} />
            )}
            <ol className="party-steps" aria-label="Group order progress">
              {STAGES.map((s, i) => (
                <li key={s} className={i < stage ? 'done' : i === stage ? 'current' : ''} aria-current={i === stage ? 'step' : undefined}>
                  <span aria-hidden="true">{i < stage ? <Check size={11} /> : i + 1}</span>
                  {s}
                </li>
              ))}
            </ol>
            {g.status && (
              <div className="party-placed" role="status">
                <strong>{g.host ? 'Your group order is placed.' : 'The host placed the group order.'}</strong>
                <span>{g.host ? 'Track the delivery from your orders.' : 'The host can track the delivery. Your personal bag is unchanged.'}</span>
                {g.host && g.order_id && (
                  <button
                    className="primary-button small"
                    onClick={() => {
                      close();
                      navigate('/orders/' + g.order_id);
                    }}
                  >
                    Track group order
                  </button>
                )}
              </div>
            )}
            {g.blocked && !g.status && (
              <p role="alert" className="note blocked">
                Some items no longer meet the group’s food rules. Remove them before checkout.
              </p>
            )}
            <div className="party-people">
              {g.people.map((p) => (
                <section key={p.alias} className="guest">
                  <div className="row">
                    <span className="avatar-initial" style={{ background: tint(p.alias) }} aria-hidden="true">
                      {p.name[0]?.toUpperCase()}
                    </span>
                    <strong>
                      {p.name} {p.self ? '· You' : ''}
                      {p.host && (
                        <span className="pill">
                          <Crown size={11} /> Host
                        </span>
                      )}
                    </strong>
                    {g.host && !p.host && !g.status && (
                      <button
                        className="text-link danger small"
                        aria-label={'Remove member ' + p.name}
                        onClick={async () => {
                          if (await confirm({ title: `Remove ${p.name}?`, body: 'This removes their items and revokes the current invite link.', confirm: 'Remove', tone: 'danger' }))
                            void run('remove_member', { alias: p.alias });
                        }}
                      >
                        Remove
                      </button>
                    )}
                    <b>{rupees(p.subtotal)}</b>
                  </div>
                  {g.items
                    .filter((l) => l.alias === p.alias)
                    .map((l) => (
                      <div key={l.line_id} className="row portion">
                        <span>
                          {l.quantity} × {l.name}
                        </span>
                        {openCart && mine?.alias === l.alias && (
                          <div className="quantity-control compact">
                            {[-1, 1].map((n) => (
                              <button key={n} aria-label={(n > 0 ? 'More ' : 'Less ') + l.name} onClick={() => void run('item', { item: { line_id: l.line_id, quantity: l.quantity + n } })}>
                                {n > 0 ? <Plus size={13} /> : l.quantity === 1 ? <Trash2 size={12} /> : <Minus size={13} />}
                              </button>
                            ))}
                          </div>
                        )}
                        <b>{rupees(l.line_total)}</b>
                      </div>
                    ))}
                </section>
              ))}
            </div>
            {g.host && !g.status && (
              <div className="partyActions">
                {openCart ? (
                  <button className="primary" disabled={!g.items.length || g.blocked} onClick={() => void run('lock')}>
                    <Lock size={15} /> Lock for review
                  </button>
                ) : (
                  <>
                    <button
                      className="primary"
                      disabled={!reviewReady}
                      onClick={() => {
                        open({ kind: 'cart' });
                        void send('preview');
                      }}
                    >
                      <ShoppingBag size={15} /> {reviewReady ? 'Review ' + rupees(g.total) : 'Syncing bag...'}
                    </button>
                    <button onClick={() => void run('unlock')}>
                      <Unlock size={15} /> Unlock cart
                    </button>
                  </>
                )}
                {openCart && (
                  <button onClick={() => void run('invite')}>
                    <Link2 size={15} />
                    {g.expires ? 'Replace invite' : 'New invite'}
                  </button>
                )}
                {g.expires && <button onClick={() => void run('revoke')}>Revoke link</button>}
              </div>
            )}
            {g.host && openCart && g.expires && link && (
              <div className="invite">
                <input aria-label="Invite link" readOnly value={link} onFocus={(e) => e.target.select()} />
                <button
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(link);
                      setCopied(true);
                    } catch {
                      setError('Select and copy the link manually.');
                    }
                  }}
                >
                  {copied ? <Check size={14} /> : <Copy size={14} />}
                  {copied ? 'Copied' : 'Copy link'}
                </button>
                {canShare && (
                  <button
                    onClick={() =>
                      void navigator
                        .share({ title: 'Join my Twiggy group order', text: 'Add your dishes to our Twiggy bag.', url: link })
                        .catch((e: Error) => e.name !== 'AbortError' && setError('Sharing failed. Copy the link instead.'))
                    }
                  >
                    <Share2 size={14} /> Share
                  </button>
                )}
              </div>
            )}
            {g.host && openCart && g.expires && (
              <small className="muted">Invite expires at {new Date(g.expires).toLocaleTimeString()}. Replacing it disables the old link.</small>
            )}
            {openCart && (
              <>
                <h3>Add a dish</h3>
                <small className="muted">Checked for everyone at the table, based on listed allergens. Cross-contact is possible.</small>
                <input type="search" className="party-search" placeholder="Find a dish or restaurant" aria-label="Search group menu" value={filter} onChange={(e) => setFilter(e.target.value)} />
                <div className="partyMenu">
                  {!g.options.length && busy && <Spinner />}
                  {options.slice(0, pageSize).map((d) => (
                    <button key={d.id} onClick={() => void run('item', { item: { dish_id: d.id, quantity: 1 } })}>
                      <span className="party-thumb">
                        <DishPhoto dishId={d.id} name={d.name} decorative />
                      </span>
                      <span>
                        {d.name}
                        <small>
                          {d.restaurant} · {d.diet} · {d.eta} min · Spice {d.spice}/5 · {d.allergens.join(', ') || 'No listed allergens'}
                        </small>
                      </span>
                      <b>{rupees(d.price)}</b>
                      <Plus size={15} />
                    </button>
                  ))}
                  {options.length > pageSize && (
                    <button className="show-more" onClick={() => setPageSize(pageSize + 24)}>
                      Show more dishes
                    </button>
                  )}
                  {!options.length && <p className="muted small">No matching dishes within the group’s food rules.</p>}
                </div>
              </>
            )}
            {!g.host && <p className="muted small">Your personal chat and bag stay separate. The host handles checkout.</p>}
            <button
              className="endGroup"
              onClick={async () => {
                if (
                  g.status ||
                  (await confirm({
                    title: g.host ? 'End this group?' : 'Leave this group?',
                    body: g.host ? 'Sharing stops and all guest items are removed.' : 'Your items are removed from the shared bag.',
                    confirm: g.host ? 'End group' : 'Leave group',
                    tone: 'danger',
                  }))
                )
                  void run(g.host ? 'end' : 'leave');
              }}
            >
              {g.host ? 'End group' : 'Leave group'}
            </button>
          </>
        )}
      </fieldset>
    </Sheet>
  );
}
