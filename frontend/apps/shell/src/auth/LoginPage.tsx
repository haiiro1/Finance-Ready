import { type FormEvent, useState } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { usePageTitle } from '../seo/usePageTitle';
import { Field, Notice, PasswordField } from './AuthFields';
import { AuthLayout } from './AuthLayout';
import { AccountPendingDeletionError } from './authApi';
import { AUTH_LINK, AUTH_SUBMIT } from './authUi';
import { useAuth } from './useAuth';

const _UNVERIFIED_MSG = 'Primero confirma tu correo.';

export function LoginPage() {
  usePageTitle('Entrar');
  const { isAuthenticated, isLoading, login } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const [error, setError] = useState<string | null>(null);
  const [unverifiedEmail, setUnverifiedEmail] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [pendingDeletion, setPendingDeletion] = useState<string | null>(null);
  const accountDeletionScheduledFor = (
    location.state as { accountDeletionScheduledFor?: string } | null
  )?.accountDeletionScheduledFor;

  if (isLoading) return null;
  if (isAuthenticated) return <Navigate to="/dashboard" replace />;

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const email = (form.elements.namedItem('email') as HTMLInputElement).value;
    const password = (form.elements.namedItem('password') as HTMLInputElement).value;
    const rememberMe = (form.elements.namedItem('remember') as HTMLInputElement).checked;
    const reactivateAccount = pendingDeletion !== null;
    setError(null);
    setUnverifiedEmail(null);
    setPendingDeletion(null);
    setSubmitting(true);
    try {
      await login(email, password, reactivateAccount, rememberMe);
      navigate('/dashboard', { replace: true });
    } catch (err) {
      if (err instanceof AccountPendingDeletionError) {
        setPendingDeletion(err.deletionScheduledFor);
      }
      const msg =
        err instanceof Error ? err.message : 'No pudimos iniciar tu sesión. Intenta de nuevo.';
      if (msg === _UNVERIFIED_MSG) setUnverifiedEmail(email);
      setError(msg);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <AuthLayout
      says="Te guardé todo tal como lo dejaste."
      title="Entrar"
      subtitle="Sigue donde quedaste."
    >
      <form onSubmit={handleSubmit} className="flex flex-col gap-5">
        {accountDeletionScheduledFor && (
          <Notice tone="warning">
            <p>
              Tu cuenta quedó cerrada. Puedes recuperarla hasta el{' '}
              {formatDateTime(accountDeletionScheduledFor)}: entra y confirma.
            </p>
          </Notice>
        )}

        {error && (
          <Notice tone="error">
            <p>{error}</p>
            {pendingDeletion && (
              <p>
                Para recuperarla, presiona el botón otra vez antes del{' '}
                {formatDateTime(pendingDeletion)}.
              </p>
            )}
            {unverifiedEmail && (
              <Link
                to="/verify-email"
                state={{ email: unverifiedEmail }}
                className="self-start font-semibold underline underline-offset-2"
              >
                Escribir el código
              </Link>
            )}
          </Notice>
        )}

        <Field
          label="Correo"
          name="email"
          type="email"
          required
          autoComplete="email"
          onChange={() => setPendingDeletion(null)}
          placeholder="tu@correo.com"
        />
        <PasswordField
          label="Contraseña"
          name="password"
          required
          autoComplete="current-password"
          onChange={() => setPendingDeletion(null)}
        />

        <div className="flex flex-wrap items-center justify-between gap-x-4">
          <label className="flex min-h-11 cursor-pointer select-none items-center gap-2">
            <input
              type="checkbox"
              name="remember"
              className="h-5 w-5 cursor-pointer accent-primary"
            />
            Recordarme
          </label>
          <Link to="/forgot-password" className={AUTH_LINK}>
            Olvidé mi contraseña
          </Link>
        </div>

        <button type="submit" disabled={submitting} className={AUTH_SUBMIT}>
          {submitting ? 'Entrando…' : pendingDeletion ? 'Recuperar mi cuenta y entrar' : 'Entrar'}
        </button>

        <p>
          ¿Primera vez?{' '}
          <Link to="/register" className={AUTH_LINK}>
            Crea tu cuenta
          </Link>
        </p>
      </form>
    </AuthLayout>
  );
}

function formatDateTime(value: string): string {
  return new Date(value).toLocaleString('es-CL', { dateStyle: 'long', timeStyle: 'short' });
}
