// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import type {
  CardBillingCycle,
  CardCurrencyBook,
  FinancialAccount,
  FinancialCard,
  FinancialCategory,
  FinancialEvent,
  RenewalActionResponse,
  Subscription,
  SubscriptionParticipant,
} from '@finance-ready/shared-types';
import { button, byLabel, change, click, deferred, flush, render } from '../test/dom';
import {
  createCardPurchase,
  listAllBillingCycles,
  listAllCards,
  listCurrencyBooks,
} from '../cards/cardsApi';
import { listAllCategories } from '../transactions/categoriesApi';
import { SuscripcionesPage } from './SuscripcionesPage';
import {
  changeSubscriptionStatus,
  createParticipant,
  createSubscription,
  listRenewals,
  listSubscriptions,
  payRenewal,
  setShareRule,
} from '../subscriptions/subscriptionsApi';

const auth = vi.hoisted(() => ({ token: 'token', logout: () => undefined }));
vi.mock('../auth/useAuth', () => ({ useAuth: () => auth }));
vi.mock('../banks/banksApi', () => ({ listAllAccounts: vi.fn(async () => [account]) }));
vi.mock('../cards/cardsApi', () => ({
  listAllCards: vi.fn(async () => []),
  listCurrencyBooks: vi.fn(),
  listAllBillingCycles: vi.fn(),
  createCardPurchase: vi.fn(),
}));
vi.mock('../transactions/categoriesApi', () => ({
  listAllCategories: vi.fn(async () => [category]),
  createFinancialCategory: vi.fn(),
}));
vi.mock('../subscriptions/subscriptionsApi', () => ({
  listSubscriptions: vi.fn(),
  getSubscriptionSummary: vi.fn(async () => ({
    items: [
      {
        currency: 'CLP',
        active_count: 1,
        monthly_cost: '9990',
        my_monthly_part: '4995',
        owed_to_me: '2000',
        approximate: false,
      },
    ],
    shared_with: { 1: 1 },
    upcoming_shared: [],
    in_clp: null,
  })),
  createSubscription: vi.fn(),
  updateSubscription: vi.fn(),
  changeSubscriptionStatus: vi.fn(),
  listRenewals: vi.fn(),
  payRenewal: vi.fn(),
  skipRenewal: vi.fn(),
  listParticipants: vi.fn(async () => ({ items: [] })),
  listResponsibilities: vi.fn(async () => ({ items: [] })),
  getShareRule: vi.fn(async () => ({ subscription_id: 1, owner_weight: 1, shares: [] })),
  setShareRule: vi.fn(),
  createParticipant: vi.fn(),
  renameParticipant: vi.fn(),
  archiveParticipant: vi.fn(),
  reimburse: vi.fn(),
}));

const account = {
  id: 4,
  name: 'Cuenta corriente',
  currency: 'CLP',
  archived_at: null,
} as FinancialAccount;
const category = {
  id: 9,
  name: 'Servicios',
  type: 'expense',
  deleted_at: null,
} as FinancialCategory;
const subscription: Subscription = {
  id: 1,
  name: 'Streaming',
  amount: '9990',
  currency: 'CLP',
  frequency: 'monthly',
  interval_count: 1,
  anchor_on: '2026-12-20',
  next_renewal_on: '2026-12-20',
  is_overdue: false,
  status: 'active',
  account_id: 4,
  card_id: null,
  category_id: 9,
  owner_weight: 1,
  paid_renewal_count: 0,
  last_paid_on: null,
  paused_at: null,
  cancelled_at: null,
  created_at: '2026-12-01T00:00:00Z',
  updated_at: '2026-12-01T00:00:00Z',
  archived_at: null,
};

beforeEach(() => {
  vi.mocked(listSubscriptions).mockResolvedValue({
    items: [subscription],
    next_cursor: null,
    has_more: false,
  });
  vi.mocked(listRenewals).mockResolvedValue({
    recorded: [],
    upcoming: [
      {
        id: null,
        subscription_id: 1,
        due_on: '2026-12-20',
        status: 'pending',
        amount: '9990',
        currency: 'CLP',
        event_id: null,
      },
    ],
  });
});

afterEach(() => {
  vi.clearAllMocks();
  document.body.innerHTML = '';
});

test('lists real subscriptions and shows upcoming renewals as not yet spent', async () => {
  const { container } = await render(
    <MemoryRouter>
      <SuscripcionesPage />
    </MemoryRouter>,
  );
  await flush();
  const text = container.textContent?.replace(/\s/g, '');
  expect(text).toContain('Tecuestan$9.990almes');
  expect(text).toContain('Tepagan$4.995,asíquetúpones$4.995');
  expect(text).toContain('Hoytedeben$2.000');
  expect(container.textContent).toContain('La próxima es Streaming');
  expect(container.textContent).toContain('Compartida con 1 persona');
  expect(container.textContent).toContain('Streaming');
  await click(button(container, /Streaming/));
  await flush();
  expect(container.textContent).toMatch(/Mensual,\s*se cobra el día \d+/);
  expect(container.textContent).not.toContain('Todavía no son gastos');
  expect(container.textContent).toContain('Aún no registras cobros');
});

