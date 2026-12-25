import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { AddToCartInput, AddToCartOutput, CartView, DishSummary, Snapshot, Turn } from '@twiggy/contracts';
import { api, ApiError, webHeaders } from '../services/api.js';
import { MASCOT } from '../services/images.js';
import { formatForSpeech, rupees } from '../services/format.js';
import { invitation, type Group } from '../components/groups/invitation.js';

export type User = {
  user_id: string;
  name: string;
  kind: string;
  profile: { diet: string; allergens: string[]; budget: number | null };
  address: { line1: string; city: string; lat: number | null; lng: number | null; approximate: boolean } | null;
};
export type OrderRow = {
  order_id: string;
  status: string;
  restaurant: { restaurant_id: string; name: string };
  total: number;
  placed_at: string;
  can_cancel: boolean;
};
export type Meal = {
  meal: string;
  match: string;
  label: string;
  weather: { temperature: number; rain: boolean; forecast?: boolean } | null;
  /** Whether the server can transcribe audio with OpenAI or Gemini. */
  dictation?: boolean;
  dictationProvider?: 'openai' | 'gemini' | null;
  /** Whether the server can synthesize spoken replies with OpenAI TTS. */
  tts?: boolean;
};
export type Overlay =
  | { kind: 'cart' }
  | { kind: 'genie'; voice?: boolean }
  | { kind: 'group' }
  | { kind: 'auth'; mode: 'login' | 'signup' }
  | { kind: 'profile'; section?: 'preferences' }
  | { kind: 'dish'; dish: DishSummary; restaurantName?: string }
  | { kind: 'filters' }
  | null;
export type Step = { name: string; state: 'running' | 'done' | 'failed'; ms?: number; count?: number; code?: string };
export type LiveTurn = { fallback?: boolean; sent: string; status: string; answer: string; steps: Step[] };
export type Toast = { id: number; text: string; tone: 'info' | 'error' | 'success' };
export type ConfirmRequest = {
  title: string;
  body: string;
  confirm: string;
  cancel?: string;
  tone?: 'danger' | 'default';
};

type AppValue = {
  user: User | null | undefined;
  snapshot: Snapshot | undefined;
  cart: CartView | undefined;
  orders: OrderRow[];
  group: Group;
  meal: Meal | undefined;
  offline: boolean;
  pulse: number;
  overlay: Overlay;
  open: (o: Overlay) => void;
  close: () => void;
  refresh: () => Promise<void>;
  signedIn: (u: User) => void;
  updateUser: (u: User) => void;
  signOut: () => Promise<void>;
  // cart
  mutate: (input: AddToCartInput) => Promise<AddToCartOutput>;
  addDish: (dish: Pick<DishSummary, 'dish_id' | 'restaurant_id' | 'name'>, quantity?: number) => Promise<boolean>;
  setLine: (lineId: string, quantity: number) => Promise<boolean>;
  pendingDish: string | null;
  // genie
  send: (text: string, patch?: Partial<Turn>) => Promise<void>;
  askGenie: (text: string) => void;
  live: LiveTurn | null;
  genieBusy: boolean;
  issue: string;
  setIssue: (s: string) => void;
  draft: string;
  setDraft: (s: string | ((old: string) => string)) => void;
  lastOrder: { order_id: string; total: number } | null;
  clearLastOrder: () => void;
  lang: string;
  setLang: (l: string) => void;
  speaking: boolean;
  setSpeaking: (on: boolean) => void;
  speakingId: string | null;
  speak: (text: string, id?: string) => void;
  voiceReply: boolean;
  setVoiceReply: (on: boolean) => void;
  silence: () => void;
  // group
  token: string | null;
  discardToken: () => void;
  groupAct: (body: object) => Promise<string | undefined>;
  // feedback
  toast: (text: string, tone?: Toast['tone']) => void;
  toasts: Toast[];
  confirm: (req: ConfirmRequest) => Promise<boolean>;
  confirmRequest: ConfirmRequest | null;
  resolveConfirm: (ok: boolean) => void;
  announce: string;
};

const Ctx = createContext<AppValue | null>(null);

