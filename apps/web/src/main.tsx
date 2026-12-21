import { useState, useEffect, useRef, type FormEvent } from 'react';
import { GroupPanel, invitation, type Group } from './Group.js';
import { UsersRound, Volume2, VolumeX, Sun, CloudRain } from 'lucide-react';
import { recordDraft } from './dictation.js';
import { createRoot } from 'react-dom/client';
import {
  ArrowUp,
  ArrowUpRight,
  MapPin,
  ChevronDown,
  Clock3,
  Flame,
  Salad,
  IceCreamBowl,
  ShoppingBag,
  Plus,
  Minus,
  Trash2,
  History,
  UserRound,
  Sparkles,
  LogOut,
  X,
  ChefHat,
  CircleCheck,
  Mic,
  Square,
  ShieldCheck,
  MessageCircle,
  PanelLeft,
  Leaf,
  ShoppingBasket,
} from 'lucide-react';
import '@fontsource-variable/dm-sans';
import '@fontsource/fraunces/latin-600.css';
import '@fontsource/fraunces/latin-600-italic.css';
import type { Snapshot, Turn, Review } from '@twiggy/contracts';
import './style.css';
type User = {
  name: string;
  profile: { diet: string; budget: number | null; allergens: string[] };
  address: { city: string; line1: string } | null;
};
type Order = { order_id: string; status: string; total: number; restaurant: { name: string }; can_cancel: boolean };
const headers = { 'content-type': 'application/json', 'x-twiggy-client': 'web' };
async function api(path: string, body?: object, method = body ? 'POST' : 'GET') {
  const r = await fetch('/api/' + path, { headers, body: body ? JSON.stringify(body) : undefined, method });
  const data = await r.json().catch(() => ({}));
  if (!r.ok)
    throw Error(
      data.error?.message ?? (r.status === 401 ? 'Please sign in again.' : 'Could not complete that request.'),
    );
  return data;
}
const cities = ['Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Chennai', 'Pune'];
const diets: Record<string, string> = {
  nonveg: 'Non-vegetarian',
  veg: 'Vegetarian',
  jain: 'Jain',
  eggetarian: 'Eggetarian',
};
const prompts = [
  {
    Icon: Flame,
    title: 'Something spicy',
    detail: 'Under ₹300, no peanuts',
    ask: 'Show me spicy options under ₹300, no peanuts',
  },
  { Icon: Clock3, title: 'Here in 30 min', detail: 'A quick bite nearby', ask: 'Show me options within 30 minutes' },
  {
    Icon: Salad,
    title: 'Light & veggie',
    detail: 'A fresh vegetarian meal',
    ask: 'Show me vegetarian options under ₹350',
  },
  { Icon: IceCreamBowl, title: 'A sweet treat', detail: 'Desserts under ₹150', ask: 'Show me desserts under ₹150' },
];
const logo = (
  <div className="brand">
    <span>
      <ChefHat size={24} />
    </span>
    Twiggy <em>Genie</em>
  </div>
);
function Account({
  user,
  initial,
  done,
  close,
}: {
  user: User | null;
  initial: string;
  done: (u: User) => void;
  close: () => void;
}) {
  const [mode, set] = useState(initial),
    [error, err] = useState(''),
    [busy, wait] = useState(false);
  const login = mode === 'login',
    edit = !!user;
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    wait(true);
    err('');
    const f = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
    try {
      const data = login
        ? f
        : {
            ...f,
            budget: f.budget ? Number(f.budget) : null,
            allergens: f.allergens
              .split(',')
              .map((x) => x.trim())
              .filter(Boolean),
          };
      const r = await api(edit ? 'me/profile' : login ? 'auth/login' : 'auth/signup', data, edit ? 'PATCH' : 'POST');
      done(r.user);
    } catch (e) {
      err((e as Error).message);
    } finally {
      wait(false);
    }
  }
  return (
    <div className="shade">
      <dialog open aria-label="Account">
        <button aria-label="Close" className="x" onClick={close}>
          <X />
        </button>
        {logo}
        <h2>{edit ? 'Food preferences' : login ? 'Welcome back' : 'Make it yours'}</h2>
        <p>{login ? 'Sign in to return to your cart.' : 'Genie filters every dish using these preferences.'}</p>
        <small>Gemini processes chat messages and dish names. Keep sensitive information out of chat.</small>
        <form onSubmit={submit}>
          {!login && (
            <label>
              Your name
              <input name="name" defaultValue={user?.name} placeholder="First name" required />
            </label>
          )}
          {!edit && (
            <>
              <label>
                Email
                <input type="email" name="email" required autoComplete="email" />
              </label>
              <label>
                Password
                <input
                  type="password"
                  name="password"
                  minLength={8}
                  placeholder="8 or more characters"
                  required
                  autoComplete={login ? 'current-password' : 'new-password'}
                />
              </label>
            </>
          )}
          {!login && (
            <>
              <div className="pair">
                <label>
                  Delivery city
                  <select name="city" defaultValue={user?.address?.city}>
                    {cities.map((c) => (
                      <option key={c}>{c}</option>
                    ))}
                  </select>
                </label>
                <label>
                  Diet
                  <select name="diet" defaultValue={user?.profile.diet ?? 'veg'}>
                    {Object.entries(diets).map(([id, name]) => (
                      <option key={id} value={id}>
                        {name}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <label>
                Address (optional)
                <input
                  name="address_line"
                  defaultValue={user?.address?.line1.includes('(city centre)') ? '' : user?.address?.line1}
                  placeholder="Uses city centre for estimates"
                />
              </label>
              <div className="pair">
                <label>
                  Allergens
                  <input
                    name="allergens"
                    defaultValue={user?.profile.allergens.join(', ')}
                    placeholder="Peanut, dairy"
                  />
                </label>
                <label>
                  Budget (₹)
                  <input
                    min="1"
                    type="number"
                    name="budget"
                    defaultValue={user ? (user.profile.budget ?? '') : 500}
                    placeholder="Optional"
                  />
                </label>
              </div>
            </>
          )}
          {error && <p role="alert">{error}</p>}
          <button disabled={busy} className="primary">
            {busy ? 'Working…' : edit ? 'Save preferences' : login ? 'Sign in' : 'Create account'}
          </button>
        </form>
        {!edit && (
          <button
            className="link"
            onClick={() => {
              err('');
              set(login ? 'signup' : 'login');
            }}
          >
            {login ? 'New here? Create account' : 'Already registered? Sign in'}
          </button>
        )}
      </dialog>
    </div>
  );
}
function Checkout({ review: r, send, disabled }: { review: Review; send: (t: string) => void; disabled: boolean }) {
  const [now, tick] = useState(Date.now());
  useEffect(() => {
    const timer = setInterval(() => tick(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const left = Math.ceil((Date.parse(r.expires_at) - now) / 1000);
  return (
    <section className={'review ' + (r.second ? 'extra' : '')}>
      <strong>{r.second ? 'Second confirmation required' : 'Review your order'}</strong>
      <p>
        {r.restaurant.name} · {r.eta_minutes} min · {r.delivery_address}
      </p>
      {r.items.map((l) => (
        <div key={l.line_id} className="row">
          <span>
            {l.quantity} × {l.name}
          </span>
          <b>₹{l.line_total}</b>
        </div>
      ))}
      {r.warnings.map((w) => (
        <small key={w}>{w}</small>
      ))}
      <small>
        {left > 0
          ? 'Expires in ' + Math.floor(left / 60) + ':' + String(left % 60).padStart(2, '0')
          : 'This quote has expired.'}
      </small>
      <div className="actions">
        <button className="primary" disabled={disabled} onClick={() => send(left > 0 ? 'yes' : 'preview')}>
          {left <= 0 ? 'Refresh quote' : (r.second ? 'Confirm again · ' : 'Confirm ') + '₹' + r.total}
        </button>
        <button disabled={disabled} onClick={() => send('not yet')}>
          Not yet
        </button>
      </div>
    </section>
  );
}
function App() {
  const [user, setUser] = useState<User | null>(null);
  const [group, setGroup] = useState<Group>(null),
    [groupOpen, openGroup] = useState(!!invitation),
    [token, setToken] = useState(invitation);
  const [meal, setMeal] = useState<{
    label: string;
    meal: string;
    weather: { rain: boolean; forecast?: boolean } | null;
  }>();
  const [lang, language] = useState('en-IN'),
    [speaking, voice] = useState(false),
    [offline, reconnect] = useState(false);
  const aloud = useRef(false),
    groupShown = useRef(groupOpen);
  groupShown.current = groupOpen;
  function silence() {
    window.speechSynthesis?.cancel();
  }
  useEffect(() => {
    if (!user) return;
    let mounted = true;
    const load = () =>
      api('context')
        .then((m) => {
          if (mounted) setMeal(m);
        })
        .catch(() => {
          if (mounted) setMeal(undefined);
        });
    void load();
    const timer = setInterval(load, 600000);
    return () => {
      mounted = false;
      clearInterval(timer);
      silence();
      mic.current?.abort();
    };
  }, [user]);
  const [sent, setSent] = useState('');
  const [data, setData] = useState<Snapshot>(),
    [orders, setOrders] = useState<Order[]>([]),
    [modal, show] = useState(''),
    [text, type] = useState(''),
    [busy, wait] = useState(false),
    [message, say] = useState(''),
    [status, setStatus] = useState(''),
    [issue, warn] = useState(''),
    [menu, panel] = useState(''),
    [listening, listen] = useState(false);
  const active = useRef(false),
    pending = useRef(''),
    gen = useRef(0),
    feed = useRef<HTMLDivElement>(null),
    mic = useRef<any>(null);
  const cart = data?.cart,
    history = data?.history ?? [];
  async function refresh() {
    const seq = ++gen.current;
    try {
      const [snap, o, shared] = await Promise.all([
        api('chat'),
        api('orders'),
        api('group' + (groupShown.current ? '?menu=1' : '')),
      ]);
      if (seq === gen.current) {
        setGroup(shared.group);
        setData(snap);
        setOrders(o.orders);
      }
    } catch (e) {
      warn((e as Error).message);
    }
  }
  useEffect(() => {
    api('me')
      .then((x) => setUser(x.user))
      .catch(() => {
        if (token) show('login');
      });
  }, []);
  useEffect(() => {
    if (!user) return;
    void refresh();
    const stream = new EventSource('/api/events');
    stream.onerror = () => reconnect(true);
    stream.onopen = () => reconnect(false);
    stream.onmessage = () => {
      if (!active.current) void refresh();
    };
    const timer = setInterval(() => {
      if (!active.current) void refresh();
    }, 15000);
    return () => {
      stream.close();
      clearInterval(timer);
      gen.current++;
    };
  }, [user]);
  useEffect(() => {
    if (!data?.busy || busy) return;
    const timer = setTimeout(() => void refresh(), 1200);
    return () => clearTimeout(timer);
  }, [data, busy]);
  useEffect(() => {
    if (data && pending.current && !active.current) {
      const t = pending.current;
      pending.current = '';
      void send(t);
    }
  }, [data]);
  useEffect(() => {
    const el = feed.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [history.length, busy, message, data?.revision]);
  async function send(t: string, patch: Partial<Turn> = {}) {
    if (listening || !t.trim() || active.current || data?.busy) return;
    if (!user || !data) {
      pending.current = t;
      if (!user) show('signup');
      else void refresh();
      return;
    }
    silence();
    active.current = true;
    setSent(t);
    wait(true);
    panel('');
    type('');
    say('');
    setStatus('Reading your request…');
    warn('');
    const id = crypto.randomUUID();
    try {
      const r = await fetch('/api/chat', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          id,
          text: t,
          revision: data.revision,
          cartVersion: cart?.version,
          cartId: cart?.cart_id,
          ...patch,
        }),
      });
      if (!r.ok)
        throw Error(
          r.status === 409
            ? 'Another tab changed this conversation. Check the cart before sending again.'
            : r.status === 429
              ? 'Too many requests. Please wait a minute.'
              : 'Unable to send. Check your session.',
        );
      if (r.status === 204) return;
      const reader = r.body!.pipeThrough(new TextDecoderStream()).getReader();
      let buffer = '',
        answer = '',
        complete = false;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += value;
        const parts = buffer.split('\n\n');
        buffer = parts.pop()!;
        for (const part of parts) {
          const { type, payload: p } = JSON.parse(part.slice(6));
          if (type === 'model.started') setStatus('Understanding your request…');
          if (type === 'tool.started') setStatus(p.name.replaceAll('_', ' ') + '…');
          if (type === 'assistant.delta') {
            answer += p.text;
            say((old) => old + p.text);
          }
          if (type === 'cart.updated') setData((old) => old && { ...old, cart: p, review: undefined });
          if (type === 'done') complete = true;
        }
      }
      if (complete && aloud.current && answer && window.speechSynthesis) {
        const utterance = new SpeechSynthesisUtterance(answer.replaceAll('₹', ' rupees '));
        utterance.lang = lang;
        utterance.voice = window.speechSynthesis.getVoices().find((v) => v.lang === lang) ?? null;
        utterance.onerror = (e) => {
          if (!['canceled', 'interrupted'].includes(e.error)) warn('Audio unavailable. Read the reply in chat.');
        };
        window.speechSynthesis.speak(utterance);
      }
      if (!complete) throw Error('Connection interrupted. Check your orders before retrying.');
    } catch (e) {
      warn((e as Error).message);
    } finally {
      await refresh();
      active.current = false;
      wait(false);
      say('');
    }
  }
  const [alternate, offerAlternate] = useState(false);
  const [transcribing, transcribe] = useState(false);
  function cloudDraft() {
    if (
      !window.confirm(
        'Record up to 14 seconds and send the clip to Google Gemini for transcription? Twiggy does not save the audio. Review the text before sending.',
      )
    )
      return;
    silence();
    warn('');
    listen(true);
    mic.current = recordDraft(
      lang,
      (draft, message) => {
        mic.current = null;
        listen(false);
        transcribe(false);
        if (message) warn(message);
        if (draft) type((old) => (old + ' ' + draft).trim().slice(0, 600));
      },
      () => transcribe(true),
    );
  }
  function dictate() {
    if (listening) {
      mic.current?.stop();
      return;
    }
    const Speech = (window as any).SpeechRecognition ?? (window as any).webkitSpeechRecognition;
    if (!Speech) {
      offerAlternate(true);
      warn('Voice input isn’t available here. Please type your request.');
      return;
    }
    const rec = (mic.current = new Speech());
    let received = false,
      failed = false;
    warn('');
    silence();
    rec.lang = lang;
    rec.continuous = false;
    rec.onresult = (e: any) => {
      if (rec === mic.current) {
        received = true;
        const transcript = e.results[0][0].transcript;
        type((old) => (old + ' ' + transcript).trim().slice(0, 600));
      }
    };
    rec.onend = () => {
      if (mic.current === rec) {
        if (!received && !failed) {
          offerAlternate(true);
          warn('No speech recognized. Try Gemini dictation or type instead.');
        }
        mic.current = null;
        listen(false);
      }
    };
    rec.onerror = (e: any) => {
      failed = true;
      if (e.error !== 'aborted') offerAlternate(true);
      if (e.error !== 'aborted')
        warn(
          e.error === 'not-allowed'
            ? 'Microphone permission denied. Type instead or allow microphone access.'
            : 'Speech recognition failed. Try Gemini dictation or type instead.',
        );
    };
    try {
      rec.start();
      listen(true);
    } catch {
      offerAlternate(true);
      warn('Unable to record. Please type instead.');
    }
  }
  function account() {
    show(user ? 'edit' : 'signup');
    panel('');
  }
  const disabled = busy || !!data?.busy;
  return (
    <main className={menu}>
      {menu && <button aria-label="Close panel" className="scrim" onClick={() => panel('')} />}
      <aside className="rail">
        {logo}
        <button
          className="new"
          disabled={disabled}
          onClick={() => (history.length ? send('new conversation') : panel(''))}
        >
          <Plus />
          New chat
        </button>
        <button
          className="nav"
          onClick={() => {
            panel('');
            feed.current?.scrollTo({ top: 0 });
          }}
        >
          <MessageCircle />
          Chat with Genie
        </button>
        <button className="nav" onClick={account}>
          <UserRound />
          Preferences
        </button>
        <div className="history">
          <h4>
            <History /> Recent orders
          </h4>
          {!orders.length && <p>Your orders will appear here.</p>}
          {orders.map((o) => (
            <div className="past" key={o.order_id}>
              <button disabled={disabled} onClick={() => send('track ' + o.order_id)}>
                {o.restaurant.name}
              </button>
              <small>{o.order_id}</small>
              <small>
                {o.status.replaceAll('_', ' ')} · ₹{o.total}
              </small>
              {o.can_cancel && (
                <button className="link" disabled={disabled} onClick={() => send('cancel ' + o.order_id)}>
                  Cancel order
                </button>
              )}
            </div>
          ))}
        </div>
        <div className="bottom">
          {data && (
            <label className="memory" title="Turning this off forgets suggestions based on past deliveries">
              <input
                type="checkbox"
                checked={data.memory}
                onChange={async (e) => {
                  await api('chat/memory', { enabled: e.target.checked }, 'PATCH');
                  void refresh();
                }}
              />{' '}
              Remember my usual
            </label>
          )}
          <button className="profile" onClick={() => (user ? account() : show('login'))}>
            <span>{user?.name[0].toUpperCase() ?? <UserRound />}</span>
            {user?.name ?? 'Sign in'}
          </button>
          {user && (
            <button
              aria-label="Sign out"
              title="Sign out"
              className="logout"
              disabled={busy}
              onClick={async () => {
                await api('auth/logout', {});
                location.reload();
              }}
            >
              <LogOut />
            </button>
          )}
        </div>
      </aside>
      <section className="chat">
        <header>
          <button aria-label="Menu" className="mobile" onClick={() => panel('navOpen')}>
            <PanelLeft />
          </button>
          <span className="miniBrand">
            Twiggy <em>Genie</em>
          </span>
          <button onClick={account}>
            <MapPin />
            {user?.address?.city ?? 'Choose location'}
            <ChevronDown size={14} />
          </button>
          <button onClick={account} className="diet">
            <Leaf />
            {user ? diets[user.profile.diet] : 'Set diet'}
          </button>
          {!user && (
            <button className="signin" onClick={() => show('login')}>
              Sign in
            </button>
          )}
          {user && (
            <button
              className="partyButton"
              aria-label="Group order"
              onClick={() => {
                groupShown.current = true;
                openGroup(true);
                void refresh();
              }}
            >
              <UsersRound />
              {group ? (group.status ? 'Status' : group.locked ? 'Locked' : 'Group · ' + group.people.length) : 'Group'}
            </button>
          )}
        </header>
        {offline && <small role="status">Reconnecting · Checking updates every 15 seconds</small>}
        {group && (
          <button
            className="groupBanner"
            onClick={() => {
              groupShown.current = true;
              openGroup(true);
              void refresh();
            }}
          >
            {group.host ? 'Hosting' : 'Joined'} · {group.status ?? (group.locked ? 'Locked for review' : 'Shared cart')}{' '}
            · ₹{group.total} {group.host ? '' : ' · Chat is personal'}
          </button>
        )}
        <div className="feed" ref={feed} role="log" aria-label="Conversation">
          {!history.length && !busy && (
            <div className="welcome">
              <img src="/genie.png" alt="Genie floating out of a bowl of biryani" />
              <h1>
                What are you <em>craving?</em>
              </h1>
              <p>Tell me your mood, budget or dietary needs. I’ll find a match.</p>
              {meal && user && (
                <div className="now">
                  <button onClick={() => send('What should I eat now?')}>
                    {meal.weather?.rain ? <CloudRain /> : <Sun />}
                    {meal.label} · See picks <ArrowUpRight />
                  </button>
                  {meal.weather && (
                    <a
                      href={
                        meal.weather.forecast
                          ? 'https://www.met.no/en/free-meteorological-data/Licensing-and-crediting'
                          : 'https://open-meteo.com/'
                      }
                      target="_blank"
                      rel="noreferrer"
                    >
                      {meal.weather.forecast ? 'MET Norway · CC BY 4.0' : 'Open-Meteo'}
                    </a>
                  )}
                </div>
              )}
              <div className="prompts">
                {prompts.map(({ Icon, title, detail, ask }) => (
                  <button key={title} onClick={() => send(ask)}>
                    <i>
                      <Icon />
                    </i>
                    <span>
                      {title}
                      <small>{detail}</small>
                    </span>
                    <ArrowUpRight />
                  </button>
                ))}
              </div>
              {data?.usual && (
                <button className="usual" onClick={() => send('my usual')}>
                  Your usual? {data.usual.name} · ordered {data.usual.count} times
                </button>
              )}
            </div>
          )}
          {history.map((e, n) => (
            <article key={e.id}>
              <div className="bubble">{e.text}</div>
              <h4>
                <Sparkles />
                Genie
              </h4>
              <p>{e.answer}</p>
              {e.options?.map((d, k) => (
                <div className="dish" key={d.dish_id}>
                  <div>
                    <strong>{d.name}</strong> · ₹{d.price}
                    <small>
                      {d.restaurant} · ★ {d.rating} · {d.eta_minutes} min
                    </small>
                    <small>
                      {d.jain_friendly ? 'Jain' : d.veg_type} · Spice {d.spice_level}/5 · Allergens:{' '}
                      {d.allergens.join(', ') || 'none listed'}
                    </small>
                  </div>
                  {n === history.length - 1 && (
                    <button
                      aria-label={'Add ' + d.name}
                      disabled={disabled}
                      onClick={() => send('The ' + ['first', 'second', 'third'][k] + ' one')}
                    >
                      <Plus />
                    </button>
                  )}
                </div>
              ))}
              {e.tools.length > 0 && (
                <details>
                  <summary>
                    {e.mode ?? 'Genie'} · {e.tools.length} tool calls
                  </summary>
                  {e.tools.map((a, j) => (
                    <small key={j}>
                      {a.name} · {a.code ?? 'OK'} · {a.ms} ms{' '}
                      {a.count !== undefined ? ' · ' + a.count + ' results' : ''}
                    </small>
                  ))}
                </details>
              )}
              {n === history.length - 1 && e.answer.includes('allow over budget') && (
                <button className="link" disabled={disabled} onClick={() => send('allow over budget')}>
                  Review higher total
                </button>
              )}
              {e.order && (
                <div className="receipt">
                  <CircleCheck /> {orders.find((o) => o.order_id === e.order)?.status.replaceAll('_', ' ')} · {e.order}
                </div>
              )}
            </article>
          ))}
          {data?.review && !busy && <Checkout review={data.review} send={send} disabled={disabled} />}
          {busy && <div className="bubble">{sent}</div>}
          {(busy || data?.busy) && (
            <div role="status" className="progress">
              <Sparkles />
              {busy ? message || status : 'Updating your conversation…'}
            </div>
          )}
        </div>
        <footer>
          {issue && (
            <div role="alert">
              {issue}
              <button aria-label="Dismiss" onClick={() => warn('')}>
                <X />
              </button>
            </div>
          )}
          {listening && (
            <small>Browser speech services may process audio online. Review the transcript before sending.</small>
          )}
          <div className="speech">
            <select
              aria-label="Speech language"
              value={lang}
              disabled={listening}
              onChange={(e) => language(e.target.value)}
            >
              <option value="en-IN">English · IN</option>
              <option value="hi-IN">हिन्दी · IN</option>
            </select>
            <button
              aria-pressed={speaking}
              onClick={() => {
                if (!window.speechSynthesis) {
                  warn('Spoken replies unavailable here.');
                  return;
                }
                silence();
                aloud.current = !speaking;
                voice(!speaking);
              }}
            >
              {speaking ? <Volume2 /> : <VolumeX />} {speaking ? 'Mute' : 'Read aloud'}
            </button>
            {speaking && <button onClick={silence}>Stop audio</button>}
            {!listening && user && alternate && (
              <button disabled={disabled} onClick={cloudDraft}>
                Gemini dictation
              </button>
            )}
            {listening && (
              <>
                <span role="status" className="listening">
                  {transcribing ? 'Transcribing…' : 'Listening'}
                </span>
                <button
                  onClick={() => {
                    const rec = mic.current;
                    mic.current = null;
                    rec?.abort();
                    transcribe(false);
                    listen(false);
                  }}
                >
                  Cancel
                </button>
              </>
            )}
          </div>
          <form
            className="compose"
            onSubmit={(e) => {
              e.preventDefault();
              void send(text);
            }}
          >
            <input
              aria-label="Message Genie"
              value={text}
              onChange={(e) => type(e.target.value)}
              maxLength={600}
              placeholder={listening ? 'Listening…' : 'Ask Genie for a dish or budget…'}
            />
            <button
              type="button"
              disabled={disabled || transcribing}
              title="Your browser may process audio online. Review before sending."
              aria-label={listening ? 'Stop listening' : 'Voice input'}
              onClick={dictate}
            >
              {listening ? <Square /> : <Mic />}
            </button>
            <button className="send" aria-label="Send" disabled={disabled || listening || !text.trim()}>
              <ArrowUp />
            </button>
          </form>
          <small>Simulated orders · You always confirm before checkout</small>
        </footer>
      </section>
      <aside className="cart">
        <div className="row">
          <h3>
            <ShoppingBag />
            Your cart
          </h3>
          <b className="badge">{cart?.item_count ?? 0}</b>
          <button aria-label="Close cart" className="mobile" onClick={() => panel('')}>
            <X />
          </button>
        </div>
        {!cart?.items.length ? (
          <div className="empty">
            <i>
              <ShoppingBasket />
            </i>
            <strong>Your cart is empty</strong>
            <p>Pick a dish in chat to see it here.</p>
          </div>
        ) : (
          <>
            <h4>{cart.restaurant?.name}</h4>
            {cart.items.map((l) => (
              <div className="line" key={l.line_id}>
                <div className="row">
                  <strong>
                    {l.name}
                    {group?.host && !group.status && (
                      <small>
                        {
                          group.people.find((p) => p.alias === group.items.find((x) => x.line_id === l.line_id)?.alias)
                            ?.name
                        }
                      </small>
                    )}
                  </strong>
                  <b>₹{l.line_total}</b>
                </div>
                <div className="counter">
                  {[-1, 0, 1].map((change) =>
                    change ? (
                      <button
                        aria-label={change > 0 ? 'Increase ' + l.name : 'Decrease ' + l.name}
                        disabled={
                          disabled ||
                          !!(
                            group?.host &&
                            !group.status &&
                            (group.locked ||
                              group.items.find((x) => x.line_id === l.line_id)?.alias !==
                                group.people.find((p) => p.self)?.alias)
                          )
                        }
                        key={change}
                        onClick={() =>
                          send(
                            (l.quantity + change ? 'Set quantity to ' + (l.quantity + change) : 'Remove') +
                              ' · ' +
                              l.name,
                            { line: l.line_id, qty: l.quantity + change },
                          )
                        }
                      >
                        {change > 0 ? <Plus /> : l.quantity === 1 ? <Trash2 /> : <Minus />}
                      </button>
                    ) : (
                      <span key={0}>{l.quantity}</span>
                    ),
                  )}
                </div>
              </div>
            ))}
            <div className="bill">
              {[
                ['Subtotal', cart.subtotal],
                ['Delivery', cart.delivery_fee],
                ['Taxes', cart.taxes],
                ['Total', cart.total],
              ].map(([label, v]) => (
                <div className="row" key={label}>
                  <span>{label}</span>
                  <span>₹{v}</span>
                </div>
              ))}
            </div>
            <p>
              {cart.eta_minutes} min delivery{' '}
              {cart.budget_remaining !== null ? ' · ₹' + cart.budget_remaining + ' left' : ''}
            </p>
            {cart.blocking_issues.map((b) => (
              <p role="alert" key={b.message}>
                {b.message}
              </p>
            ))}
            <button
              className="primary"
              disabled={disabled}
              onClick={() => {
                if (group?.host && !group.status && !group.locked) {
                  panel('');
                  groupShown.current = true;
                  openGroup(true);
                  void refresh();
                } else void send('preview');
              }}
            >
              {group?.host && !group.status && !group.locked ? 'Open group to lock' : 'Review order'} <ArrowUpRight />
            </button>
            {(!group?.host || group.status) && (
              <button className="link" disabled={disabled} onClick={() => send('clear cart')}>
                Clear cart
              </button>
            )}
          </>
        )}
        <div className="safety">
          <ShieldCheck />
          <div>
            <strong>Diet & allergy checks</strong>
            <small>
              {user
                ? [diets[user.profile.diet], ...user.profile.allergens.map((x) => 'No ' + x)].join(' · ')
                : 'Set your preferences before ordering.'}
            </small>
            <button onClick={account}>Edit preferences</button>
          </div>
        </div>
      </aside>
      <button className="cartBar" onClick={() => panel('cartOpen')}>
        <ShoppingBag /> View cart ({cart?.item_count ?? 0}) <b>₹{cart?.total ?? 0}</b>
      </button>
      {user && groupOpen && (
        <GroupPanel
          group={group}
          token={token}
          discard={() => setToken(null)}
          close={() => openGroup(false)}
          review={() => {
            openGroup(false);
            void send('preview');
          }}
          act={async (body) => {
            try {
              return (await api('group', body)).invite;
            } finally {
              await refresh();
            }
          }}
        />
      )}
      {modal && (
        <Account
          user={user}
          initial={modal}
          close={() => {
            show('');
            pending.current = '';
          }}
          done={(u) => {
            setUser(u);
            show('');
            if (user) void refresh();
          }}
        />
      )}
    </main>
  );
}
createRoot(document.getElementById('root')!).render(<App />);
