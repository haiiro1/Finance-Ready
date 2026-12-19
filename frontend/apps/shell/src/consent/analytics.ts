import { analyticsConfigured, getConsent, onConsentChange } from './consent';

let loaded = false;

function loadAnalytics() {
  const src = import.meta.env.VITE_ANALYTICS_SCRIPT_URL;
  if (loaded || !src) return;
  loaded = true;
  const script = document.createElement('script');
  script.defer = true;
  script.src = src;
  const domain = import.meta.env.VITE_ANALYTICS_DOMAIN;
  if (domain) {
    // Plausible usa data-domain; Umami usa data-website-id.
    script.dataset.domain = domain;
    script.dataset.websiteId = domain;
  }
  document.head.appendChild(script);
}

/** Carga el script de analítica solo si está configurado y la persona lo aceptó. */
export function initAnalytics() {
  if (!analyticsConfigured) return;
  if (getConsent() === 'accepted') loadAnalytics();
  onConsentChange((choice) => {
    if (choice === 'accepted') loadAnalytics();
  });
}
