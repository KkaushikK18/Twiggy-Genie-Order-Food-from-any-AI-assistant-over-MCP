import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { AddToCartInput, AddToCartOutput, CartView, DishSummary, Snapshot, Turn } from '@twiggy/contracts';
import { api, ApiError, webHeaders } from '../services/api.js';
import { rupees } from '../services/format.js';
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
  /** Whether the server can transcribe audio with Gemini. */
  dictation?: boolean;
};
export type Overlay =
  | { kind: 'cart' }
  | { kind: 'genie'; voice?: boolean }
  | { kind: 'group' }
  | { kind: 'auth'; mode: 'login' | 'signup' }
  | { kind: 'profile'; section?: 'preferences' | 'mcp' }
  | { kind: 'dish'; dish: DishSummary; restaurantName?: string }
  | { kind: 'filters' }
  | null;
export type Step = { name: string; state: 'running' | 'done' | 'failed'; ms?: number; count?: number; code?: string };
export type LiveTurn = { sent: string; status: string; answer: string; steps: Step[] };
export type Toast = { id: number; text: string; tone: 'info' | 'error' | 'success' };
export type ConfirmRequest = { title: string; body: string; confirm: string; cancel?: string; tone?: 'danger' | 'default' };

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
  const [pendingDish, setPendingDish] = useState<string | null>(null);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [confirmRequest, setConfirmRequest] = useState<ConfirmRequest | null>(null);
  const [announce, setAnnounce] = useState('');

  const active = useRef(false);
  const gen = useRef(0);
  const aloud = useRef(false);
  const pendingText = useRef('');
  const overlayRef = useRef<Overlay>(overlay);
  overlayRef.current = overlay;
  const snapRef = useRef<Snapshot | undefined>(undefined);
  snapRef.current = snapshot;
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const confirmResolver = useRef<((ok: boolean) => void) | null>(null);
  const toastId = useRef(0);

  const toast = useCallback((text: string, tone: Toast['tone'] = 'info') => {
    const id = ++toastId.current;
    setToasts((t) => [...t.slice(-2), { id, text, tone }]);
    window.setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), tone === 'error' ? 6000 : 3500);
  }, []);

  const confirm = useCallback((req: ConfirmRequest) => {
    confirmResolver.current?.(false);
    setConfirmRequest(req);
    return new Promise<boolean>((resolve) => {
      confirmResolver.current = resolve;
    });
  }, []);
  const resolveConfirm = useCallback((ok: boolean) => {
    confirmResolver.current?.(ok);
    confirmResolver.current = null;
    setConfirmRequest(null);
  }, []);

  const silence = useCallback(() => window.speechSynthesis?.cancel(), []);
  const setSpeaking = useCallback(
    (on: boolean) => {
      silence();
      aloud.current = on;
      setSpeakingState(on);
    },
    [silence],
  );

  const refresh = useCallback(async () => {
    const seq = ++gen.current;
    try {
      const groupOpen = overlayRef.current?.kind === 'group';
      const [snap, o, shared] = await Promise.all([
        api<Snapshot>('chat'),
        api<{ orders: OrderRow[] }>('orders'),
        api<{ group: Group }>('group' + (groupOpen ? '?menu=1' : '')),
      ]);
      if (seq === gen.current) {
        setGroup(shared.group);
        setSnapshot(snap);
        setOrders(o.orders);
        setPulse((p) => p + 1);
      }
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) {
        setUser(null);
        setSnapshot(undefined);
        toast('Your session ended. Please sign in again.', 'error');
      } else if (seq === gen.current) setIssue((e as Error).message);
    }
  }, [toast]);

  // Session restore
  useEffect(() => {
    api<{ user: User }>('me')
      .then((x) => setUser(x.user))
      .catch(() => {
        setUser(null);
        if (invitation) setOverlay({ kind: 'auth', mode: 'login' });
      });
  }, []);

  // Live data while signed in: one EventSource, polling fallback.
  useEffect(() => {
    if (!user) return;
    void refresh();
    const stream = new EventSource('/api/events');
    stream.onerror = () => setOffline(true);
    stream.onopen = () => setOffline(false);
    stream.onmessage = () => {
      if (!active.current) void refresh();
    };
    const timer = window.setInterval(() => {
      if (!active.current) void refresh();
    }, 15000);
    const onOnline = () => void refresh();
    window.addEventListener('online', onOnline);
    return () => {
      stream.close();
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
    setSnapshot((s) => (s ? { ...s, cart, review: undefined } : s));
    setAnnounce(cart.item_count ? `Bag updated: ${cart.item_count} items, ${rupees(cart.total)}` : 'Your bag is empty');
  }, []);

  const mutate = useCallback(
    (input: AddToCartInput) => {
      const run = queue.current.then(async () => {
        const cart = snapRef.current?.cart;
        try {
          const out = await api<AddToCartOutput>('cart/items', {
            body: { ...input, expected_version: cart?.version, request_id: crypto.randomUUID() },
          });
          applyCart(out.cart);
          return out;
        } catch (e) {
          if (e instanceof ApiError && e.code === 'VERSION_CONFLICT') {
            void refresh();
            throw new ApiError('Your bag changed in another place. We refreshed it, please try again.', e.status, e.code);
          }
          throw e;
        }
      });
      queue.current = run.catch(() => undefined);
      return run;
    },
    [applyCart, refresh],
  );

  const addDish = useCallback(
    async (dish: Pick<DishSummary, 'dish_id' | 'restaurant_id' | 'name'>, quantity = 1) => {
      if (!user) {
        setOverlay({ kind: 'auth', mode: 'signup' });
        return false;
      }
      setPendingDish(dish.dish_id);
      try {
        let extra: Partial<AddToCartInput> = {};
        for (let attempt = 0; attempt < 3; attempt++) {
          try {
            await mutate({ dish_id: dish.dish_id, quantity, restaurant_id: dish.restaurant_id, ...extra });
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
              await mutate({ operation: 'set_quantity', line_id: lineId, quantity, allow_over_budget: true });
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
      if (!text.trim() || active.current || data?.busy) return;
      if (!user || !data) {
        pendingText.current = text;
        if (!user) setOverlay({ kind: 'auth', mode: 'signup' });
        else void refresh();
        return;
      }
      silence();
      active.current = true;
      setIssue('');
      setDraft('');
      setLive({ sent: text, status: 'Reading your request…', answer: '', steps: [] });
      try {
        const r = await fetch('/api/chat', {
          method: 'POST',
          headers: webHeaders,
          body: JSON.stringify({
            id: crypto.randomUUID(),
            text,
            revision: data.revision,
            cartVersion: data.cart.version,
            cartId: data.cart.cart_id,
            ...patch,
          }),
        });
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
            if (type === 'model.started') setLive((l) => l && { ...l, status: 'Understanding your request…' });
            if (type === 'tool.started')
              setLive((l) => l && { ...l, status: '', steps: [...l.steps, { name: p.name, state: 'running' }] });
            if (type === 'tool.completed' || type === 'tool.failed')
              setLive((l) => {
                if (!l) return l;
                const steps = [...l.steps];
                const i = steps.map((s) => s.name).lastIndexOf(p.name);
                if (i >= 0) steps[i] = { name: p.name, state: type === 'tool.completed' ? 'done' : 'failed', ms: p.ms, count: p.count, code: p.code };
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
        if (complete && aloud.current && answer && window.speechSynthesis) {
          const u = new SpeechSynthesisUtterance(answer.replaceAll('₹', ' rupees '));
          u.lang = lang;
          u.voice = window.speechSynthesis.getVoices().find((v) => v.lang === lang) ?? null;
          u.onerror = (e) => {
            if (!['canceled', 'interrupted'].includes(e.error)) setIssue('Audio unavailable. Read the reply in chat.');
          };
          window.speechSynthesis.speak(u);
        }
        if (!complete) throw Error('Connection interrupted. Check your orders before trying again.');
      } catch (e) {
        setIssue((e as Error).message);
      } finally {
        await refresh();
        active.current = false;
        setLive(null);
      }
    },
    [user, refresh, silence, lang],
  );

  // Run a request typed before sign-in once the conversation is available.
  useEffect(() => {
    if (snapshot && pendingText.current && !active.current) {
      const t = pendingText.current;
      pendingText.current = '';
      setOverlay((o) => (o?.kind === 'genie' ? o : { kind: 'genie' }));
      void send(t);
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
      void refresh();
    },
    [refresh],
  );
  const signOut = useCallback(async () => {
    try {
      await api('auth/logout', { body: {} });
    } finally {
      // A full reload guarantees no previous user's cart or conversation stays in memory.
      location.assign('/');
    }
  }, []);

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
      close: () => setOverlay(null),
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
      genieBusy: !!live || !!snapshot?.busy,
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
    [user, snapshot, orders, group, meal, offline, pulse, overlay, refresh, signedIn, updateUser, signOut, mutate, addDish, setLine, pendingDish, send, askGenie, live, issue, draft, lastOrder, lang, speaking, setSpeaking, silence, token, groupAct, toast, toasts, confirm, confirmRequest, resolveConfirm, announce],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
