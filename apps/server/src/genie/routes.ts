import { createHash, randomUUID } from 'node:crypto';
import { and, eq, sql, lt, or, isNull } from 'drizzle-orm';
import type { Express, RequestHandler } from 'express';
import { rateLimit } from 'express-rate-limit';

import { apiTokens, profiles, genieThreads as threads } from '@twiggy/db';
import { mealContext } from './context.js';
import { usualFor } from './memory.js';
import { dictationAvailable, dictationProvider } from './dictation.js';
import { ttsAvailable } from './tts.js';
import {
  availableCuisines,
  loadUserContext,
  createApiToken,
  listOrders,
  verifySession,
  viewCart,
  type CommerceContext,
} from '@twiggy/commerce';
import { ChatTurn, type Exchange, type Snapshot } from '@twiggy/contracts';
import { SESSION_COOKIE, type AuthedRequest } from '../auth.js';
import { respond, type Secret, type State, type Usual } from './controller.js';
import { agentEnabled, runAgent } from './agent.js';
import { normalized, positive } from './language.js';
import { Tools, Denied, type Emit } from './tools.js';

export function isDirectControlTurn(input: { text: string; line?: string; qty?: number }, hasReview: boolean): boolean {
  if (input.line !== undefined && input.qty !== undefined) return true;
  const t = normalized(input.text);
  if (t === 'new conversation' || t === 'allow over budget' || t === 'show alternatives') return true;
  if (positive.test(t) && !input.text.includes('?')) return true;
  const allergenNo = /^no (peanuts?|dairy|eggs?|gluten|nuts?|soy|shellfish)\b/.test(t);
  // While an order review is open, any non-exact "yes/confirm/haan/no/not yet ..." pauses checkout safely.
  // With no review open, only clear refusals/mixed-negations bypass Gemini so replies like "Yes do that" stay conversational.
  if (hasReview && /^(?:yes|confirm|haan|no|not yet)\b[, ]/.test(t) && !allergenNo) return true;
  if (
    !hasReview &&
    /^(?:yes|confirm|haan)\b[, ].*\b(?:but|however|except|not|wait|later|maybe|dont|don't|lekin|par|magar|nahi|nahin|mat|abhi|baad|ruk)\b/.test(
      t,
    )
  )
    return true;
  if (/^(?:ruk ja|ruk jao|abhi nahi|haan lekin|haan par|wait|hold on)\b/.test(t)) return true;
  if (/^(no|nope|not yet|no thanks|stop|nahi|nahi abhi mat karo|never mind|cancel|don't|do not)$/.test(t)) return true;
  if (/\bmat (?:karna|karo|kar)\b/.test(t)) return true;
  if (/^(?:नहीं|नही|अभी नहीं)|मत (?:करना|करो)/.test(t)) return true;
  return false;
}

export function installGenie(app: Express, ctx: CommerceContext, auth: RequestHandler) {
  const db = ctx.db;
  const contextFor = async (id: string) =>
    mealContext((await loadUserContext(ctx.db, id)).address?.city ?? '', ctx.now());
  app.get('/api/context', auth, async (req: AuthedRequest, res) => {
    if (req.authVia !== 'session') return res.sendStatus(403);
    res
      .set('Cache-Control', 'no-store')
      .json({
        ...(await contextFor(req.userId!)),
        dictation: dictationAvailable(),
        dictationProvider: dictationProvider(),
        tts: ttsAvailable(),
      });
  });
  // Reviews belong to a particular authenticated session, even on a shared account.
  const sessionKey = (req: AuthedRequest) => createHash('sha256').update(req.cookies[SESSION_COOKIE]).digest('hex');
  const secrets = new Map<string, Secret & { session: string }>();
  const key = (id: string) => eq(threads.userId, id);
  async function read(id: string) {
    await db.insert(threads).values({ userId: id }).onConflictDoNothing();
    const [record] = await db
      .select({ row: threads, policy: profiles.policyVersion })
      .from(threads)
      .innerJoin(profiles, eq(profiles.userId, threads.userId))
      .where(key(id));
    const { row, policy } = record;
    const state: State = { history: [], ids: [], ...(row.state as Partial<State>) };
    if (state.policy !== policy) {
      delete state.offers;
      delete state.limits;
      delete state.search;
      delete state.review;
      delete state.override;
      delete state.question;
      for (const message of state.history) {
        delete message.options;
        delete message.actions;
      }
      state.policy = policy;
    }
    const secret = secrets.get(id);
    if (!secret || secret.expires <= ctx.now().getTime() || secret.revision !== row.revision) delete state.review;
    return { row, state };
  }
  const usual = (id: string): Promise<Usual | undefined> => usualFor(db, id);
  app.get('/api/chat', auth, async (req: AuthedRequest, res) => {
    if (req.authVia !== 'session') return res.sendStatus(403);
    const userId = req.userId!;
    const { row, state } = await read(userId);
    const { cart } = await viewCart(ctx, { userId });
    const favorite = await usual(userId);
    const snap: Snapshot = {
      revision: row.revision,
      history: state.history,
      cart,
      memory: row.memory,
      busy: !!row.busyUntil && row.busyUntil > new Date(),
      review:
        secrets.get(userId)?.session === sessionKey(req) &&
        state.cartId === cart.cart_id &&
        state.version === cart.version
          ? state.review
          : undefined,
      usual: favorite && { name: favorite.name, restaurant_name: favorite.restaurant_name, count: favorite.count },
    };
    res.json(snap);
  });
  app.patch('/api/chat/memory', auth, async (req: AuthedRequest, res) => {
    if (typeof req.body?.enabled !== 'boolean' || req.authVia !== 'session') return res.sendStatus(400);
    await read(req.userId!);
    await db
      .update(threads)
      .set({ memory: req.body.enabled, ...(!req.body.enabled ? { forgetBefore: ctx.now() } : {}) })
      .where(key(req.userId!));
    res.json({ ok: true });
  });
  app.post(
    '/api/chat',
    auth,
    rateLimit({ limit: 80, windowMs: 60000 }),
    rateLimit({ limit: 30, windowMs: 60000, keyGenerator: (req: AuthedRequest) => req.userId! }),
    async (req: AuthedRequest, res) => {
      if (req.authVia !== 'session') return res.sendStatus(403);
      const parsed = ChatTurn.safeParse(req.body);
      if (!parsed.success) return res.sendStatus(400);
      const input = parsed.data,
        userId = req.userId!;
      const { state, row } = await read(userId);
      if (state.ids.includes(input.id)) return res.status(204).end();
      if (row.revision !== input.revision) return res.status(409).json({ message: 'Refresh your conversation' });
      const lease = randomUUID();
      const [claim] = await db
        .update(threads)
        .set({ lease, busyUntil: new Date(Date.now() + 95000) })
        .where(
          and(
            key(userId),
            eq(threads.revision, row.revision),
            or(isNull(threads.busyUntil), lt(threads.busyUntil, new Date())),
          ),
        )
        .returning({ lease: threads.lease });
      if (!claim) return res.sendStatus(409);
      const lock = and(key(userId), eq(threads.lease, lease));
      res.set({
        'Content-Type': 'text/event-stream',
        'X-Accel-Buffering': 'no',
        'Cache-Control': 'no-store, no-transform',
      });
      res.flushHeaders();
      const entry: Exchange = { id: input.id, text: input.text, answer: '', tools: [] };
      let sequence = 0;
      const emit: Emit = (type, payload) => {
        if (type === 'tool.completed' || type === 'tool.failed') entry.tools.push(payload as Exchange['tools'][number]);
        if (type === 'model.completed')
          entry.mode = (payload as { provider?: string } | undefined)?.provider === 'openai' ? 'OpenAI' : 'Gemini';
        if (type === 'model.fallback') entry.mode = 'Local fallback';
        if (!res.destroyed)
          res.write(
            'data: ' +
              JSON.stringify({ type, event_id: ++sequence, thread_id: userId, turn_id: input.id, payload }) +
              '\n\n',
          );
      };
      const tools = new Tools(emit);
      let tokenId: string | undefined, pending: Secret | undefined;
      const session = sessionKey(req);
      const previous = state.review && secrets.get(userId)?.session === session ? secrets.get(userId) : undefined;
      if (!previous) delete state.review;
      secrets.delete(userId);
      try {
        emit('turn.started', {});
        const api = await createApiToken(ctx, db, userId, 'genie-turn', 95000);
        tokenId = api.id;
        await tools.connect(req.socket.localPort!, api.token);
        const orders = await listOrders(ctx, { userId });
        const favorite = await usual(userId);
        const trimmed = input.text.trim();
        const openEndedMeal = /^(?:what should i eat now|suggest something for now|abhi kya khau|aaj kya khau)[?.!]?$/i.test(trimmed);
        const wantsWeatherContext =
          openEndedMeal ||
          /\b(?:weather|rain|raining|barish|baarish|hot|cold|garmi|thandi|breakfast|lunch|dinner|snack|late night|kya khau|aaj kya|abhi kya|what should i eat|eat now|eat right now|suggest something)\b/i.test(
            trimmed,
          );
        const mealCtx = wantsWeatherContext ? await contextFor(userId) : undefined;
        // Keep the rule-based fallback limited to open-ended prompts so it never drops explicit filters like "under 300".
        const fallbackMealCtx = openEndedMeal ? mealCtx : undefined;

        let usedAgent = false;
        let skipFallbackModel = false;
        if (agentEnabled() && !isDirectControlTurn(input, Boolean(previous))) {
          const { cart } = await tools.call('view_cart');
          emit('cart.updated', cart);
          const staleCart =
            (input.cartId && input.cartId !== cart.cart_id) ||
            (input.cartVersion !== undefined && input.cartVersion !== cart.version);
          if (staleCart) {
            entry.answer = 'The cart changed. Review the latest cart and request a new preview.';
            usedAgent = true;
          } else {
            const snapshotBeforeAgent = structuredClone(state);
            const userCtx = await loadUserContext(ctx.db, userId);
            const cuisines = userCtx.address?.city ? await availableCuisines(ctx, userCtx.address.city, ctx.db) : [];
            const result = await runAgent(
              state,
              input,
              cart,
              entry,
              tools,
              emit,
              (x) => {
                pending = x;
              },
              {
                diet: userCtx.profile.diet,
                allergens: userCtx.profile.allergens,
                budget: userCtx.profile.budgetPaise === null ? null : userCtx.profile.budgetPaise / 100,
                city: userCtx.address?.city ?? null,
                availableCuisines: cuisines,
              },
              orders,
              favorite,
              mealCtx,
            );
            if (result.status === 'answered' || result.status === 'recovered') {
              entry.answer = result.answer!;
              usedAgent = true;
            } else {
              // Restore pre-agent thread state and fall back immediately to local rules (no duplicate Gemini call).
              for (const k of Object.keys(state) as (keyof State)[]) delete state[k];
              Object.assign(state, snapshotBeforeAgent);
              pending = undefined;
              skipFallbackModel = true;
            }
          }
        }
        if (!usedAgent) {
          entry.answer = await respond(
            state,
            input,
            entry,
            tools,
            emit,
            previous,
            (x) => {
              pending = x;
            },
            orders,
            favorite,
            fallbackMealCtx,
            skipFallbackModel,
          );
        }
        if (state.question?.action === 'browse') entry.actions = ['SHOW_ALTERNATIVES'];
      } catch (e) {
        delete state.review;
        pending = undefined;
        entry.answer =
          e instanceof Denied
            ? e.issue.message
            : 'I lost contact with the ordering service. Check your cart and orders before trying again.';
        emit('error', { code: e instanceof Denied ? e.issue.code : 'UNAVAILABLE' });
      } finally {
        try {
          state.history = input.text.toLowerCase() === 'new conversation' ? [] : [...state.history, entry].slice(-35);
          state.ids = [...state.ids, input.id].slice(-200);
          const [saved] = await db
            .update(threads)
            .set({ lease: null, busyUntil: null, revision: row.revision + 1, state })
            .where(lock)
            .returning({ revision: threads.revision });
          if (saved) {
            if (pending) {
              const current = { ...pending, session };
              secrets.set(userId, current);
              setTimeout(
                () => {
                  if (secrets.get(userId) === current) secrets.delete(userId);
                },
                Math.max(0, current.expires - ctx.now().getTime()),
              ).unref();
            }
            ctx.events.emit('thread', { userId });
            for (const part of entry.answer.match(/.{1,32}(?:\s|$)|\S+\s*/g) ?? [])
              emit('assistant.delta', { text: part });
            emit('done', { revision: saved.revision });
          }
        } finally {
          res.end();
          await tools.client.close().catch(() => {});
          if (tokenId) await db.delete(apiTokens).where(eq(apiTokens.id, tokenId));
        }
      }
    },
  );
  app.get('/api/events', auth, (req: AuthedRequest, res) => {
    if (req.authVia !== 'session') return res.sendStatus(403);
    res.set({
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-store, no-transform',
      'X-Accel-Buffering': 'no',
    });
    res.flushHeaders();
    let seq = Number(req.get('Last-Event-ID')) || 0;
    const notify = (event: { userId: string }) => {
      if (event.userId === req.userId && !res.destroyed) res.write('id: ' + ++seq + '\ndata: refresh\n\n');
    };
    notify({ userId: req.userId! });
    ctx.events.on('thread', notify);
    ctx.events.on('cart', notify);
    ctx.events.on('order', notify);
    const timer = setInterval(async () => {
      try {
        if ((await verifySession(ctx, req.cookies[SESSION_COOKIE])) !== req.userId) return res.end();
        res.write(': heartbeat\n\n');
      } catch {
        res.end();
      }
    }, 15000);
    res.on('close', () => {
      clearInterval(timer);
      ctx.events.off('thread', notify);
      ctx.events.off('cart', notify);
      ctx.events.off('order', notify);
    });
  });
}
