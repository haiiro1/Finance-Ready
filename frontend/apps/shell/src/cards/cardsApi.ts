import type {
  CardBillingCycle,
  CardBillingCycleListResponse,
  CardBillingCycleUpdateRequest,
  CardCurrencyBook,
  CardCurrencyBookCreateRequest,
  CardCurrencyBookListResponse,
  CardCurrencyBookUpdateRequest,
  CardObligation,
  CardPaymentRequest,
  CardCashAdvanceRequest,
  CardOpeningDebtRequest,
  CardPurchaseRequest,
  FinancialEvent,
  FinancialCard,
  FinancialCardCreateRequest,
  FinancialCardListResponse,
  FinancialCardUpdateRequest,
} from '@finance-ready/shared-types';
import { cachedFetch } from '../apiCache';
import { appConfig } from '../config';

export type CardsApiError = {
  status: number | null;
  code: string;
  message: string;
  field: string | null;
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
  if (status === 403) return 'No tienes permiso para realizar esta acción.';
  if (status === 404) return 'El producto ya no está disponible.';
  if (status === 409) return 'La operación entra en conflicto con el estado actual.';
  if (status === 422) return 'Revisa los datos ingresados.';
  if (status >= 500) return 'El servidor no pudo completar la operación.';
  return `Error inesperado (${status}).`;
}

function parseError(status: number, body: unknown): CardsApiError {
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
    code: status === 404 ? 'not_found' : status === 409 ? 'conflict' : 'unexpected_error',
    message: fallbackMessage(status),
    field: null,
  };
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
    } satisfies CardsApiError;
  }
  const body = await safeJson(response);
  if (!response.ok) throw parseError(response.status, body);
  return body as T;
}

export function listCards(
  token: string,
  cursor?: string,
  includeArchived = false,
): Promise<FinancialCardListResponse> {
  const query = new URLSearchParams({ limit: '100' });
  if (cursor) query.set('cursor', cursor);
  if (includeArchived) query.set('include_archived', 'true');
  return request(token, `/cards?${query.toString()}`);
}

export async function listAllCards(token: string): Promise<FinancialCard[]> {
  const items: FinancialCard[] = [];
  let cursor: string | undefined;
  do {
    const page = await listCards(token, cursor, true);
    items.push(...page.items);
    cursor = page.has_more && page.next_cursor ? page.next_cursor : undefined;
  } while (cursor);
  return items;
}

export function createCard(
  token: string,
  data: FinancialCardCreateRequest,
): Promise<FinancialCard> {
  return request(token, '/cards', { method: 'POST', body: JSON.stringify(data) });
}

export function updateCard(
  token: string,
  cardId: number,
  data: FinancialCardUpdateRequest,
): Promise<FinancialCard> {
  return request(token, `/cards/${cardId}`, { method: 'PATCH', body: JSON.stringify(data) });
}

export function archiveCard(token: string, cardId: number): Promise<null> {
  return request(token, `/cards/${cardId}`, { method: 'DELETE' });
}

export function restoreCard(token: string, cardId: number): Promise<FinancialCard> {
  return request(token, `/cards/${cardId}/restore`, { method: 'POST' });
}

export function listCurrencyBooks(
  token: string,
  cardId: number,
  includeArchived = true,
): Promise<CardCurrencyBookListResponse> {
  return request(
    token,
    `/cards/${cardId}/currency-books?include_archived=${String(includeArchived)}`,
  );
}

export function createCurrencyBook(
  token: string,
  cardId: number,
  data: CardCurrencyBookCreateRequest,
): Promise<CardCurrencyBook> {
  return request(token, `/cards/${cardId}/currency-books`, {
    method: 'POST',
    body: JSON.stringify(data),
  });
}

export function updateCurrencyBook(
  token: string,
  cardId: number,
  bookId: number,
  data: CardCurrencyBookUpdateRequest,
): Promise<CardCurrencyBook> {
  return request(token, `/cards/${cardId}/currency-books/${bookId}`, {
    method: 'PATCH',
    body: JSON.stringify(data),
  });
}

export function archiveCurrencyBook(token: string, cardId: number, bookId: number): Promise<null> {
  return request(token, `/cards/${cardId}/currency-books/${bookId}`, { method: 'DELETE' });
}

export function restoreCurrencyBook(
  token: string,
  cardId: number,
  bookId: number,
): Promise<CardCurrencyBook> {
  return request(token, `/cards/${cardId}/currency-books/${bookId}/restore`, {
    method: 'POST',
  });
}

export async function listAllBillingCycles(
  token: string,
  cardId: number,
  bookId: number,
): Promise<CardBillingCycle[]> {
  const items: CardBillingCycle[] = [];
  let cursor: string | undefined;
  do {
    const query = new URLSearchParams({ limit: '100' });
    if (cursor) query.set('cursor', cursor);
    const page = await request<CardBillingCycleListResponse>(
      token,
      `/cards/${cardId}/currency-books/${bookId}/cycles?${query.toString()}`,
    );
    items.push(...page.items);
    cursor = page.has_more && page.next_cursor ? page.next_cursor : undefined;
  } while (cursor);
  return items;
}

export function createCardPurchase(
  token: string,
  cardId: number,
  data: CardPurchaseRequest,
): Promise<FinancialEvent> {
  return request(token, `/cards/${cardId}/purchases`, {
    method: 'POST',
    body: JSON.stringify(data),
  });
}

export function createCardOpeningDebt(
  token: string,
  cardId: number,
  data: CardOpeningDebtRequest,
): Promise<FinancialEvent> {
  return request(token, `/cards/${cardId}/opening-debt`, {
    method: 'POST',
    body: JSON.stringify(data),
  });
}

export function createCardCashAdvance(
  token: string,
  cardId: number,
  data: CardCashAdvanceRequest,
): Promise<FinancialEvent> {
  return request(token, `/cards/${cardId}/cash-advances`, {
    method: 'POST',
    body: JSON.stringify(data),
  });
}

export function getCardObligation(
  token: string,
  cardId: number,
  bookId: number,
  cycleId?: number,
): Promise<CardObligation> {
  const query = cycleId ? `?cycle_id=${cycleId}` : '';
  return request(token, `/cards/${cardId}/currency-books/${bookId}/obligation${query}`);
}

export function payBillingCycle(
  token: string,
  cardId: number,
  cycleId: number,
  data: CardPaymentRequest,
): Promise<FinancialEvent> {
  return request(token, `/cards/${cardId}/billing-cycles/${cycleId}/payments`, {
    method: 'POST',
    body: JSON.stringify(data),
  });
}

export function updateBillingCycle(
  token: string,
  cardId: number,
  bookId: number,
  cycleId: number,
  data: CardBillingCycleUpdateRequest,
): Promise<CardBillingCycle> {
  return request(token, `/cards/${cardId}/currency-books/${bookId}/cycles/${cycleId}`, {
    method: 'PATCH',
    body: JSON.stringify(data),
  });
}
