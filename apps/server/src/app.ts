import { dictationAvailable, DictationUnavailable, transcribe } from './genie/dictation.js';
import { synthesize, ttsAvailable, TtsUnavailable } from './genie/tts.js';
import express, { type NextFunction, type Request, type Response } from 'express';
import cookieParser from 'cookie-parser';
import { rateLimit } from 'express-rate-limit';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import {
  AddToCartInput,
  CancelOrderInput,
  DietSchema,
  EvalTokenRequestSchema,
  GetMenuInput,
  PlaceOrderInput,
  PreviewOrderInput,
  SearchRestaurantsInput,
} from '@twiggy/contracts';
import {
  cancelOrder,
  CommerceError,
  createApiToken,
  createEvalUserWithToken,
  createSession,
  getMenu,
  HTTP_STATUS,
  listApiTokens,
  listOrders,
  loadUserContext,
  logIn,
  mutateCart,
  placeOrder,
  previewOrder,
  revokeApiToken,
  revokeSession,
  searchRestaurants,
  SESSION_TTL_MS,
  signUp,
  toErrorEnvelope,
  trackOrder,
  updateProfile,
  viewCart,
  type CommerceContext,
} from '@twiggy/commerce';
import { REPO_ROOT } from '@twiggy/db';
import { originAllowed, requireBearer, requireUser, SESSION_COOKIE, type AuthedRequest } from './auth.js';
import type { ServerConfig } from './config.js';
import { GroupAction, groupAction, groupView, broadcastGroup } from '@twiggy/commerce';
import { installGenie } from './genie/routes.js';
import { createMcpRoute } from './mcp.js';
import { discover } from './discover.js';

type Handler = (req: AuthedRequest, res: Response) => Promise<unknown>;

const wrap = (fn: Handler) => (req: Request, res: Response, next: NextFunction) => fn(req as AuthedRequest, res).catch(next);

function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const r = schema.safeParse(value ?? {});
  if (!r.success) throw new CommerceError('VALIDATION_ERROR', r.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; '));
  return r.data;
}

/** Converts query-string values into typed values for GET search routes. */
function coerceQuery(q: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(q)) {
    if (typeof v !== 'string') continue;
    if (v === 'true' || v === 'false') out[k] = v === 'true';
    else if (k === 'exclude_allergens') out[k] = v.split(',').filter(Boolean);
    else if (/^-?\d+(\.\d+)?$/.test(v) && !['query', 'cuisine', 'city', 'cursor', 'diet', 'sort'].includes(k)) out[k] = Number(v);
    else out[k] = v;
  }
  return out;
}

const SignupSchema = z.object({
  email: z.string().max(200),
  password: z.string().max(200),
  name: z.string().max(100),
  diet: z.string().max(20),
  allergens: z.array(z.string().max(40)).max(20).optional(),
  budget: z.number().positive().max(1_000_000).nullable().optional(),
  city: z.string().max(60),
  address_line: z.string().max(200).optional(),
  lat: z.number().optional(),
  lng: z.number().optional(),
});

const ProfilePatchSchema = z.object({
  name: z.string().max(100).optional(),
  diet: DietSchema.optional(),
  allergens: z.array(z.string().max(40)).max(20).optional(),
  budget: z.number().positive().max(1_000_000).nullable().optional(),
  city: z.string().max(60).optional(),
  address_line: z.string().max(200).optional(),
  lat: z.number().optional(),
  lng: z.number().optional(),
});

export interface AppHandle {
  app: express.Express;
  close: () => Promise<void>;
}

