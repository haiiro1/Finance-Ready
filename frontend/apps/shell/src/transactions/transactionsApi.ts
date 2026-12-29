import type {
  CurrencyCode,
  CreateFinancialEventRequest,
  FinancialEvent,
  FinancialEventCorrectionRequest,
  FinancialEventKind,
  FinancialEventListResponse,
  FinancialTransactionSummary,
  ManualFinancialEventUpdateRequest,
} from '@finance-ready/shared-types';
import { cachedFetch } from '../apiCache';
import { appConfig } from '../config';

export type TransactionsApiError = {
  status: number | null;
  code: string;
  message: string;
  field: string | null;
};

export type FinancialEventFilters = {
  from?: string;
  to?: string;
  kind?: FinancialEventKind;
  result?: 'income' | 'expense';
  currency?: CurrencyCode;
  category_id?: number;
  account_id?: number;
  card_id?: number;
  loan_id?: number;
  /** Only events that move a loan's principal (disbursements, payments and their corrections). */
  loans_only?: boolean;
  reconciled?: boolean;
  /** Text searched in the description. */
  q?: string;
  limit?: number;
  cursor?: string;
};

export type FinancialSummaryFilters = Omit<FinancialEventFilters, 'limit' | 'cursor'>;

async function safeJson(response: Response): Promise<unknown> {
  const text = await response.text();
  if (!text) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

function fallbackMessage(status: number): string {
  if (status === 401) return 'Tu sesión expiró. Inicia sesión nuevamente.';
  if (status === 403) return 'No tienes permiso para realizar esta acción.';
  if (status === 404) return 'El movimiento ya no está disponible.';
  if (status === 409) return 'La operación entra en conflicto con el estado actual.';
  if (status === 422) return 'Revisa los datos ingresados.';
  if (status >= 500) return 'El servidor no pudo completar la operación.';
  return `Error inesperado (${status}).`;
}

function parseError(status: number, body: unknown): TransactionsApiError {
  if (body !== null && typeof body === 'object' && 'detail' in body) {
    const detail = (body as { detail: unknown }).detail;
    if (detail !== null && typeof detail === 'object' && !Array.isArray(detail)) {
      const domain = detail as { code?: string; message?: string; field?: string | null };
      if (domain.code) {
        return {
          status,
          code: domain.code,
          message: domain.message ?? fallbackMessage(status),
          field: domain.field ?? null,
        };
      }
    }
    if (typeof detail === 'string') {
      return {
        status,
        code: status === 401 ? 'unauthorized' : 'unexpected_error',
        message: detail,
        field: null,
      };
    }
    if (Array.isArray(detail) && detail.length > 0) {
      const first = detail[0] as { loc?: unknown[]; msg?: string };
      return {
        status,
        code: 'validation_error',
        message: first.msg ?? fallbackMessage(status),
        field: Array.isArray(first.loc) ? String(first.loc.at(-1) ?? '') || null : null,
      };
    }
  }
  return {
    status,
    code:
      status === 401
        ? 'unauthorized'
        : status === 404
          ? 'not_found'
          : status === 409
            ? 'conflict'
            : status === 422
              ? 'validation_error'
              : 'unexpected_error',
    message: fallbackMessage(status),
    field: null,
  };
}

export async function request<T>(token: string, path: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await cachedFetch(`${appConfig.apiUrl}${path}`, {
      ...init,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
        ...init?.headers,
      },
    });
  } catch {
    throw {
      status: null,
      code: 'network_error',
      message: 'No se pudo conectar con el servidor. Comprueba tu conexión e intenta nuevamente.',
      field: null,
    } satisfies TransactionsApiError;
  }
  const body = await safeJson(response);
  if (!response.ok) throw parseError(response.status, body);
  return body as T;
}

function listQuery(filters: FinancialEventFilters): string {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) {
    if (value !== undefined && value !== '') query.set(key, String(value));
  }
  const value = query.toString();
  return value ? `?${value}` : '';
}

export function listFinancialEvents(
  token: string,
  filters: FinancialEventFilters = {},
): Promise<FinancialEventListResponse> {
  return request(token, `/transactions${listQuery(filters)}`);
}

export function getFinancialEvent(token: string, eventId: number): Promise<FinancialEvent> {
  return request(token, `/transactions/${eventId}`);
}

export function getFinancialSummary(
  token: string,
  filters: FinancialSummaryFilters = {},
): Promise<FinancialTransactionSummary> {
  return request(token, `/transactions/summary${listQuery(filters)}`);
}

export function createManualFinancialEvent(
  token: string,
  data: CreateFinancialEventRequest,
  idempotencyKey?: string,
): Promise<FinancialEvent> {
  const body = idempotencyKey ? { ...data, idempotency_key: idempotencyKey } : data;
  return request(token, '/transactions', { method: 'POST', body: JSON.stringify(body) });
}

export function updateManualFinancialEvent(
  token: string,
  eventId: number,
  data: ManualFinancialEventUpdateRequest,
): Promise<FinancialEvent> {
  return request(token, `/transactions/${eventId}`, {
    method: 'PATCH',
    body: JSON.stringify(data),
  });
}

export function reconcileFinancialEvent(
  token: string,
  eventId: number,
  reference: string | null,
): Promise<FinancialEvent> {
  return request(token, `/transactions/${eventId}/reconcile`, {
    method: 'POST',
    body: JSON.stringify({ reference }),
  });
}

export function correctFinancialEvent(
  token: string,
  eventId: number,
  action: 'reverse' | 'refund' | 'adjust',
  data: FinancialEventCorrectionRequest,
): Promise<FinancialEvent> {
  return request(token, `/transactions/${eventId}/${action}`, {
    method: 'POST',
    body: JSON.stringify(data),
  });
}
