import { type FormEvent, useState } from 'react';
import { Link, Navigate } from 'react-router-dom';
import { usePageTitle } from '../seo/usePageTitle';
import { DevCode, Field, Notice } from './AuthFields';
import { AuthLayout } from './AuthLayout';
import { requestPasswordRecovery } from './authApi';
import { AUTH_LINK, AUTH_SUBMIT } from './authUi';
import { useAuth } from './useAuth';

export function ForgotPasswordPage() {
  usePageTitle('Recuperar contraseña', { noindex: true });
  const { isAuthenticated, isLoading } = useAuth();
  const [success, setSuccess] = useState(false);
  const [devCode, setDevCode] = useState<string | null>(null);
  const [emailSent, setEmailSent] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  if (isLoading) return null;
  if (isAuthenticated) return <Navigate to="/dashboard" replace />;

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const email = (e.currentTarget.elements.namedItem('email') as HTMLInputElement).value;
    setError(null);
    setSubmitting(true);
    try {
      const res = await requestPasswordRecovery({ email });
      setSuccess(true);
      setEmailSent(res.email_sent);
      if (res.recovery_code) setDevCode(res.recovery_code);
    } catch {
      setError('No pudimos enviar el código. Intenta de nuevo.');
    } finally {
      setSubmitting(false);
    }
  }

  const back = (
    <Link to="/login" className={`${AUTH_LINK} self-start`}>
      Volver a entrar
    </Link>
  );

  if (success) {
    return (
      <AuthLayout
        says="Listo, ahora mira tu correo."
        title="Revisa tu correo"
        subtitle="Si ese correo tiene una cuenta, te llegará un código para elegir otra contraseña."
      >
        {!emailSent && (
          <Notice tone="warning">
            <p>No pudimos enviar el correo. Intenta de nuevo más tarde.</p>
          </Notice>
        )}
        {devCode && <DevCode code={devCode} />}
        <Link to="/reset-password" className={AUTH_SUBMIT}>
          Ya tengo el código
        </Link>
        {back}
      </AuthLayout>
    );
  }

  return (
    <AuthLayout
      says="A todos se nos olvida. Te mando un código."
      title="Olvidé mi contraseña"
      subtitle="Escribe tu correo y te enviamos un código para elegir otra."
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
        <button type="submit" disabled={submitting} className={AUTH_SUBMIT}>
          {submitting ? 'Enviando…' : 'Enviar código'}
        </button>
        {back}
      </form>
    </AuthLayout>
  );
}