test('a failed payment retried with the same data reuses its idempotency key', async () => {
  const paid: RenewalActionResponse = {
    renewal: {
      id: 5,
      subscription_id: 1,
      due_on: '2026-12-20',
      status: 'paid',
      amount: '9990',
      currency: 'CLP',
      event_id: 77,
    },
    subscription: {
      ...subscription,
      next_renewal_on: '2027-01-20',
      paid_renewal_count: 1,
      last_paid_on: '2026-12-20',
      updated_at: '2026-12-12T00:00:00Z',
    },
  };
  const second = deferred<RenewalActionResponse>();
  vi.mocked(payRenewal)
    .mockRejectedValueOnce({
      status: null,
      code: 'network_error',
      message: 'Sin conexión.',
      field: null,
    })
    .mockReturnValueOnce(second.promise);
  const { container } = await render(
    <MemoryRouter>
      <SuscripcionesPage />
    </MemoryRouter>,
  );
  await flush();
  await click(button(container, /Streaming/));
  await flush();
  await click(button(container, 'Registrar pago'));
  await click(button(container, 'Registrar pago'));
  await flush();
  expect(container.textContent).toContain('Sin conexión.');

  await click(button(container, 'Registrar pago'));
  expect(container.textContent).toContain('Registrando…');
  expect(container.textContent).not.toContain('Registraste el pago');
  second.resolve(paid);
  await flush();

  const [first, retry] = vi.mocked(payRenewal).mock.calls;
  expect(first[2]).toMatchObject({
    due_on: '2026-12-20',
    account_id: 4,
    category_id: 9,
    amount: '9990',
  });
  expect(retry[2].idempotency_key).toBe(first[2].idempotency_key);
  expect(container.textContent).toContain('Registraste el pago de Streaming.');
});

test('creating sends canonical amounts and the chosen calendar', async () => {
  vi.mocked(createSubscription).mockResolvedValue({ ...subscription, id: 2, name: 'Nube' });
  const { container } = await render(
    <MemoryRouter>
      <SuscripcionesPage />
    </MemoryRouter>,
  );
  await flush();
  await click(button(container, 'Agregar suscripción'));
  await change(byLabel(container, 'Servicio'), 'Nube');
  await change(byLabel(container, 'Moneda'), 'USD');
  await change(byLabel(container, 'Monto de cada cobro'), '2,99');
  await change(container.querySelector('input[type="number"]')!, '3');
  await change(byLabel(container, 'Fecha de un cobro'), '2026-01-31');
  await click(
    button(document.querySelector<HTMLElement>('[role="dialog"]')!, 'Agregar suscripción'),
  );
  await flush();
  expect(createSubscription).toHaveBeenCalledWith('token', {
    name: 'Nube',
    amount: '2.99',
    currency: 'USD',
    frequency: 'monthly',
    interval_count: 3,
    anchor_on: '2026-01-31',
    account_id: null,
    card_id: null,
    category_id: null,
  });
  expect(setShareRule).not.toHaveBeenCalled();
  expect(container.textContent).toContain('Agregaste Nube.');
});

test('a new subscription can be shared from the start, even if the owner does not pay', async () => {
  vi.mocked(createSubscription).mockResolvedValue({ ...subscription, id: 2, name: 'Spotify' });
  vi.mocked(createParticipant).mockResolvedValue({
    id: 7,
    alias: 'Beto',
    archived_at: null,
  } as SubscriptionParticipant);
  const { container } = await render(
    <MemoryRouter>
      <SuscripcionesPage />
    </MemoryRouter>,
  );
  await flush();
  await click(button(container, 'Agregar suscripción'));
  await flush();
  await change(byLabel(container, 'Servicio'), 'Spotify');
  await change(byLabel(container, 'Monto de cada cobro'), '10000');
  const dialog = document.querySelector<HTMLElement>('[role="dialog"]')!;
  await change(byLabel(dialog, 'Agregar persona'), 'Beto');
  await click(button(dialog, 'Agregar'));
  await flush();
  const yoNoPago = [...container.querySelectorAll('label')]
    .find((label) => label.textContent?.includes('Yo también pago una parte'))!
    .querySelector('input')!;
  expect(container.textContent?.replace(/\s/g, '')).toContain('Tú$5.000Beto$5.000');
  await click(yoNoPago);
  expect(container.textContent?.replace(/\s/g, '')).toContain('Beto$10.000');
  await click(
    button(document.querySelector<HTMLElement>('[role="dialog"]')!, 'Agregar suscripción'),
  );
  await flush();
  expect(createParticipant).toHaveBeenCalledWith('token', 'Beto');
  expect(setShareRule).toHaveBeenCalledWith('token', 2, {
    owner_weight: 0,
    shares: [{ participant_id: 7, weight: 1 }],
  });
});

