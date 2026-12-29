import { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  analyticsConfigured,
  getConsent,
  needsConsentPrompt,
  setConsent,
  type ConsentChoice,
} from './consent';

export function CookieNotice() {
  const [choice, setChoice] = useState<ConsentChoice | null>(() => getConsent());

  if (!needsConsentPrompt(choice)) return null;

  function decide(value: ConsentChoice) {
    setConsent(value);
    setChoice(value);
  }

  return (
    <section
      role="region"
      aria-label="Aviso de cookies"
      className="fixed inset-x-3 bottom-3 z-50 mx-auto max-w-2xl rounded-xl border border-border bg-card p-4 text-card-foreground shadow-lg sm:inset-x-6 sm:bottom-6 max-lg:[body:has(#tab-bar)_&]:bottom-24"
    >
      <p className="m-0 text-sm leading-relaxed">
        {analyticsConfigured
          ? 'Usamos almacenamiento local necesario para mantener tu sesión y tus preferencias, y analítica opcional para entender cómo se usa el sitio.'
          : 'Usamos solo almacenamiento local necesario para mantener tu sesión y tus preferencias. No usamos cookies de publicidad ni de seguimiento.'}{' '}
        <Link to="/privacy" className="font-semibold underline underline-offset-2">
          Más información
        </Link>
      </p>
      <div className="mt-3 flex flex-wrap justify-end gap-2">
        {analyticsConfigured ? (
          <>
            <button
              type="button"
              onClick={() => decide('rejected')}
              className="inline-flex h-9 items-center rounded-lg border border-border px-4 text-sm font-semibold hover:bg-muted"
            >
              Solo necesarias
            </button>
            <button
              type="button"
              onClick={() => decide('accepted')}
              className="inline-flex h-9 items-center rounded-lg bg-primary px-4 text-sm font-bold text-primary-foreground hover:opacity-90"
            >
              Aceptar analítica
            </button>
          </>
        ) : (
          <button
            type="button"
            onClick={() => decide('acknowledged')}
            className="inline-flex h-9 items-center rounded-lg bg-primary px-4 text-sm font-bold text-primary-foreground hover:opacity-90"
          >
            Entendido
          </button>
        )}
      </div>
    </section>
  );
}
