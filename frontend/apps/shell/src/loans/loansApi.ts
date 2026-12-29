import type {
  FinancialCounterparty,
  FinancialCounterpartyListResponse,
  LoanCreateRequest,
  LoanDisbursementRequest,
  LoanDirection,
  LoanInstallment,
  LoanInstallmentListResponse,
  LoanListResponse,
  LoanObligation,
  LoanPaymentRequest,
  LoanPrepaymentPreview,
  LoanPrepaymentPreviewRequest,
  LoanPrepaymentRequest,
  LoanSchedule,
  LoanStatus,
} from '@finance-ready/shared-types';
import { cachedFetch } from '../apiCache';
import { appConfig } from '../config';

export type LoansApiError = {
  status: number | null;
  code: string;
  message: string;
  field: string | null;
};

type LoanListParams = {
  direction?: LoanDirection;
  status?: LoanStatus;
  currency?: string;
  include_archived?: boolean;
  limit?: number;
  cursor?: string;
};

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
  if (status === 404) return 'La obligación ya no está disponible.';
  if (status === 409) return 'La acción no es compatible con el estado actual.';
  if (status === 422) return 'Revisa los datos ingresados.';
  if (status >= 500) return 'El servidor no pudo completar la operación.';
  return `Error inesperado (${status}).`;
}

function parseError(status: number, body: unknown): LoansApiError {
  if (body && typeof body === 'object' && 'detail' in body) {
    const detail = (body as { detail: unknown }).detail;
    if (detail && typeof detail === 'object' && !Array.isArray(detail)) {
      const value = detail as { code?: string; message?: string; field?: string | null };
      if (value.code) {
        return {
          status,
          code: value.code,
          message: value.message ?? fallbackMessage(status),
          field: value.field ?? null,
        };
      }
    }
    if (typeof detail === 'string') {
      return { status, code: 'request_error', message: detail, field: null };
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
  return { status, code: 'request_error', message: fallbackMessage(status), field: null };
}

async function request<T>(token: string, path: string, init?: RequestInit): Promise<T> {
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
      message: 'No se pudo conectar con el servidor. Intenta nuevamente.',
      field: null,
    } satisfies LoansApiError;
  }
  const body = await safeJson(response);
  if (!response.ok) throw parseError(response.status, body);
  return body as T;
}

function queryString(params: LoanListParams): string {
  const query = new URLSearchParams();
  if (params.direction) query.set('direction', params.direction);
  if (params.status) query.set('status', params.status);
  if (params.currency) query.set('currency', params.currency);
  if (params.include_archived) query.set('include_archived', 'true');
  if (params.limit != null) query.set('limit', String(params.limit));
  if (params.cursor) query.set('cursor', params.cursor);
  const value = query.toString();
  return value ? `?${value}` : '';
}

export function listLoans(token: string, params: LoanListParams = {}): Promise<LoanListResponse> {
  return request(token, `/loans${queryString(params)}`);
}

export async function listAllLoans(token: string): Promise<LoanObligation[]> {
  const items: LoanObligation[] = [];
  let cursor: string | undefined;
  do {
    const page = await listLoans(token, { limit: 100, cursor, include_archived: true });
    items.push(...page.items);
    cursor = page.has_more && page.next_cursor ? page.next_cursor : undefined;
  } while (cursor);
  return items;
}

export async function listAllCounterparties(token: string): Promise<FinancialCounterparty[]> {
  const items: FinancialCounterparty[] = [];
  let cursor: string | undefined;
  do {
    const page = await request<FinancialCounterpartyListResponse>(
      token,
      `/loans/counterparties?limit=100&include_archived=true${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`,
    );
    items.push(...page.items);
    cursor = page.has_more && page.next_cursor ? page.next_cursor : undefined;
  } while (cursor);
  return items;
}

export function createCounterparty(token: string, alias: string): Promise<FinancialCounterparty> {
  return request(token, '/loans/counterparties', {
    method: 'POST',
    body: JSON.stringify({ alias }),
  });
}

export function createLoan(token: string, data: LoanCreateRequest): Promise<LoanObligation> {
  return request(token, '/loans', { method: 'POST', body: JSON.stringify(data) });
}

export function updateLoan(
  token: string,
  id: number,
  data: LoanCreateRequest,
): Promise<LoanObligation> {
  return request(token, `/loans/${id}`, { method: 'PATCH', body: JSON.stringify(data) });
}

export function previewLoanSchedule(token: string, id: number): Promise<LoanSchedule> {
  return request(token, `/loans/${id}/preview-schedule`, { method: 'POST' });
}

export function activateLoan(token: string, id: number): Promise<LoanObligation> {
  return request(token, `/loans/${id}/activate`, { method: 'POST' });
}

export function disburseLoan(
  token: string,
  id: number,
  data: LoanDisbursementRequest,
): Promise<unknown> {
  return request(token, `/loans/${id}/disbursements`, {
    method: 'POST',
    body: JSON.stringify(data),
  });
}

export async function listAllInstallments(token: string, id: number): Promise<LoanInstallment[]> {
  const items: LoanInstallment[] = [];
  let cursor: string | undefined;
  do {
    const page = await request<LoanInstallmentListResponse>(
      token,
      `/loans/${id}/installments?limit=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`,
    );
    items.push(...page.items);
    cursor = page.has_more && page.next_cursor ? page.next_cursor : undefined;
  } while (cursor);
  return items;
}

export function payLoan(token: string, id: number, data: LoanPaymentRequest): Promise<unknown> {
  return request(token, `/loans/${id}/payments`, {
    method: 'POST',
    body: JSON.stringify(data),
  });
}

export function previewPrepayment(
  token: string,
  id: number,
  data: LoanPrepaymentPreviewRequest,
): Promise<LoanPrepaymentPreview> {
  return request(token, `/loans/${id}/preview-prepayment`, {
    method: 'POST',
    body: JSON.stringify(data),
  });
}

export function confirmPrepayment(
  token: string,
  id: number,
  data: LoanPrepaymentRequest,
): Promise<unknown> {
  return request(token, `/loans/${id}/prepayments`, {
    method: 'POST',
    body: JSON.stringify(data),
  });
}

export function cancelLoan(token: string, id: number): Promise<LoanObligation> {
  return request(token, `/loans/${id}/cancel`, { method: 'POST' });
}

export function archiveLoan(token: string, id: number): Promise<null> {
  return request(token, `/loans/${id}`, { method: 'DELETE' });
}

export function restoreLoan(token: string, id: number): Promise<LoanObligation> {
  return request(token, `/loans/${id}/restore`, { method: 'POST' });
}