test('a paused subscription can be resumed from its row', async () => {
  const paused: Subscription = {
    ...subscription,
    status: 'paused',
    paused_at: '2026-11-15T12:00:00Z',
  };
  vi.mocked(listSubscriptions).mockResolvedValue({
    items: [paused],
    next_cursor: null,
    has_more: false,
  });
  vi.mocked(changeSubscriptionStatus).mockResolvedValue({
    ...subscription,
    updated_at: '2026-12-02T00:00:00Z',
  });
  const { container } = await render(
    <MemoryRouter>
      <SuscripcionesPage />
    </MemoryRouter>,
  );
  await flush();
  expect(container.textContent).toContain('En pausa desde noviembre. No se cuenta en el total');
  await click(button(container, 'Reactivar'));
  await flush();
  expect(changeSubscriptionStatus).toHaveBeenCalledWith('token', 1, 'resume');
  expect(container.textContent).toContain('Reanudaste Streaming.');
});

test('"Sin categoría" is offered once when the category is optional', async () => {
  vi.mocked(listAllCategories).mockResolvedValueOnce([
    category,
    { ...category, id: 8, name: 'Sin categoría', is_protected: true },
  ]);
  const { container } = await render(
    <MemoryRouter>
      <SuscripcionesPage />
    </MemoryRouter>,
  );
  await flush();
  await click(button(container, 'Agregar suscripción'));
  await flush();
  const select = byLabel(container, 'Categoría (opcional)') as unknown as HTMLSelectElement;
  expect([...select.options].map((option) => option.text)).toEqual(['Sin categoría', 'Servicios']);
});

test('an earlier charge is recorded with its own date', async () => {
  vi.mocked(listRenewals).mockResolvedValue({
    recorded: [],
    upcoming: [],
    past_due_on: ['2026-11-20', '2026-10-20'],
  });
  vi.mocked(payRenewal).mockResolvedValueOnce({ subscription } as RenewalActionResponse);
  const { container } = await render(
    <MemoryRouter>
      <SuscripcionesPage />
    </MemoryRouter>,
  );
  await flush();
  await click(button(container, /Streaming/));
  await flush();
  await change(byLabel(container, '¿Falta un cobro anterior?'), '2026-11-20');
  expect(container.textContent).toContain('Cobro del 20 nov 2026');
  await click(button(container, 'Registrar pago'));
  await flush();
  expect(vi.mocked(payRenewal).mock.calls[0][2]).toMatchObject({
    due_on: '2026-11-20',
    occurred_on: '2026-11-20',
  });
  expect(container.textContent).toContain('Registraste el cobro del 20 nov 2026 de Streaming.');
});

test('a subscription in dollars can be paid with a dollar credit card', async () => {
  vi.mocked(listSubscriptions).mockResolvedValue({
    items: [
      {
        ...subscription,
        name: 'Claude',
        amount: '20',
        currency: 'USD',
        account_id: null,
        card_id: 7,
      },
    ],
    next_cursor: null,
    has_more: false,
  });
  const card = { id: 7, alias: 'Visa', type: 'credit', last_four: '1234', archived_at: null };
  vi.mocked(listAllCards).mockResolvedValue([card as FinancialCard]);
  vi.mocked(listCurrencyBooks).mockResolvedValue({
    items: [
      {
        id: 3,
        card_id: 7,
        currency: 'USD',
        book_type: 'credit',
        credit_limit: '1000',
        closing_day: 25,
        due_day: 10,
        archived_at: null,
      } as CardCurrencyBook,
    ],
  });
  vi.mocked(listAllBillingCycles).mockResolvedValue([
    {
      id: 11,
      status: 'open',
      period_start: '2026-12-26',
      closing_on: '2099-01-25',
      due_on: '2099-02-10',
    } as CardBillingCycle,
  ]);
  vi.mocked(createCardPurchase).mockResolvedValue({ id: 55 } as FinancialEvent);
  vi.mocked(payRenewal).mockResolvedValueOnce({ subscription } as RenewalActionResponse);
  const { container } = await render(
    <MemoryRouter>
      <SuscripcionesPage />
    </MemoryRouter>,
  );
  await flush();
  await click(button(container, /Claude/));
  await flush();
  await click(button(container, 'Registrar pago'));
  await flush();
  expect((byLabel(container, 'Pagado con') as unknown as HTMLSelectElement).value).toBe('card:7:3');
  await click(button(container, 'Registrar pago'));
  await flush();
  expect(vi.mocked(createCardPurchase).mock.calls[0][2]).toMatchObject({
    card_currency_book_id: 3,
    billing_cycle_id: 11,
    billed_amount: '20',
    category_id: 9,
    description: 'Claude',
  });
  expect(vi.mocked(payRenewal).mock.calls[0][2]).toMatchObject({ event_id: 55 });
});