export function useApp(): AppValue {
  const v = useContext(Ctx);
  if (!v) throw new Error('useApp outside AppProvider');
  return v;
}

export function AppProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null | undefined>(undefined);
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const [orders, setOrders] = useState<OrderRow[]>([]);
  const [group, setGroup] = useState<Group>(null);
  const [meal, setMeal] = useState<Meal>();
  const [offline, setOffline] = useState(false);
  const [pulse, setPulse] = useState(0);
  const [overlay, setOverlay] = useState<Overlay>(invitation ? { kind: 'group' } : null);
  const [token, setToken] = useState<string | null>(invitation);
  const [live, setLive] = useState<LiveTurn | null>(null);
  const [issue, setIssue] = useState('');
  const [draft, setDraft] = useState('');
  const [lastOrder, setLastOrder] = useState<{ order_id: string; total: number } | null>(null);
  const [lang, setLang] = useState('en-IN');
  const [speaking, setSpeakingState] = useState(false);
  const [speakingId, setSpeakingId] = useState<string | null>(null);
  const [voiceReply, setVoiceReplyState] = useState(false);
  const [pendingDish, setPendingDish] = useState<string | null>(null);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [confirmRequest, setConfirmRequest] = useState<ConfirmRequest | null>(null);
  const [announce, setAnnounce] = useState('');

  const active = useRef(false);
  const reconciling = useRef(false);
  const [checking, setChecking] = useState(false);
  const [restoreError, setRestoreError] = useState(false);
  const dirty = useRef(false);
  const scheduled = useRef<number | undefined>(undefined);
  const sessionEnded = useRef(false);
  const gen = useRef(0);
  const aloud = useRef(false);
  const voiceReplyRef = useRef(false);
  const mealRef = useRef<Meal | undefined>(meal);
  mealRef.current = meal;
  const ttsAudioRef = useRef<HTMLAudioElement | null>(null);
  const ttsUrlRef = useRef<string | null>(null);
  const ttsAbortRef = useRef<AbortController | null>(null);
  const pendingText = useRef('');
  const overlayRef = useRef<Overlay>(overlay);
  overlayRef.current = overlay;
  const snapRef = useRef<Snapshot | undefined>(undefined);
  snapRef.current = snapshot;
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const confirmedCart = useRef<CartView | undefined>(undefined);
  const confirmResolver = useRef<((ok: boolean) => void) | null>(null);
  const toastId = useRef(0);

  const toast = useCallback((text: string, tone: Toast['tone'] = 'info') => {
    const id = ++toastId.current;
    setToasts((t) => [...t.slice(-2), { id, text, tone }]);
    window.setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), tone === 'error' ? 6000 : 3500);
  }, []);

  const confirm = useCallback((req: ConfirmRequest) => {
    confirmResolver.current?.(false);
    confirmedCart.current = snapRef.current?.cart;
    setConfirmRequest(req);
    return new Promise<boolean>((resolve) => {
      confirmResolver.current = resolve;
    });
  }, []);
  const resolveConfirm = useCallback(
    (ok: boolean) => {
      const previous = confirmedCart.current,
        current = snapRef.current?.cart;
      const changed = ok && (previous?.version !== current?.version || previous?.cart_id !== current?.cart_id);
      if (changed) toast('Your bag changed. Review it before continuing.', 'error');
      confirmResolver.current?.(ok && !changed);
      confirmResolver.current = null;
      setConfirmRequest(null);
    },
    [toast],
  );

  const silence = useCallback(() => {
    ttsAbortRef.current?.abort();
    ttsAbortRef.current = null;
    if (ttsAudioRef.current) {
      ttsAudioRef.current.pause();
      ttsAudioRef.current.src = '';
      ttsAudioRef.current = null;
    }
    if (ttsUrlRef.current) {
      URL.revokeObjectURL(ttsUrlRef.current);
      ttsUrlRef.current = null;
    }
    window.speechSynthesis?.cancel();
    setSpeakingId(null);
  }, []);
  const setVoiceReply = useCallback((on: boolean) => {
    voiceReplyRef.current = on;
    setVoiceReplyState(on);
  }, []);
  const setSpeaking = useCallback(
    (on: boolean) => {
      silence();
      aloud.current = on;
      setSpeakingState(on);
      if (!on) setVoiceReply(false);
    },
    [silence, setVoiceReply],
  );
  const speakBrowser = useCallback(
    (formatted: string, id: string) => {
      if (!window.speechSynthesis) {
        setSpeakingId((cur) => (cur === id ? null : cur));
        setIssue('Spoken replies are unavailable in this browser.');
        return;
      }
      window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(formatted);
      u.lang = lang;
      const voices = window.speechSynthesis.getVoices();
      const target = lang.toLowerCase().replace('_', '-');
      const base = target.split('-')[0];
      u.voice =
        voices.find((v) => v.lang.toLowerCase().replace('_', '-') === target) ??
        voices.find((v) => v.lang.toLowerCase().startsWith(base + '-')) ??
        null;
      setSpeakingId(id);
      u.onend = () => setSpeakingId((cur) => (cur === id ? null : cur));
      u.onerror = (e) => {
        setSpeakingId((cur) => (cur === id ? null : cur));
        if (!['canceled', 'interrupted'].includes(e.error)) setIssue('Audio unavailable. Read the reply in chat.');
      };
      window.speechSynthesis.speak(u);
    },
    [lang],
  );
  const speak = useCallback(
    (text: string, id = 'manual') => {
      const formatted = formatForSpeech(text);
      if (!formatted) return;
      if (!mealRef.current?.tts) {
        speakBrowser(formatted, id);
        return;
      }
      silence();
      const controller = new AbortController();
      ttsAbortRef.current = controller;
      setSpeakingId(id);
      void (async () => {
        try {
          const r = await fetch('/api/tts', {
            method: 'POST',
            headers: webHeaders,
            body: JSON.stringify({ text: formatted.slice(0, 800), lang: lang === 'hi-IN' ? 'hi-IN' : 'en-IN' }),
            signal: AbortSignal.any([controller.signal, AbortSignal.timeout(12000)]),
          });
          if (!r.ok) throw new Error('tts status ' + r.status);
          const blob = await r.blob();
          if (controller.signal.aborted) return;
          const url = URL.createObjectURL(blob);
          ttsUrlRef.current = url;
          const audio = new Audio(url);
          ttsAudioRef.current = audio;
          const cleanup = () => {
            if (ttsAudioRef.current === audio) ttsAudioRef.current = null;
            if (ttsUrlRef.current === url) {
              URL.revokeObjectURL(url);
              ttsUrlRef.current = null;
            }
            setSpeakingId((cur) => (cur === id ? null : cur));
          };
          audio.onended = cleanup;
          audio.onerror = () => {
            cleanup();
            if (!controller.signal.aborted) speakBrowser(formatted, id);
          };
          await audio.play();
        } catch {
          if (controller.signal.aborted) return;
          // Seamlessly fall back to free browser speechSynthesis on any provider or autoplay failure.
          speakBrowser(formatted, id);
        } finally {
          if (ttsAbortRef.current === controller) ttsAbortRef.current = null;
        }
      })();
    },
    [lang, silence, speakBrowser],
  );

  const expire = useCallback(() => {
    if (sessionEnded.current) return;
    sessionEnded.current = true;
    gen.current++;
    pendingText.current = '';
    resolveConfirm(false);
    setVoiceReply(false);
    silence();
    setUser(null);
    setSnapshot(undefined);
    setOrders([]);
    setGroup(null);
    setMeal(undefined);
    setLastOrder(null);
    setDraft('');
    setLive(null);
    setToken(null);
    setOverlay(null);
    // Destroy mounted account panels, voice capture and queued operations.
    location.replace('/');
  }, [resolveConfirm, silence, setVoiceReply]);
  const refresh = useCallback(async () => {
    const seq = ++gen.current;
    try {
      const groupOpen = overlayRef.current?.kind === 'group';
      const [chat, orders, shared] = await Promise.allSettled([
        api<Snapshot>('chat'),
        api<{ orders: OrderRow[] }>('orders'),
        api<{ group: Group }>('group' + (groupOpen ? '?menu=1' : '')),
      ]);
      if (seq !== gen.current) return;
      const responses = [chat, orders, shared];
      if (responses.some((r) => r.status === 'rejected' && r.reason instanceof ApiError && r.reason.status === 401))
        return expire();
      if (shared.status === 'fulfilled') setGroup(shared.value.group);
      if (orders.status === 'fulfilled') setOrders(orders.value.orders);
      if (chat.status === 'fulfilled') {
        snapRef.current = chat.value;
        setSnapshot(chat.value);
        setPulse((p) => p + 1);
      }
      const failed = responses.some((r) => r.status === 'rejected');
      if (failed && !dirty.current) toast('Some information could not be refreshed. Retrying…', 'error');
      dirty.current = failed;
      if (failed || (reconciling.current && chat.status === 'fulfilled' && chat.value.busy)) {
        reconciling.current = true;
        setChecking(true);
      } else {
        reconciling.current = false;
        setChecking(false);
      }
    } catch (e) {
      if (seq === gen.current) setIssue((e as Error).message);
    }
  }, [toast, expire]);

  // Session restore
  useEffect(() => {
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 90000);
    api<{ user: User }>('me', { signal: controller.signal })
      .then((x) => setUser(x.user))
      .catch((e) => {
        if (!(e instanceof ApiError && e.status === 401)) {
          setRestoreError(true);
          return;
        }
        setUser(null);
        if (invitation) setOverlay({ kind: 'auth', mode: 'login' });
      }).finally(() => window.clearTimeout(timeout));
    return () => {
      window.clearTimeout(timeout);
      controller.abort();
    };
  }, []);

  // Live data while signed in: one EventSource, polling fallback.
  useEffect(() => {
    if (!user) return;
    void refresh();
    const stream = new EventSource('/api/events');
    stream.onerror = () => setOffline(true);
    stream.onopen = () => setOffline(false);
    stream.onmessage = () => {
      if (!active.current && document.visibilityState !== 'hidden' && !scheduled.current)
        scheduled.current = window.setTimeout(() => {
          scheduled.current = undefined;
          if (!active.current) void refresh();
        }, 80);
    };
    const poll = () => {
      if (!active.current && document.visibilityState !== 'hidden') void refresh();
    };
    const timer = window.setInterval(poll, 15000);
    document.addEventListener('visibilitychange', poll);
    const onOnline = () => {
      if (!active.current) void refresh();
    };
    window.addEventListener('online', onOnline);
    return () => {
      window.clearTimeout(scheduled.current);
      scheduled.current = undefined;
      stream.close();
      document.removeEventListener('visibilitychange', poll);
      window.clearInterval(timer);
      window.removeEventListener('online', onOnline);
      gen.current++;
    };
  }, [user, refresh]);

  // Meal and weather context
  useEffect(() => {
    if (!user) return;
    let mounted = true;
    const load = () =>
      api<Meal>('context')
        .then((m) => mounted && setMeal(m))
        .catch(() => mounted && setMeal(undefined));
    void load();
    const timer = window.setInterval(load, 600000);
    return () => {
      mounted = false;
      window.clearInterval(timer);
    };
  }, [user]);

  // The server says a turn is still running (another tab): poll until it finishes.
  useEffect(() => {
    if (!snapshot?.busy || live) return;
    const t = window.setTimeout(() => void refresh(), 1200);
    return () => window.clearTimeout(t);
  }, [snapshot, live, refresh]);

  // ---------------- cart ----------------
  const applyCart = useCallback((cart: CartView) => {
    gen.current++; // discard in-flight refreshes that may carry an older cart
    if (snapRef.current) snapRef.current = { ...snapRef.current, cart, review: undefined };
    setSnapshot(snapRef.current);
    setAnnounce(cart.item_count ? `Bag updated: ${cart.item_count} items, ${rupees(cart.total)}` : 'Your bag is empty');
  }, []);

  const mutate = useCallback(
    (input: AddToCartInput, bound = snapRef.current?.cart) => {
      const run = queue.current.then(async () => {
        const cart = snapRef.current?.cart;
        if (!cart || !bound || sessionEnded.current || reconciling.current || active.current || snapRef.current?.busy)
          throw new Error('Wait for your bag to finish updating.');
        if (
          cart.cart_id !== bound.cart_id ||
          cart.version !== bound.version ||
          (input.expected_cart_id && input.expected_cart_id !== cart.cart_id) ||
          (input.expected_version !== undefined && input.expected_version !== cart.version)
        )
          throw new Error('Your bag changed. Check it and try again.');
        try {
          const out = await api<AddToCartOutput>('cart/items', {
            body: {
              ...input,
              expected_cart_id: bound.cart_id,
              expected_version: bound.version,
              request_id: crypto.randomUUID(),
            },
          });
          if (sessionEnded.current) throw Error('Session expired.');
          applyCart(out.cart);
          return out;
        } catch (e) {
          if (e instanceof ApiError && e.status === 401) expire();
          if (e instanceof ApiError && (e.status === 0 || e.status >= 500)) {
            reconciling.current = true;
            setChecking(true);
            void refresh();
          }
          if (e instanceof ApiError && e.code === 'VERSION_CONFLICT') {
            void refresh();
            throw new ApiError(
              'Your bag changed in another place. We refreshed it, please try again.',
              e.status,
              e.code,
            );
          }
          throw e;
        }
      });
      queue.current = run.catch(() => undefined);
      return run;
    },
    [applyCart, refresh, expire],
  );

  const addDish = useCallback(
    async (dish: Pick<DishSummary, 'dish_id' | 'restaurant_id' | 'name'>, quantity = 1) => {
      if (!user) {
        setOverlay({ kind: 'auth', mode: 'signup' });
        return false;
      }
      const bound = snapRef.current?.cart;
      setPendingDish(dish.dish_id);
      try {
        let extra: Partial<AddToCartInput> = {};
        for (let attempt = 0; attempt < 3; attempt++) {
          try {
            await mutate({ dish_id: dish.dish_id, quantity, restaurant_id: dish.restaurant_id, ...extra }, bound);
            toast(`Added ${dish.name}`, 'success');
            return true;
          } catch (e) {
            if (!(e instanceof ApiError)) throw e;
            if (e.code === 'CART_RESTAURANT_CONFLICT' && !extra.replace_cart) {
              const current = snapRef.current?.cart.restaurant?.name ?? 'another restaurant';
              const ok = await confirm({
                title: 'Start a new bag?',
                body: `Your bag has items from ${current}. A bag holds one restaurant. Replace those items with ${dish.name}?`,
                confirm: 'Replace bag',
                cancel: 'Keep my bag',
                tone: 'danger',
              });
              if (!ok) return false;
              extra = { ...extra, replace_cart: true };
              continue;
            }
            if (e.code === 'BUDGET_EXCEEDED' && e.details?.can_override_default_budget && !extra.allow_over_budget) {
              const ok = await confirm({
                title: 'Above your budget',
                body: `This brings your bag to ${rupees(Number(e.details.resulting_total))}, above your default budget of ${rupees(
                  Number(e.details.default_budget),
                )}. You will be asked to confirm the higher total again at checkout.`,
                confirm: 'Add anyway',
                cancel: 'Not now',
              });
              if (!ok) return false;
              extra = { ...extra, allow_over_budget: true };
              continue;
            }
            toast(e.message, 'error');
            return false;
          }
        }
        return false;
      } catch (e) {
        toast((e as Error).message, 'error');
        return false;
      } finally {
        setPendingDish(null);
      }
    },
    [user, mutate, toast, confirm],
  );

  const setLine = useCallback(
    async (lineId: string, quantity: number) => {
      const bound = snapRef.current?.cart;
      try {
        if (quantity <= 0) await mutate({ operation: 'remove', line_id: lineId });
        else {
          try {
            await mutate({ operation: 'set_quantity', line_id: lineId, quantity });
          } catch (e) {
            if (e instanceof ApiError && e.code === 'BUDGET_EXCEEDED' && e.details?.can_override_default_budget) {
              const ok = await confirm({
                title: 'Above your budget',
                body: `This brings your bag to ${rupees(Number(e.details.resulting_total))}, above your default budget. You will confirm the higher total again at checkout.`,
                confirm: 'Update anyway',
                cancel: 'Not now',
              });
              if (!ok) return false;
              await mutate({ operation: 'set_quantity', line_id: lineId, quantity, allow_over_budget: true }, bound);
            } else throw e;
          }
        }
        return true;
      } catch (e) {
        toast((e as Error).message, 'error');
        return false;
      }
    },
    [mutate, toast, confirm],
  );

  // ---------------- genie ----------------
  const send = useCallback(
    async (text: string, patch: Partial<Turn> = {}) => {
      const data = snapRef.current;
      if (!text.trim() || active.current || data?.busy || sessionEnded.current || reconciling.current) return;
      if (!user || !data) {
        pendingText.current = text;
        if (!user) setOverlay({ kind: 'auth', mode: 'signup' });
        else void refresh();
        return;
      }
      silence();
      const speakThis = aloud.current || voiceReplyRef.current;
      setVoiceReply(false);
      active.current = true;
      gen.current++;
      setIssue('');
      setDraft('');
      setLive({ sent: text, status: 'Reading your request…', answer: '', steps: [] });
      try {
        const visible = Array.from(document.querySelectorAll<HTMLElement>('[data-menu-dish]'))
          .slice(0, 25)
          .map((el) => ({ dish_id: el.dataset.menuDish!, restaurant_id: el.dataset.venue! }));
        const r = await fetch('/api/chat', {
          method: 'POST',
          headers: webHeaders,
          body: JSON.stringify({
            id: crypto.randomUUID(),
            text,
            revision: data.revision,
            cartVersion: data.cart.version,
            cartId: data.cart.cart_id,
            ...(visible.length ? { visible } : {}),
            ...patch,
          }),
        });
        if (r.status === 401) return expire();
        if (r.status === 204) return;
        if (!r.ok)
          throw Error(
            r.status === 409
              ? 'This conversation changed in another tab. Check your bag before sending again.'
              : r.status === 429
                ? 'Too many requests. Please wait a minute.'
                : r.status === 401
                  ? 'Please sign in again.'
                  : 'Genie could not take that request. Please try again.',
          );
        const reader = r.body!.pipeThrough(new TextDecoderStream()).getReader();
        let buffer = '';
        let answer = '';
        let complete = false;
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += value;
          const parts = buffer.split('\n\n');
          buffer = parts.pop()!;
          for (const part of parts) {
            if (!part.startsWith('data: ')) continue;
            const { type, payload: p } = JSON.parse(part.slice(6));
            if (type === 'model.fallback') setLive((l) => l && { ...l, fallback: true, status: 'Checking your request…' });
            if (type === 'model.started') setLive((l) => l && { ...l, status: 'Understanding your request…' });
            if (type === 'tool.started')
              setLive((l) => l && { ...l, status: '', steps: [...l.steps, { name: p.name, state: 'running' }] });
            if (type === 'tool.completed' || type === 'tool.failed')
              setLive((l) => {
                if (!l) return l;
                const steps = [...l.steps];
                const i = steps.map((s) => s.name).lastIndexOf(p.name);
                if (i >= 0)
                  steps[i] = {
                    name: p.name,
                    state: type === 'tool.completed' ? 'done' : 'failed',
                    ms: p.ms,
                    count: p.count,
                    code: p.code,
                  };
                return { ...l, steps };
              });
            if (type === 'assistant.delta') {
              answer += p.text;
              setLive((l) => l && { ...l, answer: l.answer + p.text });
            }
            if (type === 'cart.updated') setSnapshot((s) => (s ? { ...s, cart: p, review: undefined } : s));
            if (type === 'order.created') setLastOrder({ order_id: p.order_id, total: p.total });
            if (type === 'done') complete = true;
          }
        }
        if (complete && speakThis && answer && (window.speechSynthesis || mealRef.current?.tts)) {
          speak(answer, 'live');
        }
        if (!complete) throw Error('Connection interrupted. Check your orders before trying again.');
      } catch (e) {
        setIssue((e as Error).message);
        reconciling.current = true;
        setChecking(true);
        toast('Checking your bag and orders. Review them before trying again.', 'error');
      } finally {
        await refresh();
        active.current = false;
        setLive(null);
      }
    },
    [user, refresh, silence, speak, setVoiceReply, expire, toast],
  );

  // Authentication restores a draft only. Never replay into another conversation.
  useEffect(() => {
    if (snapshot && pendingText.current && !active.current) {
      const t = pendingText.current;
      pendingText.current = '';
      setOverlay((o) => (o?.kind === 'genie' ? o : { kind: 'genie' }));
      setDraft(t);
    }
  }, [snapshot, send]);

  const askGenie = useCallback(
    (text: string) => {
      if (location.pathname !== '/genie') setOverlay({ kind: 'genie' });
      void send(text);
    },
    [send],
  );

  const groupAct = useCallback(
    async (body: object) => {
      try {
        return (await api<{ invite?: string }>('group', { body })).invite;
      } finally {
        await refresh();
      }
    },
    [refresh],
  );

  const signedIn = useCallback((u: User) => {
    setUser(u);
    setOverlay((o) => (o?.kind === 'auth' ? (invitation ? { kind: 'group' } : null) : o));
  }, []);
  const updateUser = useCallback(
    (u: User) => {
      setUser(u);
      setMeal(undefined);
      setSnapshot((s) => (s ? { ...s, review: undefined, busy: true } : s));
      void refresh();
    },
    [refresh],
  );
  const signOut = useCallback(async () => {
    try {
      await api('auth/logout', { body: {} });
      expire();
    } catch {
      toast('Sign out failed. Check your connection and try again.', 'error');
    }
  }, [expire, toast]);

  const value: AppValue = useMemo(
    () => ({
      user,
      snapshot,
      cart: snapshot?.cart,
      orders,
      group,
      meal,
      offline,
      pulse,
      overlay,
      open: (o) => {
        setOverlay(o);
        if (o?.kind === 'group') {
          overlayRef.current = o;
          void refresh();
        }
      },
      close: () => {
        if (overlay?.kind === 'auth') pendingText.current = '';
        setOverlay(null);
      },
      refresh,
      signedIn,
      updateUser,
      signOut,
      mutate,
      addDish,
      setLine,
      pendingDish,
      send,
      askGenie,
      live,
      genieBusy: checking || !!live || !!snapshot?.busy,
      issue,
      setIssue,
      draft,
      setDraft,
      lastOrder,
      clearLastOrder: () => setLastOrder(null),
      lang,
      setLang,
      speaking,
      setSpeaking,
      speakingId,
      speak,
      voiceReply,
      setVoiceReply,
      silence,
      token,
      discardToken: () => setToken(null),
      groupAct,
      toast,
      toasts,
      confirm,
      confirmRequest,
      resolveConfirm,
      announce,
    }),
    [
      checking,
      user,
      snapshot,
      orders,
      group,
      meal,
      offline,
      pulse,
      overlay,
      refresh,
      signedIn,
      updateUser,
      signOut,
      mutate,
      addDish,
      setLine,
      pendingDish,
      send,
      askGenie,
      live,
      issue,
      draft,
      lastOrder,
      lang,
      speaking,
      setSpeaking,
      speakingId,
      speak,
      voiceReply,
      setVoiceReply,
      silence,
      token,
      groupAct,
      toast,
      toasts,
      confirm,
      confirmRequest,
      resolveConfirm,
      announce,
    ],
  );
  if (restoreError || user === undefined)
    return (
      <main className="boot-view" role={restoreError ? 'alert' : 'status'}>
        <img src={MASCOT.medium} width={92} height={92} alt="" />
        <h1>{restoreError ? 'We couldn’t reach your account' : 'Getting Twiggy ready…'}</h1>
        {restoreError ? <button className="primary-button" onClick={() => location.reload()}>Try again</button>
          : <><div className="boot-progress" /><p>The first visit can take a minute while the server wakes up.</p></>}
      </main>
    );
  return (
    <Ctx.Provider value={value}>
      {checking && (
        <div className="offline-bar" role="status">
          Checking your bag and orders… <button onClick={() => void refresh()}>Retry</button>
        </div>
      )}
      {children}
    </Ctx.Provider>
  );
}
