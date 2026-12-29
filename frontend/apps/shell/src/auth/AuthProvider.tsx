import { useCallback, useEffect, useRef, useState } from 'react';
import type { AuthResponse, AuthUser } from '@finance-ready/shared-types';
import { clearApiCache, setCacheOwner } from '../apiCache';
import { AuthContext } from './authContext';
import {
  login as apiLogin,
  logout as apiLogout,
  refreshSession as apiRefreshSession,
  SessionInvalidError,
} from './authApi';
import { authStorage } from './authStorage';
import { SessionExpiredDialog } from './SessionExpiredDialog';

const WARNING_LEAD_MS = 5 * 60 * 1000;
const ACTIVITY_REFRESH_INTERVAL_MS = 60 * 1000;

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [token, setToken] = useState<string | null>(null);
  // After an explicit logout there is no session to restore, so there is nothing to load.
  const [isLoading, setIsLoading] = useState(() => !authStorage.wasLoggedOut());
  const [showExpirationWarning, setShowExpirationWarning] = useState(false);
  // Expired: the session is over, but the screen stays mounted until the person signs in or out.
  const [isExpired, setIsExpired] = useState(false);
  const warningTimerRef = useRef<number | null>(null);
  const expirationTimerRef = useRef<number | null>(null);
  const lastRefreshAtRef = useRef(0);
  const refreshPromiseRef = useRef<Promise<AuthResponse> | null>(null);
  const sessionGenerationRef = useRef(0);

  const cancelSessionTimers = useCallback(() => {
    if (warningTimerRef.current !== null) {
      window.clearTimeout(warningTimerRef.current);
      warningTimerRef.current = null;
    }
    if (expirationTimerRef.current !== null) {
      window.clearTimeout(expirationTimerRef.current);
      expirationTimerRef.current = null;
    }
  }, []);

  const clearSession = useCallback(() => {
    sessionGenerationRef.current += 1;
    clearApiCache();
    cancelSessionTimers();
    setShowExpirationWarning(false);
    setIsExpired(false);
    setToken(null);
    setUser(null);
  }, [cancelSessionTimers]);

  const expireSession = useCallback(() => {
    sessionGenerationRef.current += 1;
    authStorage.markLoggedOut();
    clearApiCache();
    cancelSessionTimers();
    setShowExpirationWarning(false);
    setIsExpired(true);
  }, [cancelSessionTimers]);

  const scheduleSessionTimers = useCallback(
    (sessionExpiresAt: string, accessToken: string): boolean => {
      cancelSessionTimers();
      setShowExpirationWarning(false);
      const expiresAtMs = Date.parse(sessionExpiresAt);
      const remaining = expiresAtMs - Date.now();
      if (!Number.isFinite(expiresAtMs) || remaining <= 0) {
        clearSession();
        return false;
      }

      const warningDelay = Math.max(0, remaining - WARNING_LEAD_MS);
      warningTimerRef.current = window.setTimeout(
        () => setShowExpirationWarning(true),
        warningDelay,
      );
      expirationTimerRef.current = window.setTimeout(() => {
        expireSession();
        void apiLogout(accessToken).catch(() => undefined);
      }, remaining);
      return true;
    },
    [cancelSessionTimers, clearSession, expireSession],
  );

  const applyAuthResponse = useCallback(
    (response: AuthResponse) => {
      if (!scheduleSessionTimers(response.session_expires_at, response.access_token)) {
        throw new Error('Sesion invalida');
      }
      lastRefreshAtRef.current = Date.now();
      authStorage.clearLogoutMarker();
      setCacheOwner(response.user.id);
      setIsExpired(false);
      setToken(response.access_token);
      setUser(response.user);
    },
    [scheduleSessionTimers],
  );

  const refreshCurrentSession = useCallback(async () => {
    if (refreshPromiseRef.current) return refreshPromiseRef.current;

    const generation = sessionGenerationRef.current;
    const refreshPromise = apiRefreshSession()
      .then((response) => {
        if (generation === sessionGenerationRef.current) {
          applyAuthResponse(response);
        }
        return response;
      })
      .finally(() => {
        refreshPromiseRef.current = null;
      });
    refreshPromiseRef.current = refreshPromise;
    return refreshPromise;
  }, [applyAuthResponse]);

  // A network or server hiccup must not throw the user out and lose a half-filled form;
  // the expiration timer still closes a session that can no longer be renewed.
  const handleRefreshError = useCallback(
    (error: unknown) => {
      if (error instanceof SessionInvalidError) return expireSession();
      lastRefreshAtRef.current = Date.now(); // wait before retrying
    },
    [expireSession],
  );

  useEffect(() => {
    authStorage.clear();
    if (authStorage.wasLoggedOut()) return cancelSessionTimers;
    let cancelled = false;

    refreshCurrentSession()
      .catch(() => {
        if (!cancelled) clearSession();
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false);
      });

    return () => {
      cancelled = true;
      cancelSessionTimers();
    };
  }, [cancelSessionTimers, clearSession, refreshCurrentSession]);

  useEffect(() => {
    if (!user || isExpired) return;

    const handleActivity = () => {
      if (Date.now() - lastRefreshAtRef.current < ACTIVITY_REFRESH_INTERVAL_MS) return;
      void refreshCurrentSession().catch(handleRefreshError);
    };
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') handleActivity();
    };

    document.addEventListener('pointerdown', handleActivity);
    document.addEventListener('keydown', handleActivity);
    document.addEventListener('scroll', handleActivity, { passive: true });
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      document.removeEventListener('pointerdown', handleActivity);
      document.removeEventListener('keydown', handleActivity);
      document.removeEventListener('scroll', handleActivity);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [handleRefreshError, isExpired, refreshCurrentSession, user]);

  const login = useCallback(
    async (email: string, password: string, reactivateAccount = false, rememberMe = false) => {
      const response = await apiLogin({
        email,
        password,
        reactivate_account: reactivateAccount,
        remember_me: rememberMe,
      });
      applyAuthResponse(response);
    },
    [applyAuthResponse],
  );

  const logout = useCallback(() => {
    const currentToken = token;
    authStorage.markLoggedOut();
    clearSession();
    if (currentToken) void apiLogout(currentToken).catch(() => undefined);
  }, [clearSession, token]);

  const updateUser = useCallback((nextUser: AuthUser) => {
    setUser(nextUser);
  }, []);

  const continueSession = useCallback(() => {
    void refreshCurrentSession().catch(handleRefreshError);
  }, [handleRefreshError, refreshCurrentSession]);

  return (
    <AuthContext.Provider
      value={{
        user,
        token,
        isAuthenticated: !!user,
        isLoading,
        login,
        logout,
        updateUser,
      }}
    >
      <div className="contents" inert={isExpired}>
        {children}
      </div>
      {isExpired && user ? (
        <SessionExpiredDialog
          email={user.email}
          onLogin={(password) => login(user.email, password)}
          onLogout={logout}
        />
      ) : null}
      {showExpirationWarning && user ? (
        <div
          aria-labelledby="session-expiration-title"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 p-4"
          role="alertdialog"
        >
          <div className="w-full max-w-md rounded-xl bg-white p-6 shadow-xl">
            <h2 className="text-lg font-semibold text-slate-950" id="session-expiration-title">
              Tu sesión está por expirar
            </h2>
            <p className="mt-2 text-sm text-slate-600">
              Por seguridad, cerraremos tu sesión tras 30 minutos sin actividad.
            </p>
            <div className="mt-6 flex justify-end gap-3">
              <button
                className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700"
                onClick={logout}
                type="button"
              >
                Cerrar sesión
              </button>
              <button
                className="rounded-lg bg-sky-600 px-4 py-2 text-sm font-medium text-white"
                onClick={continueSession}
                type="button"
              >
                Continuar sesión
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </AuthContext.Provider>
  );
}
