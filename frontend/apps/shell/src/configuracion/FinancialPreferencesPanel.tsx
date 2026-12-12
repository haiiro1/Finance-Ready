import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { CurrencyCode, FinancialPreferences } from '@finance-ready/shared-types';
import { Card } from '@finance-ready/ui-kit';
import { useAuth } from '../auth/useAuth';
import {
  getFinancialPreferences,
  updateFinancialPreferences,
  type SettingsApiError,
} from '../settings/settingsApi';

type PreferenceFields = Pick<FinancialPreferences, 'default_currency' | 'timezone' | 'locale'>;

export function FinancialPreferencesPanel({ token }: { token: string }) {
  const { logout } = useAuth();
  const [confirmed, setConfirmed] = useState<FinancialPreferences | null>(null);
  const [draft, setDraft] = useState<PreferenceFields | null>(null);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<SettingsApiError | null>(null);
  const [success, setSuccess] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const saveController = useRef<AbortController | null>(null);
  const feedbackRef = useRef<HTMLParagraphElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const tokenRef = useRef(token);

  useEffect(() => {
    tokenRef.current = token;
  }, [token]);
  useEffect(
    () => () => {
      saveController.current?.abort();
    },
    [],
  );

  useEffect(() => {
    const controller = new AbortController();
    getFinancialPreferences(tokenRef.current, controller.signal)
      .then((preferences) => {
        if (controller.signal.aborted) return;
        setConfirmed(preferences);
        setDraft(preferences);
      })
      .catch((failure: SettingsApiError) => {
        if (!controller.signal.aborted) setError(failure);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => {
      controller.abort();
    };
  }, [attempt]);

  useEffect(() => {
    if (error || success) feedbackRef.current?.focus();
  }, [error, success]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft || !confirmed || submitting || saveController.current) return;
    const controller = new AbortController();
    saveController.current = controller;
    setSubmitting(true);
    setError(null);
    setSuccess(false);
    try {
      const preferences = await updateFinancialPreferences(
        token,
        {
          default_currency: draft.default_currency,
          timezone: draft.timezone,
          locale: draft.locale,
        },
        controller.signal,
      );
      if (controller.signal.aborted) return;
      setConfirmed(preferences);
      setDraft(preferences);
      setSuccess(true);
    } catch (failure) {
      if (controller.signal.aborted) return;
      const apiError = failure as SettingsApiError;
      setDraft(confirmed);
      setError(apiError);
    } finally {
      saveController.current = null;
      if (!controller.signal.aborted) setSubmitting(false);
    }
  }

  function focusField() {
    const field = error?.field ? formRef.current?.elements.namedItem(error.field) : null;
    if (field instanceof HTMLElement) field.focus();
  }

  const inputClass =
    'mt-1 h-10 w-full rounded-lg border bg-background px-3 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50';

  return (
    <Card className="p-4 lg:p-5" aria-busy={loading || submitting}>
      <h3 className="text-base font-bold">Preferencias financieras</h3>
      <p className="mt-1 text-sm text-muted-foreground">
        La moneda predeterminada no convierte importes ni modifica históricos. El formato regional
        no traduce la interfaz; las vistas financieras conservan sus formatos actuales.
      </p>
      {loading ? (
        <p role="status" className="mt-4 text-sm">
          Cargando preferencias...
        </p>
      ) : null}
      {error ? (
        <p
          id="financial-preferences-error"
          ref={feedbackRef}
          tabIndex={-1}
          role="alert"
          className="mt-4 text-sm text-destructive"
        >
          {error.field ? `${error.field}: ` : ''}
          {error.message}
        </p>
      ) : null}
      {error?.status === 401 ? (
        <button
          type="button"
          onClick={logout}
          className="mt-3 rounded-lg border px-4 py-2 text-sm font-semibold"
        >
          Volver a iniciar sesión
        </button>
      ) : null}
      {!loading && !confirmed ? (
        <button
          type="button"
          onClick={() => {
            setLoading(true);
            setError(null);
            setAttempt((value) => value + 1);
          }}
          className="mt-3 rounded-lg border px-4 py-2 text-sm font-semibold"
        >
          Reintentar carga
        </button>
      ) : null}
      {!loading && confirmed && draft ? (
        <form ref={formRef} onSubmit={handleSubmit} className="mt-5">
          <fieldset disabled={submitting} className="grid gap-4 sm:grid-cols-3">
            <legend className="sr-only">Editar preferencias confirmadas</legend>
            <label htmlFor="default-currency" className="text-xs font-bold">
              Moneda predeterminada
              <select
                id="default-currency"
                name="default_currency"
                value={draft.default_currency}
                aria-invalid={error?.field === 'default_currency'}
                aria-describedby={
                  error?.field === 'default_currency' ? 'financial-preferences-error' : undefined
                }
                onChange={(event) => {
                  setSuccess(false);
                  setDraft({ ...draft, default_currency: event.target.value as CurrencyCode });
                }}
                className={inputClass}
              >
                <option value="CLP">CLP — Peso chileno</option>
                <option value="USD">USD — Dólar estadounidense</option>
                <option value="EUR">EUR — Euro</option>
              </select>
            </label>
            <label htmlFor="financial-timezone" className="text-xs font-bold">
              Zona horaria IANA
              <input
                id="financial-timezone"
                name="timezone"
                required
                maxLength={64}
                value={draft.timezone}
                placeholder="America/Santiago"
                aria-invalid={error?.field === 'timezone'}
                aria-describedby={
                  error?.field === 'timezone' ? 'financial-preferences-error' : undefined
                }
                onChange={(event) => {
                  setSuccess(false);
                  setDraft({ ...draft, timezone: event.target.value });
                }}
                className={inputClass}
              />
            </label>
            <label htmlFor="financial-locale" className="text-xs font-bold">
              Formato regional
              <input
                id="financial-locale"
                name="locale"
                required
                pattern="[a-z]{2}-[A-Z]{2}"
                value={draft.locale}
                placeholder="es-CL"
                aria-describedby={
                  error?.field === 'locale'
                    ? 'locale-help financial-preferences-error'
                    : 'locale-help'
                }
                aria-invalid={error?.field === 'locale'}
                onChange={(event) => {
                  setSuccess(false);
                  setDraft({ ...draft, locale: event.target.value });
                }}
                className={inputClass}
              />
              <span id="locale-help" className="mt-1 block font-normal text-muted-foreground">
                Idioma-REGIÓN: es-CL, en-US.
              </span>
            </label>
          </fieldset>
          {success ? (
            <p ref={feedbackRef} tabIndex={-1} role="status" className="mt-4 text-sm">
              Preferencias guardadas y confirmadas por el servidor.
            </p>
          ) : null}
          <div className="mt-4 flex flex-wrap gap-3">
            <button
              type="submit"
              disabled={submitting}
              className="rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-50"
            >
              {submitting ? 'Guardando...' : error ? 'Reintentar guardado' : 'Guardar preferencias'}
            </button>
            {error?.field ? (
              <button
                type="button"
                onClick={focusField}
                className="rounded-lg border px-4 py-2 text-sm"
              >
                Revisar campo
              </button>
            ) : null}
          </div>
        </form>
      ) : null}
    </Card>
  );
}
