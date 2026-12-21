import { randomUUID } from 'node:crypto';
import { and, eq, sql, lt, or, isNull } from 'drizzle-orm';
import type { Express, RequestHandler } from 'express';
import { rateLimit } from 'express-rate-limit';

import { apiTokens, profiles, genieThreads as threads } from '@twiggy/db';
import { mealContext } from './context.js';
import {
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
import { Tools, Denied, type Emit } from './tools.js';

export function installGenie(app: Express, ctx: CommerceContext, auth: RequestHandler) {
  const db = ctx.db;
  const contextFor = async (id: string) =>
    mealContext((await loadUserContext(ctx.db, id)).address?.city ?? '', ctx.now());
  app.get('/api/context', auth, async (req: AuthedRequest, res) => {
    if (req.authVia !== 'session') return res.sendStatus(403);
    res.set('Cache-Control', 'no-store').json(await contextFor(req.userId!));
  });
  const secrets = new Map<string, Secret>();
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
      for (const message of state.history) delete message.options;
      state.policy = policy;
    }
    const secret = secrets.get(id);
    if (!secret || secret.expires <= ctx.now().getTime() || secret.revision !== row.revision) delete state.review;
    return { row, state };
  }
  async function usual(id: string): Promise<Usual | undefined> {
    const result =
      await db.execute(sql`select i.dish_id dish,o.restaurant_id restaurant,max(i.dish_name) as name,count(distinct o.id)::int as count
 from orders o join order_items i on o.id=i.order_id join genie_threads t on t.user_id=o.user_id
 where o.user_id=${id} and o.status='DELIVERED' and t.memory and (t.forget_before is null or o.placed_at>t.forget_before)
 group by i.dish_id,o.restaurant_id having count(distinct o.id)>=2 order by count(distinct o.id) desc,max(o.placed_at) desc limit 1`);
    return result.rows[0] as Usual | undefined;
  }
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
      review: state.cartId === cart.cart_id && state.version === cart.version ? state.review : undefined,
      usual: favorite && { name: favorite.name, count: favorite.count },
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
        if (type === 'model.completed') entry.mode = 'Gemini';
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
      const previous = state.review ? secrets.get(userId) : undefined;
      secrets.delete(userId);
      try {
        emit('turn.started', {});
        const api = await createApiToken(ctx, db, userId, 'genie-turn', 95000);
        tokenId = api.id;
        await tools.connect(req.socket.localPort!, api.token);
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
          await listOrders(ctx, { userId }),
          await usual(userId),
          /^(?:what should i eat now|suggest something for now|abhi kya khau)[?.!]?$/i.test(input.text.trim())
            ? await contextFor(userId)
            : undefined,
        );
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
              secrets.set(userId, pending);
              const current = pending;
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
