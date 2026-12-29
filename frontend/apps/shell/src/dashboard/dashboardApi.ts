import type { FinancialDashboard } from '@finance-ready/shared-types';
import { cachedFetch } from '../apiCache';
import { appConfig } from '../config';

export class DashboardApiError extends Error {
  readonly status: number | null;

  constructor(message: string, status: number | null) {
    super(message);
    this.status = status;
  }
}

export async function getDashboard(
  token: string,
  signal: AbortSignal,
): Promise<FinancialDashboard> {
  let response: Response;
  try {
    response = await cachedFetch(`${appConfig.apiUrl}/transactions/dashboard`, {
      headers: { Authorization: `Bearer ${token}` },
      signal,
      cache: 'no-store',
    });
  } catch {
    throw new DashboardApiError('No se pudo conectar. Comprueba tu conexión y reintenta.', null);
  }
  if (!response.ok) {
    throw new DashboardApiError(
      response.status === 401
        ? 'La sesión expiró. Inicia sesión nuevamente.'
        : response.status === 403
          ? 'No tienes acceso a este resumen.'
          : 'No se pudo cargar el resumen financiero.',
      response.status,
    );
  }
  const body: unknown = await response.json().catch(() => null);
  if (!body || typeof body !== 'object' || !('cutoff_on' in body) || !('errors' in body)) {
    throw new DashboardApiError('El servidor no devolvió un resumen válido.', response.status);
  }
  return body as FinancialDashboard;
}