export function createApp(ctx: CommerceContext, config: ServerConfig, log: (msg: string, e?: unknown) => void = console.log): AppHandle {
  const app = express();
  app.disable('x-powered-by');
  if (config.trustProxy) app.set('trust proxy', 1);

  app.use((req, res, next) => {
    if (config.allowedHosts.length) {
      const host = (req.headers.host ?? '').split(':')[0].toLowerCase();
      if (!config.allowedHosts.includes(host)) return res.status(403).json({ error: { code: 'UNAUTHORIZED', message: 'Host not allowed' } });
    }
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Frame-Options', 'DENY');
    if (req.path.startsWith('/api') || req.path.startsWith('/mcp')) res.setHeader('Cache-Control', 'no-store');
    next();
  });
  app.use(express.json({ limit: '64kb' }));
  app.use(cookieParser());

  // ---------- health ----------
  app.get('/healthz', (_req, res) => {
    res.json({ ok: true });
  });
  app.get(
    '/readyz',
    wrap(async (_req, res) => {
      const rows = (await ctx.db.execute(sql`select value from dataset_meta where key = 'catalogue'`)).rows as { value: { version: string } }[];
      if (!rows[0]) return res.status(503).json({ ok: false, reason: 'catalogue not seeded' });
      res.json({ ok: true, catalogue_version: rows[0].value.version });
    }),
  );

  // ---------- evaluation token contract ----------
  const evalLimiter = rateLimit({ windowMs: 60_000, limit: config.evalTokenRatePerMinute, standardHeaders: 'draft-8', legacyHeaders: false });
  app.post(
    '/api/eval/token',
    evalLimiter,
    wrap(async (req, res) => {
      const body = parse(EvalTokenRequestSchema, req.body);
      const { token } = await createEvalUserWithToken(ctx, body, config.evalTokenTtlMs);
      res.status(200).json({ token });
    }),
  );

  // ---------- web auth ----------
  const authLimiter = rateLimit({ windowMs: 60_000, limit: config.authRatePerMinute ?? 20, standardHeaders: 'draft-8', legacyHeaders: false });
  const setSessionCookie = (res: Response, token: string) =>
    res.cookie(SESSION_COOKIE, token, { httpOnly: true, sameSite: 'lax', secure: config.secureCookies, maxAge: SESSION_TTL_MS, path: '/' });
  const browserGuard = (req: Request, res: Response, next: NextFunction) => {
    if (!originAllowed(req, config) || req.headers['x-twiggy-client'] !== 'web')
      return res.status(403).json({ error: { code: 'UNAUTHORIZED', message: 'Cross-site request rejected', retryable: false, next_actions: [] } });
    next();
  };
  app.post(
    '/api/auth/signup',
    authLimiter,
    browserGuard,
    wrap(async (req, res) => {
      const b = parse(SignupSchema, req.body);
      const { userId } = await signUp(ctx, { ...b, addressLine: b.address_line, budget: b.budget ?? null });
      const s = await createSession(ctx, userId);
      setSessionCookie(res, s.token);
      res.status(201).json({ user: await publicMe(userId) });
    }),
  );
  app.post(
    '/api/auth/login',
    authLimiter,
    browserGuard,
    wrap(async (req, res) => {
      const b = parse(z.object({ email: z.string().max(200), password: z.string().max(200) }), req.body);
      const r = await logIn(ctx, b.email, b.password);
      if (!r) throw new CommerceError('UNAUTHORIZED', 'Incorrect email or password');
      const s = await createSession(ctx, r.userId);
      setSessionCookie(res, s.token);
      res.json({ user: await publicMe(r.userId) });
    }),
  );
  app.post(
    '/api/auth/logout',
    browserGuard,
    wrap(async (req, res) => {
      const token = req.cookies?.[SESSION_COOKIE];
      if (token) await revokeSession(ctx, token);
      res.clearCookie(SESSION_COOKIE, { path: '/' });
      res.json({ ok: true });
    }),
  );

  const authed = requireUser(ctx, config);
  app.post(
    '/api/dictation',
    browserGuard,
    authed,
    rateLimit({ windowMs: 60000, limit: 8 }),
    (req: AuthedRequest, res, next) => {
      if (req.authVia !== 'session' || req.headers['x-audio-consent'] !== 'yes') return res.sendStatus(403);
      next();
    },
    express.raw({ type: 'application/octet-stream', limit: 480000, inflate: false }),
    wrap(async (req, res) => {
      res.set('Cache-Control', 'no-store');
      const fail = (status: number, code: string, message: string) =>
        res.status(status).json({ error: { code, message, retryable: status >= 500, next_actions: [] } });
      if (!Buffer.isBuffer(req.body) || req.body.length < 8000 || req.body.length % 2)
        return fail(400, 'VALIDATION_ERROR', 'The recording was too short or not in the expected format.');
      if (!dictationAvailable()) return fail(503, 'DICTATION_UNAVAILABLE', 'Cloud dictation is turned off on this server.');
      try {
        const transcript = await transcribe(req.body, req.query.lang === 'hi-IN' ? 'hi-IN' : 'en-IN');
        if (transcript) return res.json({ transcript });
        return fail(422, 'NO_SPEECH', 'No words were recognised in that clip.');
      } catch (e) {
        if (e instanceof DictationUnavailable) return fail(503, 'DICTATION_UNAVAILABLE', 'Cloud dictation is turned off on this server.');
        return fail(503, 'PROVIDER_UNAVAILABLE', 'The transcription service did not respond.');
      }
    }),
  );

  app.post(
    '/api/tts',
    browserGuard,
    authed,
    rateLimit({ windowMs: 60000, limit: 20, keyGenerator: (req: AuthedRequest) => req.userId! }),
    (req: AuthedRequest, res, next) => {
      if (req.authVia !== 'session') return res.sendStatus(403);
      next();
    },
    wrap(async (req, res) => {
      res.set('Cache-Control', 'no-store');
      const fail = (status: number, code: string, message: string) =>
        res.status(status).json({ error: { code, message, retryable: status >= 500, next_actions: [] } });
      const parsed = z
        .object({
          text: z.string().trim().min(1).max(800),
          lang: z.enum(['en-IN', 'hi-IN']).optional(),
        })
        .safeParse(req.body);
      if (!parsed.success) return fail(400, 'VALIDATION_ERROR', 'Invalid speech request.');
      if (!ttsAvailable()) return fail(503, 'TTS_UNAVAILABLE', 'Cloud voice playback is turned off on this server.');
      try {
        const audio = await synthesize(parsed.data.text, parsed.data.lang ?? 'en-IN');
        res.set('Content-Type', 'audio/mpeg').send(audio);
      } catch (e) {
        if (e instanceof TtsUnavailable) return fail(503, 'TTS_UNAVAILABLE', 'Cloud voice playback is turned off on this server.');
        return fail(503, 'PROVIDER_UNAVAILABLE', 'The voice service did not respond.');
      }
    }),
  );

  async function publicMe(userId: string) {
    const u = await loadUserContext(ctx.db, userId);
    return {
      user_id: u.userId,
      name: u.name,
      kind: u.kind,
      profile: {
        diet: u.profile.diet,
        allergens: u.profile.allergens,
        budget: u.profile.budgetPaise === null ? null : u.profile.budgetPaise / 100,
      },
      address: u.address
        ? { line1: u.address.line1, city: u.address.city, lat: u.address.lat, lng: u.address.lng, approximate: u.address.isApproximate }
        : null,
    };
  }
  app.get(
    '/api/me',
    authed,
    wrap(async (req, res) => res.json({ user: await publicMe(req.userId!) })),
  );
  app.patch(
    '/api/me/profile',
    authed,
    wrap(async (req, res) => {
      if (req.authVia !== 'session') throw new CommerceError('UNAUTHORIZED', 'Profile changes require a logged-in web session');
      const b = parse(ProfilePatchSchema, req.body);
      await updateProfile(ctx, req.userId!, { ...b, addressLine: b.address_line });
      await broadcastGroup(ctx, req.userId!);
      res.json({ user: await publicMe(req.userId!) });
    }),
  );

  // MCP tokens for the logged-in user
  app.get(
    '/api/tokens',
    authed,
    wrap(async (req, res) => res.json({ tokens: await listApiTokens(ctx, req.userId!) })),
  );
  app.post(
    '/api/tokens',
    authed,
    wrap(async (req, res) => {
      if (req.authVia !== 'session') throw new CommerceError('UNAUTHORIZED', 'Create tokens from a logged-in web session');
      const b = parse(z.object({ label: z.string().min(1).max(60).optional() }), req.body);
      const t = await createApiToken(ctx, ctx.db, req.userId!, b.label ?? 'MCP client', 30 * 24 * 3600_000);
      res.status(201).json({ token: t.token, id: t.id, expires_at: t.expiresAt.toISOString() });
    }),
  );
  app.delete(
    '/api/tokens/:id',
    authed,
    wrap(async (req, res) => {
      const ok = await revokeApiToken(ctx, req.userId!, String(req.params.id));
      if (!ok) throw new CommerceError('NOT_FOUND', 'Token not found');
      res.json({ ok: true });
    }),
  );

  // ---------- commerce REST (same functions as MCP) ----------
  const p = (req: AuthedRequest) => ({ userId: req.userId! });
  app.get(
    '/api/restaurants',
    authed,
    wrap(async (req, res) =>
      res.json(await searchRestaurants(ctx, p(req), parse(SearchRestaurantsInput, coerceQuery(req.query as Record<string, unknown>)))),
    ),
  );
  // Read-only homepage aggregation over the same search used by the MCP tool.
  app.get(
    '/api/discover',
    authed,
    wrap(async (req, res) =>
      res.json(await discover(ctx, p(req), parse(SearchRestaurantsInput, coerceQuery(req.query as Record<string, unknown>)))),
    ),
  );
  app.get(
    '/api/restaurants/:id/menu',
    authed,
    wrap(async (req, res) =>
      res.json(
        await getMenu(ctx, p(req), parse(GetMenuInput, { ...coerceQuery(req.query as Record<string, unknown>), restaurant_id: req.params.id })),
      ),
    ),
  );
  app.get(
    '/api/cart',
    authed,
    wrap(async (req, res) => res.json(await viewCart(ctx, p(req)))),
  );
  app.post(
    '/api/cart/items',
    authed,
    wrap(async (req, res) => res.json(await mutateCart(ctx, p(req), parse(AddToCartInput, req.body)))),
  );
  app.post(
    '/api/cart/preview',
    authed,
    wrap(async (req, res) => res.json(await previewOrder(ctx, p(req), parse(PreviewOrderInput, req.body)))),
  );
  app.post(
    '/api/orders',
    authed,
    wrap(async (req, res) => res.status(201).json(await placeOrder(ctx, p(req), parse(PlaceOrderInput, req.body)))),
  );
  app.get(
    '/api/orders',
    authed,
    wrap(async (req, res) => res.json({ orders: await listOrders(ctx, p(req)) })),
  );
  app.get(
    '/api/orders/:id',
    authed,
    wrap(async (req, res) => res.json(await trackOrder(ctx, p(req), String(req.params.id)))),
  );
  app.post(
    '/api/orders/:id/cancel',
    authed,
    wrap(async (req, res) => {
      const b = parse(CancelOrderInput, { ...req.body, order_id: req.params.id });
      res.json(await cancelOrder(ctx, p(req), b.order_id, b.reason));
    }),
  );

  // ---------- MCP (Streamable HTTP, bearer per user) ----------
  const mcp = createMcpRoute(ctx, (e) => log('mcp error', e));
  const mcpLimiter = rateLimit({ windowMs: 60_000, limit: 600, standardHeaders: 'draft-8', legacyHeaders: false });
  app.all(
    '/mcp',
    mcpLimiter,
    (req, res, next) => {
      if (!originAllowed(req, config))
        return res.status(403).json({ jsonrpc: '2.0', error: { code: -32000, message: 'Origin not allowed' }, id: null });
      next();
    },
    requireBearer(ctx),
    mcp.route,
  );

  app.get(
    '/api/group',
    authed,
    wrap(async (req, res) => {
      if (req.authVia !== 'session') return res.sendStatus(403);
      res.set('Cache-Control', 'no-store').json({ group: await groupView(ctx, req.userId!, req.query.menu === '1') });
    }),
  );
  app.post(
    '/api/group',
    authed,
    wrap(async (req, res) => {
      if (req.authVia !== 'session') return res.sendStatus(403);
      res.json(await groupAction(ctx, req.userId!, parse(GroupAction, req.body)));
    }),
  );
  const notifyGroup = ({ userId }: { userId: string }) => {
    void broadcastGroup(ctx, userId).catch(() => {});
  };
  ctx.events.on('cart', notifyGroup);
  ctx.events.on('order', notifyGroup);
  installGenie(app, ctx, authed);
  // MCP clients probe OAuth discovery here. Twiggy uses bearer tokens, so answer "not found" as JSON
  // instead of letting the SPA fallback below serve index.html with a 200.
  app.use('/.well-known', (_req, res) => {
    res.status(404).json({ error: { code: 'NOT_FOUND', message: 'No such endpoint', retryable: false, next_actions: [] } });
  });
  // ---------- web app (built SPA), after API routes ----------
  const webDist = resolve(REPO_ROOT, 'apps/web/dist');
  if (existsSync(webDist)) {
    app.use(express.static(webDist, { index: false, maxAge: '1h' }));
    app.get(/^\/(?!api\/|mcp).*/, (_req, res) => res.sendFile(resolve(webDist, 'index.html')));
  }

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: { code: 'NOT_FOUND', message: 'No such endpoint', retryable: false, next_actions: [] } });
  });

  // ---------- errors ----------
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if ((err as { type?: string }).type === 'entity.parse.failed')
      return res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Malformed JSON body', retryable: false, next_actions: [] } });
    if ((err as { type?: string }).type === 'entity.too.large')
      return res.status(413).json({ error: { code: 'VALIDATION_ERROR', message: 'Body too large', retryable: false, next_actions: [] } });
    const env = toErrorEnvelope(err);
    if (env.error.code === 'INTERNAL_ERROR') log('unhandled error', err);
    res.status(HTTP_STATUS[env.error.code] ?? 422).json(env);
  });

  return {
    app,
    close: () => {
      ctx.events.off('cart', notifyGroup);
      ctx.events.off('order', notifyGroup);
      return mcp.close();
    },
  };
}
