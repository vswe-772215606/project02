import { useEffect, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useAuthStore } from '../stores/auth.store';
import { useConnectionStore } from '../stores/connection.store';
import { useToastStore } from '../stores/toast.store';
import { useMasterUrl } from '../providers/MasterUrlProvider';
import { checkServerHealth } from '../lib/network';
import {
  connectSocketClient,
  disconnectSocketClient,
  getSocketClient,
  hasSocketClientForToken,
  reconnectSocketClient,
} from '../lib/socket-client';
import {
  INVALIDATING_SOCKET_EVENTS,
  RECONNECT_INVALIDATIONS,
  SOCKET_INVALIDATIONS,
  shutdownNotice,
  type QueryKey,
} from '../lib/socket-events';

export function useSocket(): void {
  const token = useAuthStore((s) => s.token);
  const forceLogout = useAuthStore((s) => s.forceLogout);
  const { masterUrl } = useMasterUrl();
  const setStatus = useConnectionStore((s) => s.setStatus);
  const markOnline = useConnectionStore((s) => s.markOnline);
  const showToast = useToastStore((s) => s.show);
  const qc = useQueryClient();

  const queryClientRef = useRef(qc);
  const setStatusRef = useRef(setStatus);
  const markOnlineRef = useRef(markOnline);
  const forceLogoutRef = useRef(forceLogout);
  const showToastRef = useRef(showToast);
  const masterUrlRef = useRef<string | null>(masterUrl);

  queryClientRef.current = qc;
  setStatusRef.current = setStatus;
  markOnlineRef.current = markOnline;
  forceLogoutRef.current = forceLogout;
  showToastRef.current = showToast;
  masterUrlRef.current = masterUrl;

  useEffect(() => {
    if (!token || !masterUrl) {
      disconnectSocketClient();
      return;
    }

    if (hasSocketClientForToken(token, masterUrl)) {
      const current = getSocketClient();
      if (current && !current.connected) {
        setStatusRef.current('reconnecting');
        reconnectSocketClient();
      }
      return;
    }

    let authFailed = false;
    let failedAttempts = 0;
    setStatusRef.current('connecting');
    const nextSocket = connectSocketClient(token, masterUrl);

    const failAuth = (message?: string) => {
      authFailed = true;
      setStatusRef.current('auth-failed');
      forceLogoutRef.current(message ?? 'Sessiya tugadi. Iltimos qaytadan kiring.');
    };

    const invalidate = (keys: readonly QueryKey[]) => {
      for (const queryKey of keys) {
        void queryClientRef.current.invalidateQueries({ queryKey });
      }
    };

    // Events are missed while the socket is down, so every connect after the
    // first refetches what they would have announced.
    let connectedBefore = false;
    nextSocket.on('connect', () => {
      failedAttempts = 0;
      markOnlineRef.current();
      if (connectedBefore) invalidate(RECONNECT_INVALIDATIONS);
      connectedBefore = true;
    });

    nextSocket.on('disconnect', (reason) => {
      if (authFailed) return;
      if (reason === 'io client disconnect') return;
      setStatusRef.current('reconnecting');
    });

    nextSocket.on('connect_error', (error) => {
      if (authFailed) return;
      if (error.message === 'UNAUTHORIZED' || error.message.includes('UNAUTHORIZED')) {
        failAuth();
        return;
      }

      failedAttempts += 1;
      if (failedAttempts < 5) {
        setStatusRef.current('reconnecting');
        return;
      }

      const url = masterUrlRef.current;
      if (!url) {
        setStatusRef.current('unreachable');
        return;
      }

      void checkServerHealth(url, 3000)
        .then(() => {
          if (!authFailed) setStatusRef.current('reconnecting');
        })
        .catch(() => {
          if (!authFailed) setStatusRef.current('unreachable');
        });
    });

    nextSocket.on('auth:kicked', (payload?: { message?: string }) => {
      failAuth(payload?.message);
    });

    // The master says why before it restarts for an update; without this the
    // waiter only sees the connection die.
    nextSocket.on('server:shutdown', (payload?: unknown) => {
      const notice = shutdownNotice(payload);
      if (notice) showToastRef.current(notice, 'warning');
    });

    // Order, table and menu events — refetch whatever the event names. The
    // table in lib/socket-events.ts is the list of events the master emits.
    for (const event of INVALIDATING_SOCKET_EVENTS) {
      nextSocket.on(event, () => invalidate(SOCKET_INVALIDATIONS[event]));
    }
    nextSocket.on('order:closed', () => {
      showToastRef.current('Buyurtma yopildi', 'success');
    });

    return () => {
      // This effect created the socket and is the only code that listens on
      // it, so dropping every listener leaves none behind — including when
      // logout has already disconnected it and the branch below is skipped.
      authFailed = true;
      nextSocket.off();
      if (getSocketClient() === nextSocket) {
        disconnectSocketClient();
      }
    };
  }, [token, masterUrl]);
}
