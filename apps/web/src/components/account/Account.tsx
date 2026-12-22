import { useEffect, useState, type FormEvent } from 'react';
import { Check, Copy, KeyRound, LogOut, Trash2 } from 'lucide-react';
import { useApp, type User } from '../../state/AppState.js';
import { api } from '../../services/api.js';
import { ALLERGEN_OPTIONS, allergenLabel, CITIES, DIETS } from '../../services/format.js';
import { MASCOT } from '../../services/images.js';
import { CloseButton, Modal, Sheet } from '../shared/Overlay.js';
import { Spinner } from '../shared/bits.js';

function AllergenField({ initial }: { initial: string[] }) {
  const known = new Set(ALLERGEN_OPTIONS.map((a) => a.id));
  const others = initial.filter((a) => !known.has(a)).map((a) => a.replace(/^other:/, ''));
  return (
    <fieldset className="check-grid">
      <legend>Allergies (we never offer dishes that list these)</legend>
      {ALLERGEN_OPTIONS.map((a) => (
        <label key={a.id} className="check">
          <input type="checkbox" name="allergen" value={a.id} defaultChecked={initial.includes(a.id)} />
          {a.label}
        </label>
      ))}
      <label className="wide">
        Other allergies, comma separated
        <input name="other_allergens" defaultValue={others.join(', ')} placeholder="e.g. mustard" maxLength={200} />
      </label>
    </fieldset>
  );
}

function readAllergens(form: FormData): string[] {
  const picked = form.getAll('allergen').map(String);
  const other = String(form.get('other_allergens') ?? '')
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean);
  return [...picked, ...other];
}

