import { useEffect, useState, type FormEvent } from 'react';
import { ChevronRight, KeyRound, LogOut } from 'lucide-react';
import { useApp, type User } from '../../state/AppState.js';
import { api } from '../../services/api.js';
import { navigate } from '../../services/router.js';
import { CloseButton, Sheet } from '../shared/Overlay.js';
import { Delivery, Food, address, usePreferences } from './Preferences.js';
export { AuthDialog } from './AuthDialog.js';

export function ProfilePanel({ section }: { section?: 'preferences' }) {
  const { user, close, updateUser, toast, snapshot, refresh, signOut, cart, confirm } = useApp();
  const p = usePreferences(user ?? undefined);
  const [remembering, setRemembering] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    if (section) document.getElementById('prefs-heading')?.scrollIntoView();
  }, [section]);
  useEffect(() => {
    if (error) document.getElementById('profile-error')?.focus();
  }, [error]);
  if (!user) return null;
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    const name = String(new FormData(e.currentTarget).get('name') ?? '').trim();
    const f = p.body;
    if (!name || p.issue) {
      setError(!name ? 'Enter your name.' : p.issue);
      return;
    }
    if (!cart) {
      setError('Wait for your bag to load before saving.');
      return;
    }
    if (cart.items.length && f.city !== user!.address?.city) {
      const ok = await confirm({
        title: `Deliver to ${f.city}?`,
        body: `Your bag has items from ${cart.restaurant?.name}. Delivery estimates will use the new address and any review must be done again.`,
        confirm: 'Save anyway',
      });
      if (!ok) return;
    }
    setBusy(true);
    setError('');
    try {
      const addressChanged = f.city !== user!.address?.city || (f.address_line || '') !== address(user!);
      const r = await api<{ user: User }>('me/profile', {
        method: 'PATCH',
        body: {
          name,
          diet: f.diet,
          allergens: f.allergens,
          budget: f.budget,
          ...(addressChanged ? { city: f.city, address_line: f.address_line || undefined } : {}),
        },
      });
      updateUser(r.user);
      toast('Preferences saved. Every dish is re-checked against them.', 'success');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Sheet label="Your profile" onClose={close} className="profile-panel" wide>
      <CloseButton onClick={close} label="Close profile" />
      <span className="panel-kicker">YOUR ACCOUNT</span>
      <h2>{user.name}</h2>
      <p className="muted small">
        {user.address?.line1}
        {user.address?.approximate ? ' · estimates use the city centre' : ''}
      </p>
      <section className="profile-section" aria-labelledby="prefs-heading">
        <h3 id="prefs-heading">Food preferences</h3>
        <form onSubmit={save} aria-busy={busy} onChange={() => setError('')}>
          <fieldset className="identity-fields" disabled={busy}>
            <label>
              Name
              <input name="name" defaultValue={user.name} required maxLength={100} />
            </label>
            <Delivery p={p} />
            <Food p={p} />
            {error && (
              <p id="profile-error" tabIndex={-1} role="alert" className="note blocked">
                {error}
              </p>
            )}
            <button className="checkout-button save-profile" disabled={busy}>
              {busy ? 'Saving…' : 'Save preferences'}
            </button>
          </fieldset>
        </form>
      </section>
      {snapshot && (
        <section className="profile-section">
          <h3>Preference memory</h3>
          <label className="check">
            <input
              type="checkbox"
              checked={snapshot.memory}
              disabled={remembering}
              onChange={async (e) => {
                const enabled = e.currentTarget.checked;
                if (
                  !enabled &&
                  !(await confirm({
                    title: 'Forget your usual?',
                    body: 'Genie will stop using your earlier orders for suggestions. Turning this back on only learns from orders delivered after that. Order records are kept.',
                    confirm: 'Turn off and forget',
                    tone: 'danger',
                  }))
                )
                  return;
                setRemembering(true);
                try {
                  await api('chat/memory', {
                    method: 'PATCH',
                    body: { enabled },
                  });
                  toast(enabled ? 'Genie will learn your usual from new deliveries' : 'Genie forgot your earlier orders', 'success');
                } catch (err) {
                  toast((err as Error).message, 'error');
                } finally {
                  await refresh().finally(() => setRemembering(false));
                }
              }}
            />
            Remember my usual from delivered orders
          </label>
          <small className="muted">
            Turning this off makes Genie forget earlier orders. If you turn it on again, it learns only from new deliveries. Order records are
            kept.
          </small>
        </section>
      )}
      <section className="profile-section">
        <button
          className="profile-link"
          onClick={() => {
            close();
            navigate('/connect');
          }}
        >
          <KeyRound size={16} />
          <span>
            <strong>MCP connection centre</strong>
            <small>Tokens and setup for Cursor, VS Code, Claude and other assistants</small>
          </span>
          <ChevronRight size={16} />
        </button>
      </section>
      <button className="text-link danger" onClick={() => void signOut()}>
        <LogOut size={14} /> Sign out
      </button>
    </Sheet>
  );
}
