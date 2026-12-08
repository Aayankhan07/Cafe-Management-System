export const API_BASE: string = import.meta.env.VITE_API_BASE ?? 'http://localhost:4000/api';
export const WS_BASE: string = import.meta.env.VITE_WS_BASE ?? 'ws://localhost:4000';

export interface ApiResult<T = any> {
  ok: boolean;
  status: number;
  data: T;
}

/**
 * Authenticated JSON request against the monolith API.
 * Throws only on network failure (fetch rejects); HTTP errors are returned with ok=false.
 */
export async function apiRequest<T = any>(
  token: string | null,
  path: string,
  options: { method?: string; body?: unknown; headers?: Record<string, string> } = {},
): Promise<ApiResult<T>> {
  const headers: Record<string, string> = { ...(options.headers || {}) };
  if (token) headers['Authorization'] = `Bearer ${token}`;
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';

  const res = await fetch(`${API_BASE}${path}`, {
    method: options.method ?? 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  let data: any = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }
  return { ok: res.ok, status: res.status, data };
}

export function errorMessage(data: any, fallback: string): string {
  return data?.error?.message || fallback;
}

/** One key per payment attempt. crypto.randomUUID is unavailable outside secure contexts (plain http on a LAN IP). */
export function newIdempotencyKey(): string {
  const c: Crypto | undefined = typeof crypto !== 'undefined' ? crypto : undefined;
  if (c && typeof c.randomUUID === 'function') return c.randomUUID();
  const bytes = new Uint8Array(16);
  if (c && typeof c.getRandomValues === 'function') c.getRandomValues(bytes);
  else for (let i = 0; i < 16; i++) bytes[i] = Math.floor(Math.random() * 256);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}
