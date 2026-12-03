import { requireMasterUrl } from '../lib/env';
import { withRequestTimeout } from '../lib/request-timeout';
import { useAuthStore } from '../stores/auth.store';

type RequestOptions = {
  method: string;
  body?: unknown;
};

async function request<T>(path: string, options: RequestOptions): Promise<T> {
  const token = useAuthStore.getState().token;
  const masterUrl = requireMasterUrl();

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  // The limit covers the body too: a server that sends headers and then stalls
  // is as unreachable as one that never answers. A timeout or a transport
  // failure throws the network error from here, before any status is looked
  // at, so it can never be read as a 401.
  const { response, text } = await withRequestTimeout(async (signal) => {
    const res = await fetch(`${masterUrl}${path}`, {
      method: options.method,
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      signal,
    });
    return { response: res, text: await res.text() };
  });

  const json = text ? (JSON.parse(text) as unknown) : null;

  if (response.status === 401 && token) {
    useAuthStore.getState().forceLogout("Sessiya tugadi. Iltimos qaytadan kiring.");
  }

  if (!response.ok) {
    const errBody = (json as { error?: { code?: string; message?: string; details?: unknown } } | null)?.error;
    const code = errBody?.code ?? 'UNKNOWN';
    const message = errBody?.message ?? `HTTP ${response.status}`;
    const err = new Error(message) as Error & { code?: string; details?: unknown; status?: number };
    err.code = code;
    err.details = errBody?.details;
    err.status = response.status;
    throw err;
  }

  return json as T;
}

export const api = {
  get: <T>(path: string) => request<T>(path, { method: 'GET' }),
  post: <T>(path: string, body?: unknown) => request<T>(path, { method: 'POST', body }),
  put: <T>(path: string, body?: unknown) => request<T>(path, { method: 'PUT', body }),
  patch: <T>(path: string, body?: unknown) => request<T>(path, { method: 'PATCH', body }),
  delete: <T>(path: string) => request<T>(path, { method: 'DELETE' }),
};
