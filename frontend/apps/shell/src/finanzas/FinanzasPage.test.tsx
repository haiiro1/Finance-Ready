// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import type { FinancialCategory, FinancialEvent } from '@finance-ready/shared-types';
import { button, change, click, flush, render } from '../test/dom';
import {
  createManualFinancialEvent,
  getFinancialSummary,
  listFinancialEvents,
} from '../transactions/transactionsApi';
import { listAllCategories } from '../transactions/categoriesApi';
import { FinanzasPage } from './FinanzasPage';

const auth = vi.hoisted(() => ({
  token: 'token',
  user: { id: 1 },
  logout: () => undefined,
}));
vi.mock('../auth/useAuth', () => ({ useAuth: () => auth }));
vi.mock('../banks/banksApi', () => ({
  listAllAccounts: vi.fn(async () => [
    { id: 4, name: 'Cuenta corriente', currency: 'CLP', archived_at: null },
    { id: 5, name: 'Ahorro', currency: 'CLP', archived_at: null },
  ]),
}));
vi.mock('../transactions/categoriesApi', () => ({
  listAllCategories: vi.fn(async () => [
    { id: 8, name: 'Sin categoría', type: 'expense', is_protected: true, deleted_at: null },
    { id: 9, name: 'Comida', type: 'expense', is_protected: false, deleted_at: null },
  ]),
}));
vi.mock('../cards/cardsApi', () => ({
  listAllCards: vi.fn(async () => []),
  listCurrencyBooks: vi.fn(async () => ({ items: [] })),
}));
vi.mock('../loans/loansApi', () => ({
  listAllLoans: vi.fn(async () => []),
  listAllCounterparties: vi.fn(async () => []),
}));
vi.mock('../settings/settingsApi', () => ({
  getFinancialPreferences: vi.fn(async () => ({
    timezone: 'America/Santiago',
    default_currency: 'CLP',
  })),
}));
vi.mock('../transactions/transactionsApi', async (original) => ({
  ...(await original<typeof import('../transactions/transactionsApi')>()),
  listFinancialEvents: vi.fn(),
  getFinancialSummary: vi.fn(),
  createManualFinancialEvent: vi.fn(),
}));

const event = {
  id: 30,
  kind: 'manual_expense',
  occurred_on: '2026-12-26',
  description: 'Supermercado',
  account_postings: [
    { id: 1, account_id: 4, direction: 'outflow', amount: '32500', currency: 'CLP' },
  ],
  card_postings: [],
  loan_postings: [],
  result_postings: [
    {
      id: 2,
      category_id: 9,
      result_type: 'expense',
      direction: 'increase',
      amount: '32500',
      currency: 'CLP',
    },
  ],
  duplicate_warning: false,
} as unknown as FinancialEvent;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-28T15:00:00Z') });
  vi.mocked(listFinancialEvents).mockResolvedValue({
    items: [event],
    next_cursor: null,
    has_more: false,
  });
  vi.mocked(getFinancialSummary).mockResolvedValue({
    groups: [
      { currency: 'CLP', income: '100000', expense: '32500', result_net: '67500', event_count: 2 },
    ],
    monthly: [],
    expenses_by_category: [],
  } as unknown as Awaited<ReturnType<typeof getFinancialSummary>>);
  vi.mocked(createManualFinancialEvent).mockResolvedValue(event);
});

afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
  document.body.innerHTML = '';
});

async function open(url = '/finanzas') {
  const { container } = await render(
    <MemoryRouter initialEntries={[url]}>
      <FinanzasPage />
    </MemoryRouter>,
  );
  await flush();
  return container;
}

const plain = (container: Element) => container.textContent?.replace(/\s/g, ' ');

test('the pills and the search filter the list but keep the totals of the month', async () => {
  const container = await open();
  expect(plain(container)).toContain('En diciembre te quedan $ 67.500.');
  expect(plain(container)).toContain('26 dic');
  const summaries = vi.mocked(getFinancialSummary).mock.calls.length;

  await click(button(container, 'Entre tus cuentas'));
  await flush();
  expect(vi.mocked(listFinancialEvents).mock.lastCall?.[1]).toMatchObject({
    kind: 'account_transfer',
  });
  await click(button(container, 'Todo'));
  await change(container.querySelector<HTMLInputElement>('input[type=search]')!, 'super');
  await vi.waitFor(() =>
    expect(vi.mocked(listFinancialEvents).mock.lastCall?.[1]).toMatchObject({ q: 'super' }),
  );
  expect(vi.mocked(getFinancialSummary).mock.calls).toHaveLength(summaries);
});

test('an expense only needs its amount, and closing keeps what was typed', async () => {
  let container = await open('/finanzas?registrar=gasto');
  const amount = () => container.querySelector<HTMLInputElement>('#event-amount')!;
  await change(amount(), '12990');
  document.body.innerHTML = '';

  container = await open('/finanzas?registrar=gasto');
  expect(amount().value).toBe('12.990');
  await click(button(container, 'Comida'));
  await click(button(container, 'Guardar gasto'));
  await flush();
  expect(vi.mocked(createManualFinancialEvent).mock.calls[0][1]).toMatchObject({
    kind: 'manual_expense',
    account_id: 4,
    category_id: 9,
    amount: '12990',
    description: 'Comida',
  });

  document.body.innerHTML = '';
  container = await open('/finanzas?registrar=gasto');
  expect(amount().value).toBe('');
});

test('every category is on screen, so a new one is never hidden', async () => {
  const names = Array.from({ length: 12 }, (_, index) => `Gasto ${index + 1}`);
  vi.mocked(listAllCategories).mockResolvedValueOnce(
    names.map(
      (name, index) =>
        ({
          id: index + 1,
          name,
          type: 'expense',
          is_protected: false,
          deleted_at: null,
        }) as FinancialCategory,
    ),
  );
  const container = await open('/finanzas?registrar=gasto');
  for (const name of names) expect(button(container, name)).toBeTruthy();
});

test('an expense can say it was paid by credit without having a card', async () => {
  const container = await open('/finanzas?registrar=gasto');
  await change(container.querySelector<HTMLInputElement>('#event-amount')!, '5000');
  await click(button(container, 'Crédito'));
  expect(plain(container)).toContain('Cuando pagues la tarjeta, no lo anotes de nuevo.');
  await click(button(container, 'Guardar gasto'));
  await flush();
  expect(vi.mocked(createManualFinancialEvent).mock.calls[0][1]).toMatchObject({
    account_id: 4,
    payment_method: 'credit',
  });
});
