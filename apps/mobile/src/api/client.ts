import { getMasterUrl } from '../lib/env';
import { withRequestTimeout } from '../lib/request-timeout';
import { useConnectionStore } from '../stores/connection.store';
import { isSessionLoss } from './session-loss';

let authToken: string | null = null;
let onUnauthorized: (() => void) | null = null;

export function setAuthToken(token: string | null) {
  authToken = token;
}

export function setUnauthorizedHandler(cb: () => void) {
  onUnauthorized = cb;
}

export const api = {
  async request<T>(path: string, options: RequestInit = {}): Promise<T> {
    const headers = new Headers(options.headers);
    const masterUrl = getMasterUrl();
    if (!masterUrl) {
      throw Object.assign(new Error('MASTER_URL_NOT_CONFIGURED'), { code: 'MASTER_URL_NOT_CONFIGURED' });
    }

    const sentToken = authToken !== null && authToken !== '';
    if (authToken) {
      headers.set('Authorization', `Bearer ${authToken}`);
    }
    headers.set('Content-Type', 'application/json');

    // The limit covers the body too. A timeout or a transport failure throws
    // the network error from here, before any status is looked at, so it can
    // never be read as a lost session.
    const { response, text } = await withRequestTimeout(async (signal) => {
      const res = await fetch(`${masterUrl}${path}`, {
        ...options,
        headers,
        signal,
      });
      // A lost session is decided by the status alone; its body is not read.
      const body = isSessionLoss(res.status, sentToken) ? '' : await res.text();
      return { response: res, text: body };
    });

    if (isSessionLoss(response.status, sentToken)) {
      useConnectionStore.getState().setStatus('auth-failed');
      onUnauthorized?.();
      throw Object.assign(new Error('UNAUTHORIZED'), { code: 'UNAUTHORIZED' });
    }

    let data: unknown;
    try {
      data = JSON.parse(text);
    } catch {
      throw Object.assign(
        new Error(`Server error (${response.status})`),
        { code: 'SERVER_ERROR' }
      );
    }

    if (!response.ok) {
      const error = typeof data === 'object' && data !== null
        ? (data as { error?: Record<string, unknown> }).error
        : undefined;
      // The server's own `{ code, message, details }`, plus the HTTP status.
      throw { ...(error || { message: 'Unknown error' }), status: response.status };
    }

    return data as T;
  },

  get<T>(path: string) {
    return this.request<T>(path);
  },

  post<T>(path: string, body?: any) {
    return this.request<T>(path, {
      method: 'POST',
      body: body ? JSON.stringify(body) : undefined,
    });
  },

  patch<T>(path: string, body?: any) {
    return this.request<T>(path, {
      method: 'PATCH',
      body: body ? JSON.stringify(body) : undefined,
    });
  },

  delete<T>(path: string) {
    return this.request<T>(path, { method: 'DELETE' });
  },
};
