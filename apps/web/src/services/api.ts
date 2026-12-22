/**
 * Same-origin API client. Cookie authentication plus the `x-twiggy-client: web`
 * header the server requires for browser writes (CSRF guard).
 */
export const webHeaders = { 'content-type': 'application/json', 'x-twiggy-client': 'web' } as const;

export class ApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly code?: string,
    public readonly details?: Record<string, unknown>,
  ) {
    super(message);
  }
}

export async function api<T = any>(
  path: string,
  options: { body?: unknown; method?: string; signal?: AbortSignal } = {},
): Promise<T> {
  const method = options.method ?? (options.body !== undefined ? 'POST' : 'GET');
  let r: Response;
  try {
    r = await fetch('/api/' + path, {
      method,
      headers: webHeaders,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      signal: options.signal,
      credentials: 'same-origin',
    });
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw e;
    throw new ApiError('Could not reach Twiggy. Check your connection and try again.', 0, 'OFFLINE');
  }
  const data = await r.json().catch(() => ({}));
  if (!r.ok) {
    const err = data?.error;
    throw new ApiError(
      err?.message ?? (r.status === 401 ? 'Please sign in again.' : r.status === 429 ? 'Too many requests. Please wait a moment.' : 'Could not complete that request.'),
      r.status,
      err?.code,
      err?.details,
    );
  }
  return data as T;
}

/** Builds a query string, skipping empty values. Arrays are comma-joined (server coerces them). */
export function query(params: Record<string, string | number | boolean | string[] | undefined | null>): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null || v === '' || v === false) continue;
    if (Array.isArray(v)) {
      if (v.length) q.set(k, v.join(','));
    } else q.set(k, String(v));
  }
  const s = q.toString();
  return s ? '?' + s : '';
}
