import { type FormEvent, useEffect, useState } from 'react';

/**
 * Covers the app after the session expires. The screen underneath stays mounted (inert and
 * hidden), so half-filled forms survive signing in again, without storing anything in the browser.
 */
export function SessionExpiredDialog({
  email,
  onLogin,
  onLogout,
}: {
  email: string;
  onLogin: (password: string) => Promise<void>;
  onLogout: () => void;
}) {
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // Dialogs underneath close on Escape, which would throw away what was typed in them.
  useEffect(() => {
    const block = (event: KeyboardEvent) => {
      if (event.key === 'Escape') event.stopPropagation();
    };
    window.addEventListener('keydown', block, true);
    return () => window.removeEventListener('keydown', block, true);
  }, []);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      await onLogin(password);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'No se pudo iniciar sesion');
      setSubmitting(false);
    }
  };

  return (
    <div
      aria-labelledby="session-expired-title"
      aria-modal="true"
      className="fixed inset-0 z-100 flex items-center justify-center bg-background p-4"
      role="alertdialog"
    >
      <form
        className="w-full max-w-md rounded-xl border bg-card p-6 text-card-foreground shadow-xl"
        onSubmit={(event) => void submit(event)}
      >
        <h2 className="text-lg font-semibold" id="session-expired-title">
          Tu sesión expiró
        </h2>
        <p className="mt-2 text-sm text-muted-foreground">
          Ingresa tu contraseña para seguir donde estabas. Lo que escribiste sigue ahí.
        </p>
        <p className="mt-4 text-sm font-semibold">{email}</p>
        <label className="mt-3 block text-xs font-bold" htmlFor="session-password">
          Contraseña
        </label>
        <input
          autoComplete="current-password"
          autoFocus
          className="mt-1 h-10 w-full rounded-lg border bg-transparent px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          id="session-password"
          onChange={(event) => setPassword(event.target.value)}
          required
          type="password"
          value={password}
        />
        {error && (
          <p className="mt-2 text-sm font-semibold text-destructive" role="alert">
            {error}
          </p>
        )}
        <div className="mt-6 flex justify-end gap-3">
          <button
            className="rounded-lg border px-4 py-2 text-sm font-medium hover:bg-muted"
            onClick={onLogout}
            type="button"
          >
            Cerrar sesión
          </button>
          <button
            className="rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50"
            disabled={submitting}
            type="submit"
          >
            {submitting ? 'Entrando…' : 'Entrar'}
          </button>
        </div>
      </form>
    </div>
  );
}
