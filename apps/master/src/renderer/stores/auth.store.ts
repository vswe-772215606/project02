import { create } from 'zustand';
import { setAuthToken } from '../api/auth-token';
import { disconnectSocketClient } from '../lib/socket-client';

type User = { id: string; role: string; fullName: string };

const MUST_CHANGE_KEY = 'auth_must_change_password';

type State = {
  user: User | null;
  token: string | null;
  logoutMessage: string | null;
  /** The login used a first-start password, which is public: the shell says so until it is changed. */
  mustChangePassword: boolean;
  setAuth: (token: string, user: User, mustChangePassword?: boolean) => void;
  clearMustChangePassword: () => void;
  clearAuth: () => void;
  forceLogout: (message?: string) => void;
  clearLogoutMessage: () => void;
};

export const useAuthStore = create<State>((set) => ({
  user: null,
  token: null,
  logoutMessage: null,
  mustChangePassword: false,
  setAuth: (token, user, mustChangePassword = false) => {
    setAuthToken(token);
    localStorage.setItem('auth_token', token);
    localStorage.setItem('auth_user', JSON.stringify(user));
    if (mustChangePassword) localStorage.setItem(MUST_CHANGE_KEY, '1');
    else localStorage.removeItem(MUST_CHANGE_KEY);
    set({ token, user, logoutMessage: null, mustChangePassword });
  },
  clearMustChangePassword: () => {
    localStorage.removeItem(MUST_CHANGE_KEY);
    set({ mustChangePassword: false });
  },
  clearAuth: () => {
    disconnectSocketClient();
    setAuthToken(null);
    localStorage.removeItem('auth_token');
    localStorage.removeItem('auth_user');
    localStorage.removeItem(MUST_CHANGE_KEY);
    set({ token: null, user: null, logoutMessage: null, mustChangePassword: false });
  },
  forceLogout: (message = "Sessiya tugadi. Iltimos qaytadan kiring.") => {
    disconnectSocketClient();
    setAuthToken(null);
    localStorage.removeItem('auth_token');
    localStorage.removeItem('auth_user');
    localStorage.removeItem(MUST_CHANGE_KEY);
    if (typeof window !== 'undefined') {
      window.location.hash = '#/';
    }
    set({ token: null, user: null, logoutMessage: message, mustChangePassword: false });
  },
  clearLogoutMessage: () => set({ logoutMessage: null }),
}));

// On boot, hydrate from localStorage
const savedToken = localStorage.getItem('auth_token');
const savedUser = localStorage.getItem('auth_user');
if (savedToken && savedUser) {
  try {
    setAuthToken(savedToken);
    useAuthStore.setState({
      token: savedToken,
      user: JSON.parse(savedUser),
      mustChangePassword: localStorage.getItem(MUST_CHANGE_KEY) === '1',
    });
  } catch {
    localStorage.removeItem('auth_token');
    localStorage.removeItem('auth_user');
  }
}
