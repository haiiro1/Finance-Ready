// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import type {
  CardBillingCycle,
  CardCurrencyBookListResponse,
  CardObligation,
  FinancialAccount,
  FinancialCard,
  FinancialCategory,
  FinancialCounterparty,
  LoanInstallment,
  LoanObligation,
  SubscriptionResponsibility,
} from '@finance-ready/shared-types';
import { button, byLabel, change, click, deferred, flush, render } from '../test/dom';
import { LoansWorkspace } from './LoansWorkspace';
import {
  getCardObligation,
  listAllBillingCycles,
  listAllCards,
  listCurrencyBooks,
} from '../cards/cardsApi';
import { listAllCounterparties, listAllInstallments, listAllLoans, payLoan } from './loansApi';
import { listResponsibilities, reimburse } from '../subscriptions/subscriptionsApi';

// Stable like the real AuthProvider: a new logout per render would re-run the load effects forever.
const auth = vi.hoisted(() => ({ token: 'token', logout: () => undefined }));
vi.mock('../auth/useAuth', () => ({ useAuth: () => auth }));
vi.mock('../banks/banksApi', () => ({
  listAllAccounts: vi.fn(async () => [account]),
  listAllInstitutions: vi.fn(async () => [{ id: 1, name: 'Banco QA', archived_at: null }]),
}));
vi.mock('../transactions/categoriesApi', () => ({
  listFinancialCategories: vi.fn(async () => ({
    items: [category],
    next_cursor: null,
    has_more: false,
  })),
  createFinancialCategory: vi.fn(),
}));
vi.mock('../cards/cardsApi', () => ({
  listAllCards: vi.fn(async () => []),
  listCurrencyBooks: vi.fn(async () => ({ items: [] })),
  listAllBillingCycles: vi.fn(async () => []),
  getCardObligation: vi.fn(),
  createCardCashAdvance: vi.fn(),
}));
vi.mock('../subscriptions/subscriptionsApi', () => ({
  listResponsibilities: vi.fn(async () => ({ items: [] })),
  reimburse: vi.fn(),
}));
vi.mock('./loansApi', async (original) => ({
  ...(await original<typeof import('./loansApi')>()),
  listAllLoans: vi.fn(),
  listAllCounterparties: vi.fn(async () => []),
  listAllInstallments: vi.fn(),
  payLoan: vi.fn(),
}));

const stamp = '2026-12-01T00:00:00Z';
const account = {
  id: 4,
  name: 'Cuenta corriente',
  currency: 'CLP',
  archived_at: null,
} as FinancialAccount;
const category = {
  id: 9,
  name: 'Intereses',
  type: 'expense',
  deleted_at: null,
} as FinancialCategory;
const loan = {
  id: 12,
  direction: 'borrowed',
  counterparty_id: null,
  institution_id: 1,
  name: 'Crédito de consumo',
  currency: 'CLP',
  principal: '600000',
  amortization_method: 'fixed_payment',
  rate: '0',
  rate_period: 'monthly',
  cae: null,
  installment_count: 2,
  started_on: '2026-11-01',
  first_due_on: '2026-12-01',
  insurance_amount: '0',
  fee_amount: '0',
  other_cost_amount: '0',
  day_count_convention: 'actual_365',
  status: 'active',
  outstanding_principal: '600000',
  is_overdue: false,
  due_this_month: '0',
  overdue_amount: '0',
  paid_installment_count: 0,
  next_installment: {
    id: 31,
    sequence: 1,
    due_on: '2026-12-01',
    remaining_amount: '300000',
    status: 'scheduled',
  },
  created_at: stamp,
  updated_at: stamp,
  archived_at: null,
} as LoanObligation;
const installment = (id: number, sequence: number): LoanInstallment => ({
  id,
  sequence,
  due_on: `2027-0${sequence}-01`,
  principal_amount: '300000',
  interest_amount: '0',
  insurance_amount: '0',
  fee_amount: '0',
  other_cost_amount: '0',
  total_amount: '300000',
  status: 'scheduled',
  paid_amount: '0',
  created_at: stamp,
  updated_at: stamp,
});

beforeEach(() => {
  vi.mocked(listAllLoans).mockResolvedValue([loan]);
  vi.mocked(listAllInstallments).mockResolvedValue([installment(31, 1), installment(32, 2)]);
});
afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
  document.body.innerHTML = '';
});

