import type { NextFunction, Request, Response } from 'express';
import { verifyApiToken, verifySession, type CommerceContext } from '@twiggy/commerce';
import type { ServerConfig } from './config.js';

export const SESSION_COOKIE = 'twg_session';

export interface AuthedRequest extends Request {
  userId?: string;
  authVia?: 'session' | 'bearer';
  auth?: {
    token: string;
    clientId: string;
    scopes: string[];
    expiresAt?: number;
    extra?: Record<string, unknown>;
  };
}

export function bearerToken(req: Request): string | null {
  const h = req.headers.authorization;
  if (!h) return null;
  const m = /^Bearer\s+(.+)$/i.exec(h.trim());
  return m ? m[1].trim() : null;
}

function unauthorized(res: Response, message: string, bearer: boolean) {
  if (bearer) res.setHeader('WWW-Authenticate', 'Bearer realm="twiggy", error="invalid_token"');
  res.status(401).json({ error: { code: 'UNAUTHORIZED', message, retryable: false, next_actions: [] } });
}

/** Bearer-only auth, used by /mcp. Every request is authenticated independently. */
export function requireBearer(ctx: CommerceContext) {
  return async (req: AuthedRequest, res: Response, next: NextFunction) => {
    const token = bearerToken(req);
    if (!token) return unauthorized(res, 'Missing bearer token. Get one from POST /api/eval/token or the Twiggy web app.', true);
    const v = await verifyApiToken(ctx, token);
    if (!v) return unauthorized(res, 'Invalid, expired or revoked token', true);
    req.userId = v.userId;
    req.authVia = 'bearer';
    req.auth = {
      token,
      clientId: v.userId,
      scopes: ['mcp'],
      expiresAt: Math.floor(v.expiresAt.getTime() / 1000),
      extra: { userId: v.userId },
    };
    next();
  };
}

/** Session cookie or bearer token. Cookie-authenticated writes need a trusted origin. */
export function requireUser(ctx: CommerceContext, config: ServerConfig) {
  return async (req: AuthedRequest, res: Response, next: NextFunction) => {
    const token = bearerToken(req);
    if (token) {
      const v = await verifyApiToken(ctx, token);
      if (!v) return unauthorized(res, 'Invalid, expired or revoked token', true);
      req.userId = v.userId;
      req.authVia = 'bearer';
      return next();
    }
    const cookie = (req as Request & { cookies?: Record<string, string> }).cookies?.[SESSION_COOKIE];
    if (cookie) {
      const userId = await verifySession(ctx, cookie);
      if (userId) {
        if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && !trustedBrowserWrite(req, config))
          return res.status(403).json({ error: { code: 'UNAUTHORIZED', message: 'Cross-site request rejected', retryable: false, next_actions: [] } });
        req.userId = userId;
        req.authVia = 'session';
        return next();
      }
    }
    unauthorized(res, 'Log in or provide a bearer token', false);
  };
}

/** CSRF defence for cookie writes: same-origin Origin header plus a custom header. */
export function trustedBrowserWrite(req: Request, config: ServerConfig): boolean {
  const origin = req.headers.origin;
  if (origin && !config.allowedOrigins.includes(origin)) return false;
  return req.headers['x-twiggy-client'] === 'web';
}

export function originAllowed(req: Request, config: ServerConfig): boolean {
  const origin = req.headers.origin;
  return !origin || config.allowedOrigins.includes(origin);
}
