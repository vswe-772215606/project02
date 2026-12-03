import { useEffect } from 'react';
import { io, Socket } from 'socket.io-client';
import { useQueryClient } from '@tanstack/react-query';
import { useAuthStore } from '../stores/auth.store';
import { useConnectionStore } from '../stores/connection.store';
import { useToastStore } from '../stores/toast.store';
import { checkServerHealth } from '../lib/network';
import { getMasterUrl } from '../lib/env';
import {
  INVALIDATING_SOCKET_EVENTS,
  RECONNECT_INVALIDATIONS,
  SOCKET_INVALIDATIONS,
  shutdownNotice,
  type QueryKey,
} from '../lib/socket-events';
import { useSettingsStore } from '../stores/settings.store';

let socket: Socket | null = null;

export function useSocket() {
  const token = useAuthStore((s) => s.token);
  const clearAuth = useAuthStore((s) => s.clearAuth);
  const serverUrl = useSettingsStore((s) => s.serverUrl);
  const setStatus = useConnectionStore((s) => s.setStatus);
  const markOnline = useConnectionStore((s) => s.markOnline);
  const showToast = useToastStore((s) => s.show);
  const qc = useQueryClient();

  useEffect(() => {
    const masterUrl = getMasterUrl();

    if (!token || !masterUrl) {
      if (socket) {
        socket.off();
        socket.disconnect();
        socket = null;
      }
      return;
    }

    let authFailed = false;
    let failedAttempts = 0;
    setStatus('connecting');

    const nextSocket = io(masterUrl, {
      auth: { token },
      reconnection: true,
      reconnectionDelay: 500,
      reconnectionDelayMax: 5000,
    });
    socket = nextSocket;

    // This effect created the socket and is the only code that listens on it,
    // so dropping every listener leaves none behind.
    const closeSocket = () => {
      nextSocket.off();
      nextSocket.disconnect();
      if (socket === nextSocket) {
        socket = null;
      }
    };

    const failAuth = () => {
      authFailed = true;
      setStatus('auth-failed');
      void clearAuth();
      closeSocket();
    };

    const invalidate = (keys: readonly QueryKey[]) => {
      for (const queryKey of keys) {
        void qc.invalidateQueries({ queryKey });
      }
    };

    // Events are missed while the socket is down, so every connect after the
    // first refetches what they would have announced.
    let connectedBefore = false;
    nextSocket.on('connect', () => {
      failedAttempts = 0;
      markOnline();
      if (connectedBefore) invalidate(RECONNECT_INVALIDATIONS);
      connectedBefore = true;
    });
    nextSocket.on('disconnect', () => {
      if (!authFailed) {
        setStatus('reconnecting');
      }
    });
    nextSocket.on('auth:kicked', () => {
      failAuth();
    });
    nextSocket.on('connect_error', (error) => {
      if (error.message.includes('UNAUTHORIZED')) {
        failAuth();
        return;
      }

      failedAttempts += 1;
      if (failedAttempts < 5) {
        setStatus('reconnecting');
        return;
      }

      void checkServerHealth(masterUrl, 3000)
        .then(() => {
          if (!authFailed) {
            setStatus('reconnecting');
          }
        })
        .catch(() => {
          if (!authFailed) {
            setStatus('unreachable');
          }
        });
    });

    // The master says why before it restarts for an update; without this the
    // waiter only sees the connection die.
    nextSocket.on('server:shutdown', (payload?: unknown) => {
      const notice = shutdownNotice(payload);
      if (notice) showToast(notice, 'warning');
    });

    // Order, table and menu events — refetch whatever the event names. The
    // table in lib/socket-events.ts is the list of events the master emits.
    for (const event of INVALIDATING_SOCKET_EVENTS) {
      nextSocket.on(event, () => invalidate(SOCKET_INVALIDATIONS[event]));
    }

    return () => {
      authFailed = true;
      closeSocket();
    };
  }, [clearAuth, markOnline, qc, serverUrl, setStatus, showToast, token]);

}