test('loan payment: locks while sending, keeps the key on retry, confirms only after the response', async () => {
  const { container } = await render(
    <MemoryRouter>
      <LoansWorkspace />
    </MemoryRouter>,
  );
  await flush();
  const text = container.textContent?.replace(/\s/g, ' ');
  expect(text).toContain('Debes $ 600.000.');
  expect(text).toContain('Pagaste 0 de 2 cuotas de $ 300.000');
  await click(button(container, 'Pagar cuota'));
  await flush();
  await flush(); // installment amounts are applied on the next frame

  const first = deferred<unknown>();
  vi.mocked(payLoan).mockReturnValueOnce(first.promise);
  await click(button(container, 'Confirmar pago'));

  expect(button(container, 'Confirmando…').disabled).toBe(true);
  expect(container.textContent).not.toContain('Pago registrado');
  const sent = vi.mocked(payLoan).mock.calls[0][2];
  expect(sent).toMatchObject({ account_id: 4, installment_id: 31, principal_amount: '300000' });

  first.reject({
    status: null,
    code: 'network_error',
    message: 'No se pudo conectar con el servidor.',
    field: null,
  });
  await flush();
  expect(button(container, 'Confirmar pago').disabled).toBe(false);
  expect(container.textContent).not.toContain('Pago registrado');

  vi.mocked(payLoan).mockResolvedValueOnce({});
  await click(button(container, 'Confirmar pago'));
  await flush();
  await flush();

  expect(vi.mocked(payLoan).mock.calls[1][2].idempotency_key).toBe(sent.idempotency_key);
  expect(container.textContent).toContain('Pago registrado junto con su movimiento financiero.');
});

test('the oldest pending installment is recommended, paying another one ahead is a choice', async () => {
  vi.mocked(listAllInstallments).mockResolvedValue([
    { ...installment(31, 1), status: 'paid', paid_amount: '300000' },
    { ...installment(32, 2), status: 'overdue', paid_amount: '100000' },
    installment(33, 3),
  ]);
  vi.mocked(payLoan).mockResolvedValue({} as never);
  const { container } = await render(
    <MemoryRouter>
      <LoansWorkspace />
    </MemoryRouter>,
  );
  await flush();
  await click(button(container, 'Pagar cuota'));
  await flush();
  await flush();
  const recommended = container.querySelector<HTMLButtonElement>('button[aria-pressed]')!;
  expect(recommended.getAttribute('aria-pressed')).toBe('true');
  expect(recommended.textContent?.replace(/\s/g, ' ')).toMatch(
    /pagar la cuota 2Venció.*\$ 200\.000/,
  );

  await change(
    container.querySelector<HTMLSelectElement>('select[aria-label="Otra cuota"]')!,
    '33',
  );
  expect(recommended.getAttribute('aria-pressed')).toBe('false');
  expect(container.textContent).toContain('La cuota 2 seguirá pendiente');

  await click(recommended);
  await click(button(container, 'Confirmar pago'));
  await flush();
  expect(vi.mocked(payLoan).mock.calls[0][2]).toMatchObject({
    installment_id: 32,
    principal_amount: '200000',
  });
});

test('a debt in USD is paid back into a CLP account with both amounts', async () => {
  vi.mocked(listAllLoans).mockResolvedValue([
    { ...loan, direction: 'lent', counterparty_id: 3, institution_id: null, currency: 'USD' },
  ]);
  vi.mocked(listAllInstallments).mockResolvedValue([
    { ...installment(31, 1), principal_amount: '20.50', total_amount: '20.50' },
  ]);
  vi.mocked(payLoan).mockResolvedValue({} as never);
  const { container } = await render(
    <MemoryRouter>
      <LoansWorkspace />
    </MemoryRouter>,
  );
  await flush();
  await click(button(container, 'Ya me pagó'));
  await flush();
  await flush();
  await click(button(container, 'Confirmar pago'));
  expect(byLabel(container, 'Llegó en CLP').validity.valueMissing).toBe(true);
  expect(payLoan).not.toHaveBeenCalled();

  await change(byLabel(container, 'Llegó en CLP'), '20500');
  expect(container.textContent).toMatch(/Tipo de cambio: \$\s1\.000 por USD/);
  await click(button(container, 'Confirmar pago'));
  await flush();
  expect(vi.mocked(payLoan).mock.calls[0][2]).toMatchObject({
    account_id: 4,
    principal_amount: '20.5',
    account_amount: '20500',
  });
});

const charge = (id: number, person: string, dueOn: string): SubscriptionResponsibility => ({
  id,
  subscription_id: 1,
  subscription_name: 'YouTube',
  renewal_id: id,
  due_on: dueOn,
  participant_id: 1,
  participant_alias: person,
  amount: '2200',
  reimbursed_amount: '0',
  pending_amount: '2200',
  currency: 'CLP',
  status: 'pending',
  created_at: stamp,
});