function ProfileFields({ user }: { user?: User | null }) {
  return (
    <>
      <div className="pair">
        <label>
          Delivery city
          <select name="city" defaultValue={user?.address?.city ?? 'Bengaluru'}>
            {CITIES.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </label>
        <label>
          Diet
          <select name="diet" defaultValue={user?.profile.diet ?? 'veg'}>
            {Object.entries(DIETS).map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
        </label>
      </div>
      <label>
        Address line (optional)
        <input
          name="address_line"
          maxLength={200}
          defaultValue={user?.address?.line1.includes('(city centre)') ? '' : user?.address?.line1}
          placeholder="Leave empty to use the city centre for delivery estimates"
        />
      </label>
      <AllergenField initial={user?.profile.allergens ?? []} />
      <label>
        Default budget per order (₹, optional)
        <input min="1" type="number" name="budget" defaultValue={user ? (user.profile.budget ?? '') : 500} placeholder="No limit" />
      </label>
    </>
  );
}

export function AuthDialog({ mode: initial }: { mode: 'login' | 'signup' }) {
  const { signedIn, close, token } = useApp();
  const [mode, setMode] = useState(initial);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const login = mode === 'login';
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError('');
    const form = new FormData(e.currentTarget);
    const f = Object.fromEntries(form) as Record<string, string>;
    try {
      const body = login
        ? { email: f.email, password: f.password }
        : {
            name: f.name,
            email: f.email,
            password: f.password,
            city: f.city,
            diet: f.diet,
            address_line: f.address_line || undefined,
            budget: f.budget ? Number(f.budget) : null,
            allergens: readAllergens(form),
          };
      const r = await api<{ user: User }>(login ? 'auth/login' : 'auth/signup', { body });
      signedIn(r.user);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal label="Account" onClose={close} className="auth-modal">
      <CloseButton onClick={close} label="Close" />
      <div className="auth-head">
        <img src={MASCOT.medium} alt="" width={64} height={64} />
        <div>
          <span className="wordmark small">
            twiggy<span>.</span>
          </span>
          <h2>{login ? 'Welcome back' : 'Make it yours'}</h2>
          <p>{token ? 'Sign in to join the group order you were invited to.' : login ? 'Sign in to return to your bag.' : 'Genie checks every dish against these preferences.'}</p>
        </div>
      </div>
      <form onSubmit={submit} className="form-grid">
        {!login && (
          <label>
            Your name
            <input name="name" placeholder="First name" required maxLength={100} autoComplete="given-name" />
          </label>
        )}
        <label>
          Email
          <input type="email" name="email" required autoComplete="email" data-autofocus />
        </label>
        <label>
          Password
          <input type="password" name="password" minLength={8} placeholder="8 or more characters" required autoComplete={login ? 'current-password' : 'new-password'} />
        </label>
        {!login && <ProfileFields />}
        {!login && <small className="muted">Chat messages and dish names are processed by Google Gemini when available. Keep sensitive details out of chat.</small>}
        {error && (
          <p role="alert" className="note blocked">
            {error}
          </p>
        )}
        <button disabled={busy} className="checkout-button">
          {busy ? <Spinner label="Working" /> : null}
          {busy ? 'Working…' : login ? 'Sign in' : 'Create account'}
        </button>
      </form>
      <button
        className="text-link"
        onClick={() => {
          setError('');
          setMode(login ? 'signup' : 'login');
        }}
      >
        {login ? 'New here? Create an account' : 'Already registered? Sign in'}
      </button>
    </Modal>
  );
}

type Token = { id: string; label: string; expiresAt: string; revokedAt: string | null; lastUsedAt: string | null; createdAt: string };

function McpTokens() {
  const { toast, confirm } = useApp();
  const [tokens, setTokens] = useState<Token[] | null>(null);
  const [fresh, setFresh] = useState('');
  const [copied, setCopied] = useState(false);
  const load = () =>
    api<{ tokens: Token[] }>('tokens')
      .then((r) => setTokens(r.tokens.filter((t) => !t.revokedAt && t.label !== 'genie-turn' && new Date(t.expiresAt) > new Date())))
      .catch((e) => toast((e as Error).message, 'error'));
  useEffect(() => {
    void load();
  }, []);
  return (
    <section className="profile-section" aria-labelledby="mcp-heading">
      <h3 id="mcp-heading">
        <KeyRound size={16} /> MCP connection
      </h3>
      <p className="muted small">
        Connect Claude, Cursor or MCP Inspector to <code>{location.origin}/mcp</code> with a bearer token. Tokens act as you and expire in 30 days. They are shown once.
      </p>
      {fresh && (
        <div className="invite">
          <input aria-label="New MCP token" readOnly value={fresh} onFocus={(e) => e.target.select()} />
          <button
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(fresh);
                setCopied(true);
              } catch {
                toast('Select and copy the token manually.', 'error');
              }
            }}
          >
            {copied ? <Check size={14} /> : <Copy size={14} />} {copied ? 'Copied' : 'Copy'}
          </button>
        </div>
      )}
      <button
        className="secondary-button"
        onClick={async () => {
          try {
            const r = await api<{ token: string }>('tokens', { body: { label: 'MCP client' } });
            setFresh(r.token);
            setCopied(false);
            void load();
          } catch (e) {
            toast((e as Error).message, 'error');
          }
        }}
      >
        Create token
      </button>
      {tokens && tokens.length > 0 && (
        <ul className="token-list">
          {tokens.map((t) => (
            <li key={t.id}>
              <span>
                {t.label}
                <small>
                  Created {new Date(t.createdAt).toLocaleDateString('en-IN')} · {t.lastUsedAt ? 'used ' + new Date(t.lastUsedAt).toLocaleDateString('en-IN') : 'never used'}
                </small>
              </span>
              <button
                className="text-link danger small"
                aria-label={`Revoke ${t.label}`}
                onClick={async () => {
                  if (!(await confirm({ title: 'Revoke this token?', body: 'Clients using it lose access immediately.', confirm: 'Revoke', tone: 'danger' }))) return;
                  await api('tokens/' + t.id, { method: 'DELETE' }).catch((e) => toast((e as Error).message, 'error'));
                  setFresh('');
                  void load();
                }}
              >
                <Trash2 size={13} /> Revoke
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function ProfilePanel({ section }: { section?: 'preferences' | 'mcp' }) {
  const { user, close, updateUser, toast, snapshot, refresh, signOut, cart, confirm } = useApp();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    if (section) document.getElementById(section === 'mcp' ? 'mcp-heading' : 'prefs-heading')?.scrollIntoView();
  }, [section]);
  if (!user) return null;
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const f = Object.fromEntries(form) as Record<string, string>;
    if(!cart){setError('Wait for your bag to load before saving.');return;}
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
      const addressChanged = f.city !== user!.address?.city || (f.address_line || '') !== (user!.address?.line1.includes('(city centre)') ? '' : user!.address?.line1);
      const r = await api<{ user: User }>('me/profile', {
        method: 'PATCH',
        body: {
          name: f.name,
          diet: f.diet,
          allergens: readAllergens(form),
          budget: f.budget ? Number(f.budget) : null,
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
        <form onSubmit={save} className="form-grid" key={JSON.stringify(user)}>
          <label>
            Name
            <input name="name" defaultValue={user.name} required maxLength={100} />
          </label>
          <ProfileFields user={user} />
          {user.profile.allergens.length > 0 && <small className="muted">Saved: {user.profile.allergens.map(allergenLabel).join(', ')}</small>}
          {error && (
            <p role="alert" className="note blocked">
              {error}
            </p>
          )}
          <button className="checkout-button" disabled={busy}>
            {busy ? 'Saving…' : 'Save preferences'}
          </button>
        </form>
      </section>
      {snapshot && (
        <section className="profile-section">
          <h3>Preference memory</h3>
          <label className="check">
            <input
              type="checkbox"
              checked={snapshot.memory}
              onChange={async (e) => {
                try {
                  await api('chat/memory', { method: 'PATCH', body: { enabled: e.target.checked } });
                  toast(e.target.checked ? 'Genie will remember your usual' : 'Genie forgot your past orders for suggestions', 'success');
                } catch (err) {
                  toast((err as Error).message, 'error');
                } finally {
                  void refresh();
                }
              }}
            />
            Remember my usual from delivered orders
          </label>
          <small className="muted">Turning this off stops suggestions based on earlier orders. Order records are kept.</small>
        </section>
      )}
      <McpTokens />
      <button className="text-link danger" onClick={() => void signOut()}>
        <LogOut size={14} /> Sign out
      </button>
    </Sheet>
  );
}
