import type { CurrencyCode } from '@finance-ready/shared-types';

export const CURRENCY_NAMES: Record<CurrencyCode, string> = {
  CLP: 'Peso chileno',
  USD: 'Dólar estadounidense',
  EUR: 'Euro',
};

export function sessionsText(revoked: number): string {
  if (revoked === 0) return 'No había otras sesiones abiertas';
  return revoked === 1 ? 'Se cerró 1 sesión' : `Se cerraron ${revoked} sesiones`;
}
