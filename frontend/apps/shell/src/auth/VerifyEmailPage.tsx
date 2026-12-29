import { type FormEvent, useState } from 'react';
import { Link, Navigate, useLocation } from 'react-router-dom';
import { usePageTitle } from '../seo/usePageTitle';
import { DevCode, Field, Notice } from './AuthFields';
import { AuthLayout } from './AuthLayout';
import { confirmEmailVerification, resendEmailVerification } from './authApi';
import { AUTH_LINK, AUTH_SUBMIT } from './authUi';
import { useAuth } from './useAuth';

type LocationState = { email?: string; verification_code?: string; email_sent?: boolean } | null;

export function VerifyEmailPage() {
  usePageTitle('Confirma tu correo', { noindex: true });
  const { isAuthenticated, isLoading } = useAuth();
  const location = useLocation();
  const state = (location.state as LocationState) ?? null;

  const [success, setSuccess] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [resending, setResending] = useState(false);
  const [resendMessage, setResendMessage] = useState<string | null>(null);
  const [resendOk, setResendOk] = useState<boolean | null>(null);
  const [devCode, setDevCode] = useState<string | null>(state?.verification_code ?? null);
  const [emailSent, setEmailSent] = useState<boolean>(state?.email_sent ?? true);

  if (isLoading) return null;
  if (isAuthenticated) return <Navigate to="/dashboard" replace />;

  const prefillEmail = state?.email ?? '';

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const email = (form.elements.namedItem('email') as HTMLInputElement).value;
    const code = (form.elements.namedItem('code') as HTMLInputElement).value.trim();

    setError(null);
    setSubmitting(true);
    try {
      await confirmEmailVerification({ email, code });
      setSuccess(true);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'No pudimos confirmar tu correo. Intenta de nuevo.',
      );
    } finally {
      setSubmitting(false);
    }
  }

  async function handleResend(email: string) {
    if (!email) return;
    setResendMessage(null);
    setResendOk(null);
    setResending(true);
    try {
      const res = await resendEmailVerification({ email });
      setEmailSent(res.email_sent);
      setResendOk(res.email_sent);
      setResendMessage(
        res.email_sent
          ? 'Te enviamos otro código. Revisa tu correo.'
          : 'No pudimos enviar el correo. Intenta de nuevo más tarde.',
      );
      if (res.verification_code) setDevCode(res.verification_code);
    } catch {
      setResendOk(false);
      setResendMessage('No pudimos enviar otro código. Intenta de nuevo.');
    } finally {
      setResending(false);
    }
  }

  if (success) {
    return (
      <AuthLayout
        says="¡Ya está! Te espero adentro."
        title="Correo confirmado"
        subtitle="Tu cuenta está lista."
      >
        <Link to="/login" className={AUTH_SUBMIT}>
          Entrar
        </Link>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout
      says="Te mandé un código de seis números."
      title="Confirma tu correo"
      subtitle="Escribe el código que te enviamos. Si no lo ves, revisa el spam."
    >
      <form onSubmit={handleSubmit} className="flex flex-col gap-5">
        {!emailSent && !resendMessage && (
          <Notice tone="warning">
            <p>No pudimos enviar el correo. Pide otro código en unos minutos.</p>
          </Notice>
        )}
        {devCode && <DevCode code={devCode} />}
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
          defaultValue={prefillEmail}
        />
        <Field
          label="Código"
          name="code"
          type="text"
          required
          inputMode="numeric"
          maxLength={6}
          autoComplete="one-time-code"
          placeholder="123456"
        />
        <button type="submit" disabled={submitting} className={AUTH_SUBMIT}>
          {submitting ? 'Confirmando…' : 'Confirmar correo'}
        </button>
        {resendMessage && (
          <Notice tone={resendOk ? 'success' : 'error'}>
            <p>{resendMessage}</p>
          </Notice>
        )}
        <button
          type="button"
          onClick={(event) => {
            const form = event.currentTarget.form;
            void handleResend((form?.elements.namedItem('email') as HTMLInputElement).value);
          }}
          disabled={resending}
          className={`${AUTH_LINK} min-h-11 self-start`}
        >
          {resending ? 'Enviando…' : 'Enviar otro código'}
        </button>
      </form>
    </AuthLayout>
  );
}
