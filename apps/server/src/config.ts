import { loadEnv } from '@twiggy/db';

export interface ServerConfig {
  port: number;
  publicBaseUrl: string;
  allowedOrigins: string[];
  allowedHosts: string[];
  evalTokenTtlMs: number;
  evalTokenRatePerMinute: number;
  /** Signup/login attempts per IP per minute. Default 20. */
  authRatePerMinute?: number;
  simulatorOffsetsSeconds: [number, number, number, number];
  simulatorTickMs: number;
  openHoursPolicy: 'enforce' | 'ignore';
  secureCookies: boolean;
  trustProxy: boolean;
}

function list(v: string | undefined): string[] {
  return (v ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

export function loadServerConfig(): ServerConfig {
  loadEnv();
  const offsets = list(process.env.SIMULATOR_OFFSETS_SECONDS || '20,50,90,130').map(Number);
  if (offsets.length !== 4 || offsets.some((n) => !Number.isFinite(n) || n < 0) || offsets.some((n, i) => i > 0 && n <= offsets[i - 1]))
    throw new Error('SIMULATOR_OFFSETS_SECONDS must be 4 increasing non-negative numbers');
  const publicBaseUrl = (process.env.PUBLIC_BASE_URL ?? process.env.RENDER_EXTERNAL_URL ?? `http://localhost:${process.env.PORT ?? 3000}`).replace(/\/$/, '');
  const policy = (process.env.OPEN_HOURS_POLICY ?? 'ignore') as 'enforce' | 'ignore';
  if (policy !== 'enforce' && policy !== 'ignore') throw new Error('OPEN_HOURS_POLICY must be enforce or ignore');
  return {
    port: Number(process.env.PORT ?? 3000),
    publicBaseUrl,
    allowedOrigins: list(process.env.ALLOWED_ORIGINS).concat(new URL(publicBaseUrl).origin),
    allowedHosts: list(process.env.ALLOWED_HOSTS),
    evalTokenTtlMs: Number(process.env.EVAL_TOKEN_TTL_HOURS ?? 72) * 3600_000,
    evalTokenRatePerMinute: Number(process.env.EVAL_TOKEN_RATE_PER_MINUTE ?? 120),
    authRatePerMinute: Number(process.env.AUTH_RATE_PER_MINUTE ?? 20),
    simulatorOffsetsSeconds: offsets as [number, number, number, number],
    simulatorTickMs: Number(process.env.SIMULATOR_TICK_MS ?? 2000),
    openHoursPolicy: policy,
    secureCookies: publicBaseUrl.startsWith('https://'),
    trustProxy: process.env.TRUST_PROXY !== 'false',
  };
}
