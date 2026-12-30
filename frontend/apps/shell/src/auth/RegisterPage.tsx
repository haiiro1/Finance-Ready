import { type FormEvent, useState } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { usePageTitle } from '../seo/usePageTitle';
import { Field, Notice, PasswordField } from './AuthFields';
import { AuthLayout } from './AuthLayout';
import { register as apiRegister } from './authApi';
import { AUTH_LINK, AUTH_SUBMIT, PASSWORD_RULES } from './authUi';
import { useAuth } from './useAuth';

export function RegisterPage() {
  usePageTitle('Crear cuenta');
  const { isAuthenticated, isLoading } = useAuth();
  const navigate = useNavigate();
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  if (isLoading) return null;
  if (isAuthenticated) return <Navigate to="/dashboard" replace />;

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const email = (form.elements.namedItem('email') as HTMLInputElement).value;
    const password = (form.elements.namedItem('password') as HTMLInputElement).value;
    const passwordConfirmation = (
      form.elements.namedItem('password_confirmation') as HTMLInputElement
    ).value;
    const fullName = (form.elements.namedItem('full_name') as HTMLInputElement).value.trim();
    const honeypot = (form.elements.namedItem('website') as HTMLInputElement).value;

    // Antispam: los bots suelen rellenar todos los campos, incluido este oculto.
    if (honeypot) {
      navigate('/verify-email', { state: { email } });
      return;
    }

    if (password !== passwordConfirmation) {
      setError('Las contraseñas no coinciden.');
      return;
    }

    setError(null);
    setSubmitting(true);
    try {
      const res = await apiRegister({
        email,
        password,
        password_confirmation: passwordConfirmation,
        full_name: fullName || undefined,
      });
      navigate('/verify-email', {
        state: { email, verification_code: res.verification_code, email_sent: res.email_sent },
      });
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'No pudimos crear tu cuenta. Intenta de nuevo.',
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <AuthLayout
      says="Nunca te voy a pedir la clave del banco."
      title="Crear cuenta"
      subtitle="Tres datos y confirmas tu correo."
    >
      <form onSubmit={handleSubmit} className="flex flex-col gap-5">
        {error && (
          <Notice tone="error">
            <p>{error}</p>
          </Notice>
        )}

        <Field
          label="¿Cómo te llamas?"
          name="full_name"
          type="text"
          autoComplete="name"
          maxLength={120}
          hint="Si prefieres, déjalo en blanco."
        />
        <Field
          label="Correo"
          name="email"
          type="email"
          required
          autoComplete="email"
          maxLength={254}
          placeholder="tu@correo.com"
        />
        <PasswordField
          label="Contraseña"
          name="password"
          required
          autoComplete="new-password"
          hint="Al menos 8 caracteres, con una letra y un número."
          {...PASSWORD_RULES}
        />
        <PasswordField
          label="Confirmar contraseña"
          name="password_confirmation"
          required
          autoComplete="new-password"
          {...PASSWORD_RULES}
        />

        {/* Honeypot antispam: invisible para personas y lectores de pantalla */}
        <div aria-hidden="true" className="absolute -left-[9999px] h-px w-px overflow-hidden">
          <label htmlFor="website">No completar este campo</label>
          <input id="website" name="website" type="text" tabIndex={-1} autoComplete="off" />
        </div>

        <button type="submit" disabled={submitting} className={AUTH_SUBMIT}>
          {submitting ? 'Creando tu cuenta…' : 'Crear cuenta'}
        </button>

        <p className="text-sm text-muted-foreground">
          Antes de crearla puedes leer los{' '}
          <Link to="/terms" className={AUTH_LINK}>
            términos
          </Link>{' '}
          y la{' '}
          <Link to="/privacy" className={AUTH_LINK}>
            privacidad
          </Link>
          .
        </p>
        <p>
          ¿Ya tienes una?{' '}
          <Link to="/login" className={AUTH_LINK}>
            Entra aquí
          </Link>
        </p>
      </form>
    </AuthLayout>
  );
}
