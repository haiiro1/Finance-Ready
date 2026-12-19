/**
 * Consentimiento de almacenamiento local y analítica.
 *
 * Finance Ready guarda en el navegador solo datos necesarios (sesión y tema). La analítica
 * es opcional y únicamente se carga si la persona la acepta y si está configurada
 * mediante VITE_ANALYTICS_SCRIPT_URL.
 */
/** 'acknowledged': vio el aviso cuando no había analítica configurada. */
export type ConsentChoice = 'accepted' | 'rejected' | 'acknowledged';

const CONSENT_KEY = 'finance-ready-consent';
const CONSENT_EVENT = 'finance-ready:consent';

export function getConsent(): ConsentChoice | null {
  try {
    const value = localStorage.getItem(CONSENT_KEY);
    return value === 'accepted' || value === 'rejected' || value === 'acknowledged' ? value : null;
  } catch {
    return null;
  }
}

export function setConsent(choice: ConsentChoice) {
  try {
    localStorage.setItem(CONSENT_KEY, choice);
  } catch {
    // Almacenamiento bloqueado: la elección vale solo para esta visita.
  }
  window.dispatchEvent(new CustomEvent(CONSENT_EVENT, { detail: choice }));
}

export function onConsentChange(listener: (choice: ConsentChoice) => void) {
  const handler = (e: Event) => listener((e as CustomEvent<ConsentChoice>).detail);
  window.addEventListener(CONSENT_EVENT, handler);
  return () => window.removeEventListener(CONSENT_EVENT, handler);
}

export const analyticsConfigured = Boolean(import.meta.env.VITE_ANALYTICS_SCRIPT_URL);

/** El aviso se muestra de nuevo si se activa analítica después de un simple "Entendido". */
export function needsConsentPrompt(choice: ConsentChoice | null) {
  if (analyticsConfigured) return choice !== 'accepted' && choice !== 'rejected';
  return choice === null;
}
