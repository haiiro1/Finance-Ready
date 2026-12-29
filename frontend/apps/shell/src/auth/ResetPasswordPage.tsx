import { type FormEvent, useState } from 'react';
import { Link, Navigate } from 'react-router-dom';
import { usePageTitle } from '../seo/usePageTitle';
import { Field, Notice, PasswordField } from './AuthFields';
import { AuthLayout } from './AuthLayout';
import { confirmPasswordReset } from './authApi';
import { AUTH_LINK, AUTH_SUBMIT, PASSWORD_RULES } from './authUi';
import { useAuth } from './useAuth';

export function ResetPasswordPage() {
  usePageTitle('Nueva contraseña', { noindex: true });
  const { isAuthenticated, isLoading } = useAuth();
  const [success, setSuccess] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  if (isLoading) return null;
  if (isAuthenticated) return <Navigate to="/dashboard" replace />;

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const email = (form.elements.namedItem('email') as HTMLInputElement).value;
    const code = (form.elements.namedItem('code') as HTMLInputElement).value.trim();
    const newPassword = (form.elements.namedItem('new_password') as HTMLInputElement).value;

    setError(null);
    setSubmitting(true);
    try {
      await confirmPasswordReset({
        email,
        code,
        new_password: newPassword,
        new_password_confirmation: newPassword,
      });
      setSuccess(true);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'No pudimos cambiar tu contraseña. Intenta de nuevo.',
      );
    } finally {
      setSubmitting(false);
    }
  }

  if (success) {
    return (
      <AuthLayout
        says="Listo. Con esa entras desde ahora."
        title="Contraseña cambiada"
        subtitle="Ya puedes entrar con tu contraseña nueva."
      >
        <Link to="/login" className={AUTH_SUBMIT}>
          Entrar
        </Link>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout
      says="El código está en el correo que te mandé."
      title="Elige otra contraseña"
      subtitle="Escribe el código que te llegó y tu contraseña nueva."
    >
      <form onSubmit={handleSubmit} className="flex flex-col gap-5">
        {error && (
          <Notice tone="error">
            <p>{error}</p>
          </Notice>
        )}
        <Field
          label="Correo"
          name="email"
          type="email"
          required
          autoComplete="email"
          placeholder="tu@correo.com"
        />
        <Field
          label="Código"
          name="code"
          type="text"
          required
          autoComplete="one-time-code"
          inputMode="numeric"
          placeholder="123456"
        />
        <PasswordField
          label="Contraseña nueva"
          name="new_password"
          required
          autoComplete="new-password"
          hint="Al menos 8 caracteres, con una letra y un número."
          {...PASSWORD_RULES}
        />
        <button type="submit" disabled={submitting} className={AUTH_SUBMIT}>
          {submitting ? 'Guardando…' : 'Guardar contraseña'}
        </button>
        <Link to="/login" className={`${AUTH_LINK} self-start`}>
          Volver a entrar
        </Link>
      </form>
    </AuthLayout>
  );
}
