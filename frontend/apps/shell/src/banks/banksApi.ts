import type {
  AccountPosition,
  CurrencyCode,
  FinancialAccount,
  FinancialAccountCreateRequest,
  FinancialAccountKind,
  FinancialAccountListResponse,
  FinancialAccountUpdateRequest,
  FinancialInstitution,
  FinancialInstitutionCreateRequest,
  FinancialInstitutionListResponse,
  FinancialInstitutionUpdateRequest,
} from '@finance-ready/shared-types';
import { cachedFetch } from '../apiCache';
import { appConfig } from '../config';

export type BanksApiError = {
  status: number | null;
  code: string;
  message: string;
  field: string | null;
};

type ListParams = {
  limit?: number;
  cursor?: string;
  include_archived?: boolean;
};

type AccountListParams = ListParams & {
  kind?: FinancialAccountKind;
  currency?: CurrencyCode;
};

function authHeader(token: string): Record<string, string> {
  return { Authorization: `Bearer ${token}` };
}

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
  if (status === 404) return 'El recurso ya no está disponible.';
  if (status === 409) return 'La operación entra en conflicto con los datos existentes.';
  if (status === 422) return 'Revisa los datos ingresados.';
  if (status >= 500) return 'El servidor no pudo completar la operación.';
  return `Error inesperado (${status}).`;
}

function fallbackCode(status: number): string {
  if (status === 401) return 'unauthorized';
  if (status === 404) return 'not_found';
  if (status === 409) return 'conflict';
  if (status === 422) return 'validation_error';
  return 'unexpected_error';
}

function parseError(status: number, body: unknown): BanksApiError {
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
      return { status, code: fallbackCode(status), message: detail, field: null };
    }
    if (Array.isArray(detail) && detail.length > 0) {
      const first = detail[0] as { loc?: unknown[]; msg?: string };
      const field = Array.isArray(first.loc) ? String(first.loc.at(-1) ?? '') || null : null;
      return {
        status,
        code: 'validation_error',
        message: first.msg ?? fallbackMessage(status),
        field,
      };
    }
  }
  return { status, code: fallbackCode(status), message: fallbackMessage(status), field: null };
}

const networkError: BanksApiError = {
  status: null,
  code: 'network_error',
  message: 'No se pudo conectar con el servidor. Comprueba tu conexión e intenta nuevamente.',
  field: null,
};

async function request<T>(token: string, path: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await cachedFetch(`${appConfig.apiUrl}${path}`, {
      ...init,
      headers: {
        ...authHeader(token),
        ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
        ...init?.headers,
      },
    });
  } catch {
    throw networkError;
  }
  const body = await safeJson(response);
  if (!response.ok) throw parseError(response.status, body);
  return body as T;
}

function listQuery(params: AccountListParams): string {
  const query = new URLSearchParams();
  if (params.limit != null) query.set('limit', String(params.limit));
  if (params.cursor) query.set('cursor', params.cursor);
  if (params.include_archived) query.set('include_archived', 'true');
  if (params.kind) query.set('kind', params.kind);
  if (params.currency) query.set('currency', params.currency);
  const value = query.toString();
  return value ? `?${value}` : '';
}

export function listInstitutions(
  token: string,
  params: ListParams = {},
): Promise<FinancialInstitutionListResponse> {
  return request(token, `/banks/institutions${listQuery(params)}`);
}

export function createInstitution(
  token: string,
  data: FinancialInstitutionCreateRequest,
): Promise<FinancialInstitution> {
  return request(token, '/banks/institutions', { method: 'POST', body: JSON.stringify(data) });
}

export function updateInstitution(
  token: string,
  id: number,
  data: FinancialInstitutionUpdateRequest,
): Promise<FinancialInstitution> {
  return request(token, `/banks/institutions/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(data),
  });
}

export function archiveInstitution(token: string, id: number): Promise<null> {
  return request(token, `/banks/institutions/${id}`, { method: 'DELETE' });
}

export function restoreInstitution(token: string, id: number): Promise<FinancialInstitution> {
  return request(token, `/banks/institutions/${id}/restore`, { method: 'POST' });
}

export function listAccounts(
  token: string,
  params: AccountListParams = {},
): Promise<FinancialAccountListResponse> {
  return request(token, `/banks/accounts${listQuery(params)}`);
}

export function createAccount(
  token: string,
  data: FinancialAccountCreateRequest,
): Promise<FinancialAccount> {
  return request(token, '/banks/accounts', { method: 'POST', body: JSON.stringify(data) });
}

export function updateAccount(
  token: string,
  id: number,
  data: FinancialAccountUpdateRequest,
): Promise<FinancialAccount> {
  return request(token, `/banks/accounts/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(data),
  });
}

export function archiveAccount(token: string, id: number): Promise<null> {
  return request(token, `/banks/accounts/${id}`, { method: 'DELETE' });
}

export function restoreAccount(token: string, id: number): Promise<FinancialAccount> {
  return request(token, `/banks/accounts/${id}/restore`, { method: 'POST' });
}

export async function listAllInstitutions(token: string): Promise<FinancialInstitution[]> {
  const items: FinancialInstitution[] = [];
  let cursor: string | undefined;
  do {
    const page = await listInstitutions(token, {
      limit: 100,
      cursor,
      include_archived: true,
    });
    items.push(...page.items);
    cursor = page.has_more && page.next_cursor ? page.next_cursor : undefined;
  } while (cursor);
  return items;
}

export async function listAllAccounts(token: string): Promise<FinancialAccount[]> {
  const items: FinancialAccount[] = [];
  let cursor: string | undefined;
  do {
    const page = await listAccounts(token, { limit: 100, cursor, include_archived: true });
    items.push(...page.items);
    cursor = page.has_more && page.next_cursor ? page.next_cursor : undefined;
  } while (cursor);
  return items;
}

export function getAccountPosition(token: string, id: number): Promise<AccountPosition> {
  return request(token, `/banks/accounts/${id}/position`);
}
