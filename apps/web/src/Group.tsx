import { useEffect, useState, useRef } from 'react';
import { UsersRound, Lock, Link2, Plus, Minus, X, Copy, Check, ShoppingBag } from 'lucide-react';
import type { groupView } from '@twiggy/commerce';
export type Group = Awaited<ReturnType<typeof groupView>>;
export const invitation = new URLSearchParams(location.hash.slice(1)).get('join');
if (invitation) window.history.replaceState(null, '', location.pathname + location.search);
export function GroupPanel({
  group: g,
  close,
  review,
  act,
  token,
  discard,
}: {
  group: Group;
  close: () => void;
  review: () => void;
  act: (body: object) => Promise<string | undefined>;
  token: string | null;
  discard: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [pageSize, setPageSize] = useState(40);
  const [link, setLink] = useState(''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [filter, setFilter] = useState(''),
    [copied, copy] = useState(false);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  async function run(action: string, extra: object = {}) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const secret = await act({ action, id: g?.id, version: g?.version, ...extra });
      if (secret) {
        setLink(location.origin + '/#join=' + secret);
        copy(false);
      }
      if (['revoke', 'remove_member', 'leave', 'end'].includes(action)) setLink('');
      if (['join', 'create'].includes(action)) discard();
      if (['leave', 'end'].includes(action)) close();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const mine = g?.people.find((p) => p.self);
  const options =
    g?.options.filter((o) => (o.name + ' ' + o.restaurant).toLowerCase().includes(filter.toLowerCase().trim())) ?? [];
  const open = g && !g.locked && !g.status;
  return (
    <dialog className="party" aria-label="Group order" ref={dialog} onCancel={close}>
      <div className="row">
        <h2>
          <UsersRound /> Group order
        </h2>
        <button aria-label="Close group" onClick={close}>
          <X />
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
      <fieldset disabled={busy}>
        {!g ? (
          <>
            <p>
              Share one restaurant and one delivery to the host. We’ll check every dish against everyone’s diets and
              listed allergies. Each person can edit their own items. Only the host can order.
            </p>
            {token ? (
              <>
                <button className="primary" onClick={() => run('join', { token })}>
                  Join group
                </button>
                <button onClick={discard}>Dismiss invitation</button>
              </>
            ) : (
              <>
                <p>
                  Start with an empty cart. Friends will see your name, dishes and the shared budget. Your address stays
                  private.
                </p>
                <button className="primary" onClick={() => run('create')}>
                  Start group
                </button>
              </>
            )}
          </>
        ) : (
          <>
            <section className="partyTotal" aria-live="polite">
              <div className="row">
                <strong>
                  {g.status?.replaceAll('_', ' ') ?? (g.locked ? 'Locked for review' : 'Open for everyone')}
                </strong>
                <b>
                  ₹{g.total}
                  {g.budget !== null ? ' / ₹' + g.budget : ''}
                </b>
              </div>
              <small>
                {g.restaurant ?? 'First dish sets the restaurant'} · {g.people.length} at the table
              </small>
            </section>
            {g.blocked && !g.status && (
              <p role="alert">Some items no longer meet group limits. Resolve them before checkout.</p>
            )}
            {g.people.map((p) => (
              <section key={p.alias} className="guest">
                <div className="row">
                  <strong>
                    {p.name} {p.self ? '· You' : ''} {p.host ? '· Host' : ''}
                  </strong>
                  {g.host && !p.host && !g.status && (
                    <button
                      aria-label={'Remove member ' + p.name}
                      onClick={() => {
                        if (window.confirm('Remove this guest and their items, and revoke the invite link?'))
                          void run('remove_member', { alias: p.alias });
                      }}
                    >
                      Remove
                    </button>
                  )}
                  <b>₹{p.subtotal}</b>
                </div>
                {g.items
                  .filter((l) => l.alias === p.alias)
                  .map((l) => (
                    <div key={l.line_id} className="row portion">
                      <span>
                        {l.quantity} × {l.name}
                      </span>
                      {open && mine?.alias === l.alias && (
                        <div className="counter">
                          {[-1, 1].map((n) => (
                            <button
                              key={n}
                              aria-label={(n > 0 ? 'More ' : 'Less ') + l.name}
                              onClick={() => run('item', { item: { line_id: l.line_id, quantity: l.quantity + n } })}
                            >
                              {n > 0 ? <Plus /> : <Minus />}
                            </button>
                          ))}
                        </div>
                      )}
                      <b>₹{l.line_total}</b>
                    </div>
                  ))}
              </section>
            ))}
            {g.host && !g.status && (
              <div className="partyActions">
                {open ? (
                  <button className="primary" disabled={!g.items.length || g.blocked} onClick={() => run('lock')}>
                    <Lock /> Lock for review
                  </button>
                ) : (
                  <>
                    <button className="primary" onClick={review}>
                      <ShoppingBag /> Review ₹{g.total}
                    </button>
                    <button onClick={() => run('unlock')}>Unlock cart</button>
                  </>
                )}
                {open && (
                  <button onClick={() => run('invite')}>
                    <Link2 />
                    {g.expires ? 'Replace invite' : 'New invite'}
                  </button>
                )}
                {g.expires && <button onClick={() => run('revoke')}>Revoke link</button>}
              </div>
            )}
            {g.host && open && g.expires && link && (
              <div className="invite">
                <input aria-label="Invite link" readOnly value={link} onFocus={(e) => e.target.select()} />
                <button
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(link);
                      copy(true);
                    } catch {
                      setError('Select and copy the link manually.');
                    }
                  }}
                >
                  {copied ? <Check /> : <Copy />}
                  {copied ? 'Copied' : 'Copy link'}
                </button>
              </div>
            )}
            {g.host && open && g.expires && (
              <small>
                Invite expires at {new Date(g.expires).toLocaleTimeString()}. Replacing it disables the old link.
              </small>
            )}
            {open && (
              <>
                <h3>Choose a dish</h3>
                <small>Checked for everyone based on listed allergens. Cross-contact is possible.</small>
                <input
                  type="search"
                  placeholder="Find a dish or restaurant"
                  aria-label="Search group menu"
                  value={filter}
                  onChange={(e) => setFilter(e.target.value)}
                />
                <div className="partyMenu">
                  {options.slice(0, pageSize).map((d) => (
                    <button key={d.id} onClick={() => run('item', { item: { dish_id: d.id, quantity: 1 } })}>
                      <span>
                        {d.name}
                        <small>
                          {d.restaurant} · {d.diet} · {d.eta} min · Spice {d.spice}/5 ·{' '}
                          {d.allergens.join(', ') || 'No listed allergens'}
                        </small>
                      </span>
                      <b>₹{d.price}</b>
                      <Plus />
                    </button>
                  ))}
                  {options.length > pageSize && (
                    <button onClick={() => setPageSize(pageSize + 40)}>Show more dishes</button>
                  )}
                  {!options.length && <p>No matching items within group limits.</p>}
                </div>
              </>
            )}
            {!g.host && <p>Your personal chat and cart stay separate. The host handles checkout.</p>}
            <button
              className="endGroup"
              onClick={() => {
                if (
                  g.status ||
                  window.confirm(g.host ? 'End sharing and remove all guest items?' : 'Leave and remove your items?')
                )
                  void run(g.host ? 'end' : 'leave');
              }}
            >
              {g.host ? 'End group' : 'Leave group'}
            </button>
          </>
        )}
      </fieldset>
    </dialog>
  );
}
