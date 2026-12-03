import { useEffect, useState } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { HashRouter, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { MasterUrlProvider, useMasterUrl } from './providers/MasterUrlProvider';
import { useAuthStore } from './stores/auth.store';
import { useConnectionStore } from './stores/connection.store';
import { useSocket } from './hooks/useSocket';
import { checkServerHealth } from './lib/network';
import { AppShell } from './components/layout/AppShell';
import { ConnectionDiagnostics } from './components/ConnectionDiagnostics';
import { ToastViewport } from './components/ToastViewport';
import { Button } from './components/ui/button';
import { LoginPage } from './pages/LoginPage';
import { ServerSetupPage } from './pages/ServerSetupPage';
import { HomePage } from './pages/HomePage';
import { NewOrderPage } from './pages/NewOrderPage';
import { OrderDetailPage } from './pages/OrderDetailPage';
import { MenuPage } from './pages/MenuPage';
import { SettingsPage } from './pages/SettingsPage';

const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: false } },
});

const HEALTH_RETRY_MS = 5000;

function BootScreen({ label, children }: { label: string; children?: React.ReactNode }) {
  return (
    <div className="min-h-screen bg-background flex flex-col items-center justify-center gap-6">
      <div className="text-muted-foreground font-semibold uppercase tracking-widest text-xs animate-pulse">
        {label}
      </div>
      {children}
    </div>
  );
}

function AuthedApp() {
  useSocket();
  return (
    <AppShell>
      <Routes>
        <Route path="/" element={<HomePage />} />
        <Route path="/orders/new" element={<NewOrderPage />} />
        <Route path="/orders/:id" element={<OrderDetailPage />} />
        <Route path="/tables" element={<Navigate to="/" replace />} />
        <Route path="/menu" element={<MenuPage />} />
        <Route path="/settings" element={<SettingsPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </AppShell>
  );
}

function RequireSetup({ children }: { children: React.ReactNode }) {
  const { masterUrl, loading } = useMasterUrl();
  const location = useLocation();

  if (loading) return <BootScreen label="Sozlamalar yuklanmoqda..." />;

  if (!masterUrl && location.pathname !== '/server-setup') {
    return <Navigate to="/server-setup" replace />;
  }

  if (masterUrl && location.pathname === '/server-setup') {
    return <Navigate to="/" replace />;
  }

  return <>{children}</>;
}

function HealthCheckGate({ children }: { children: React.ReactNode }) {
  const { masterUrl, clearMasterUrl } = useMasterUrl();
  const markSuccessfulContact = useConnectionStore((s) => s.markSuccessfulContact);
  const setStatus = useConnectionStore((s) => s.setStatus);
  // The address the server last answered on. The app opens once it equals the
  // configured one, and a later outage is the socket's to report, not this gate's.
  const [reachedUrl, setReachedUrl] = useState<string | null>(null);
  const [unreachable, setUnreachable] = useState(false);

  // A waiter PC that boots before the till must wait for it, not forget it:
  // a failed check keeps the address and the login and tries again until the
  // server answers. Only the waiter's own button clears the address.
  useEffect(() => {
    if (!masterUrl) return;

    let active = true;
    let retryTimer: number | undefined;
    setUnreachable(false);

    const attempt = () => {
      retryTimer = undefined;
      void checkServerHealth(masterUrl).then(
        () => {
          if (!active) return;
          markSuccessfulContact();
          setStatus('online');
          setReachedUrl(masterUrl);
        },
        () => {
          if (!active) return;
          setStatus('unreachable');
          setUnreachable(true);
          retryTimer = window.setTimeout(attempt, HEALTH_RETRY_MS);
        },
      );
    };
    attempt();

    return () => {
      active = false;
      if (retryTimer !== undefined) window.clearTimeout(retryTimer);
    };
  }, [masterUrl, markSuccessfulContact, setStatus]);

  if (masterUrl && reachedUrl !== masterUrl) {
    if (!unreachable) return <BootScreen label="Ulanilmoqda..." />;
    return (
      <BootScreen label="Server topilmadi. Qayta ulanilmoqda…">
        <Button variant="outline" onClick={() => void clearMasterUrl()}>
          Server manzilini o&apos;zgartirish
        </Button>
      </BootScreen>
    );
  }

  return <>{children}</>;
}

function Routed() {
  const token = useAuthStore((s) => s.token);
  const { masterUrl } = useMasterUrl();
  const location = useLocation();
  const navigate = useNavigate();

  // If unauthenticated and not on login/server-setup, redirect.
  useEffect(() => {
    if (!masterUrl) return;
    if (!token && location.pathname !== '/login' && location.pathname !== '/server-setup') {
      navigate('/login', { replace: true });
    }
  }, [token, masterUrl, location.pathname, navigate]);

  return (
    <Routes>
      <Route path="/server-setup" element={<ServerSetupPage />} />
      <Route path="/login" element={<LoginPage />} />
      <Route path="/*" element={token ? <AuthedApp /> : <Navigate to="/login" replace />} />
    </Routes>
  );
}

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <MasterUrlProvider>
        <HashRouter>
          <RequireSetup>
            <HealthCheckGate>
              <Routed />
            </HealthCheckGate>
          </RequireSetup>
          <ToastViewport />
          <ConnectionDiagnostics />
        </HashRouter>
      </MasterUrlProvider>
    </QueryClientProvider>
  );
}