test('shared subscriptions are owed by person and month next to their other debts', async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-02-10T15:00:00Z') });
  const year = 2027;
  vi.mocked(listAllLoans).mockResolvedValue([
    {
      ...loan,
      id: 20,
      direction: 'lent',
      counterparty_id: 3,
      institution_id: null,
      name: 'Entradas',
      principal: '10000',
      outstanding_principal: '10000',
      installment_count: 1,
      first_due_on: null,
      next_installment: null,
    } as LoanObligation,
  ]);
  vi.mocked(listAllCounterparties).mockResolvedValueOnce([
    { id: 3, alias: 'sandra ', archived_at: null } as FinancialCounterparty,
  ]);
  vi.mocked(listResponsibilities).mockResolvedValueOnce({
    items: [
      charge(2, 'Sandra', `${year}-02-28`),
      charge(1, 'Sandra', `${year}-01-28`),
      charge(3, 'Seba', `${year}-01-28`),
    ],
  });
  const { container } = await render(
    <MemoryRouter>
      <LoansWorkspace />
    </MemoryRouter>,
  );
  await flush();
  const text = () => container.textContent!.replace(/\s/g, ' ');
  expect(text()).toContain('te deben $ 16.600.');
  expect(text()).toContain(
    'SandraDebe $ 2.200 atrasados desde el 31 de eneroA pagar este mes$ 4.400Deuda total$ 14.400YouTube, eneroCobro del 28 de enero, atrasado$ 2.200Ya me pagóYouTube, febrero',
  );
  expect(text()).toContain('Entradas');
  expect(text()).toContain(
    'SebaDebe $ 2.200 atrasados desde el 31 de eneroA pagar este mes$ 2.200Deuda total$ 2.200YouTube, enero',
  );
  expect(text()).not.toContain('cuota');

  vi.mocked(reimburse).mockResolvedValueOnce({} as never);
  await click(container.querySelector('[aria-label="Ya me pagó: Sandra, YouTube, enero"]')!);
  await click(button(document.body, 'Registrar pago'));
  await flush();
  expect(vi.mocked(reimburse).mock.calls[0].slice(1)).toMatchObject([
    1,
    { account_id: 4, amount: '2200' },
  ]);
  expect(listResponsibilities).toHaveBeenCalledTimes(2);
  expect(text()).toContain('Registraste que Sandra te pagó $ 2.200.');
});

test('debts still show when shared subscriptions fail to load', async () => {
  vi.mocked(listResponsibilities).mockRejectedValueOnce({
    status: 500,
    code: 'server_error',
    message: '',
    field: null,
  });
  const { container } = await render(
    <MemoryRouter>
      <LoansWorkspace />
    </MemoryRouter>,
  );
  await flush();
  expect(container.textContent).toContain('Crédito de consumo');
  expect(container.textContent).toContain('No pudimos cargar tus suscripciones compartidas');
  await click(button(container, 'Reintentar'));
  await flush();
  expect(container.textContent).toContain('Nadie te debe por ahora.');
});

test('what you owe: this month of a card is apart from its total debt', async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-01-02T12:00:00') });
  vi.mocked(listAllLoans).mockResolvedValue([]);
  vi.mocked(listAllCards).mockResolvedValue([
    { id: 7, alias: 'Visa', type: 'credit', institution_id: 1, archived_at: null },
  ] as FinancialCard[]);
  vi.mocked(listCurrencyBooks).mockResolvedValue({
    items: [{ id: 70, currency: 'CLP', book_type: 'credit', archived_at: null }],
  } as CardCurrencyBookListResponse);
  vi.mocked(listAllBillingCycles).mockResolvedValue([
    { id: 1, status: 'open', closing_on: '2026-12-22', due_on: '2027-01-07' },
    { id: 2, status: 'open', closing_on: '2027-01-22', due_on: '2027-02-07' },
  ] as CardBillingCycle[]);
  vi.mocked(getCardObligation).mockImplementation(
    async (_token, _card, _book, cycleId) =>
      ({ obligation: cycleId === 1 ? '180000' : '500000' }) as CardObligation,
  );
  const { container } = await render(
    <MemoryRouter>
      <LoansWorkspace />
    </MemoryRouter>,
  );
  await flush();
  await flush();
  const text = container.textContent?.replace(/\s/g, ' ');
  expect(text).toContain('A pagar este mes$ 180.000Deuda total$ 500.000');
  expect(text).toContain('Este mes $ 180.000Total $ 500.000');
});
