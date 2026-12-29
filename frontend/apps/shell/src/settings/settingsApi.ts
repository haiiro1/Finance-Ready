import type { FinancialPreferences, FinancialPreferencesUpdate } from '@finance-ready/shared-types';
import { cachedFetch } from '../apiCache';
import { appConfig } from '../config';

export type SettingsApiError = {
  status: number | null;
  message: string;
  field: string | null;
};

function parseError(status: number, body: unknown): SettingsApiError {
  const fallback =
    status === 401
      ? 'Tu sesión expiró. Inicia sesión nuevamente.'
      : status === 403
        ? 'No tienes permiso para editar estas preferencias.'
        : status === 422
          ? 'Revisa las preferencias ingresadas.'
          : 'No se pudieron obtener o guardar las preferencias. Intenta nuevamente.';
  const error: SettingsApiError = { status, message: fallback, field: null };
  if (!body || typeof body !== 'object' || !('detail' in body)) return error;
  const { detail } = body;
  if (typeof detail === 'string') return { ...error, message: detail };
  if (Array.isArray(detail) && detail.length > 0) {
    const first = detail[0] as { loc?: unknown[]; msg?: string };
    return {
      ...error,
      message: first.msg ?? fallback,
      field: Array.isArray(first.loc) ? String(first.loc.at(-1) ?? '') || null : null,
    };
  }
  if (detail && typeof detail === 'object') {
    const domain = detail as { message?: string; field?: string | null };
    return { ...error, message: domain.message ?? fallback, field: domain.field ?? null };
  }
  return error;
}

async function request(
  token: string,
  signal: AbortSignal,
  data?: FinancialPreferencesUpdate,
): Promise<FinancialPreferences> {
  let response: Response;
  try {
    response = await cachedFetch(`${appConfig.apiUrl}/settings/financial`, {
      method: data ? 'PATCH' : 'GET',
      signal,
      cache: 'no-store',
      headers: {
        Authorization: `Bearer ${token}`,
        ...(data ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(data ? { body: JSON.stringify(data) } : {}),
    });
  } catch {
    throw {
      status: null,
      message: 'No se pudo conectar. Comprueba tu conexión e intenta nuevamente.',
      field: null,
    } satisfies SettingsApiError;
  }
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) throw parseError(response.status, body);
  const preferences = body as Partial<FinancialPreferences> | null;
  if (
    !preferences ||
    !['CLP', 'USD', 'EUR'].includes(preferences.default_currency ?? '') ||
    typeof preferences.timezone !== 'string' ||
    typeof preferences.locale !== 'string'
  ) {
    throw {
      status: response.status,
      message: 'El servidor no devolvió preferencias válidas.',
      field: null,
    } satisfies SettingsApiError;
  }
  return preferences as FinancialPreferences;
}

export function getFinancialPreferences(token: string, signal: AbortSignal) {
  return request(token, signal);
}

export function updateFinancialPreferences(
  token: string,
  data: FinancialPreferencesUpdate,
  signal: AbortSignal,
) {
  return request(token, signal, data);
}
