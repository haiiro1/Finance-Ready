// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type {
  CardBillingCycle,
  CardCurrencyBook,
  FinancialAccount,
  FinancialCard,
  FinancialEvent,
  FinancialInstitution,
} from '@finance-ready/shared-types';
import {
  createAccount,
  createInstitution,
  restoreInstitution,
  updateAccount,
} from '../banks/banksApi';
import {
  createCard,
  createCardOpeningDebt,
  createCurrencyBook,
  listAllBillingCycles,
} from '../cards/cardsApi';
import { button, byLabel, change, click, flush, render } from '../test/dom';
import { AddProductDialog } from './AddProductDialog';
import type { AddStep } from './ProductChoices';

vi.mock('../banks/banksApi', () => ({
  createAccount: vi.fn(),
  createInstitution: vi.fn(),
  listAllInstitutions: vi.fn(),
  restoreInstitution: vi.fn(),
  updateAccount: vi.fn(),
}));
vi.mock('../cards/cardsApi', () => ({
  createCard: vi.fn(),
  createCardOpeningDebt: vi.fn(),
  createCurrencyBook: vi.fn(),
  listAllBillingCycles: vi.fn(),
}));

const stamps = { created_at: '', updated_at: '' };
const bank = (id: number, name: string, archived = false): FinancialInstitution => ({
  ...stamps,
  id,
  name,
  alias: null,
  archived_at: archived ? '2026-01-01' : null,
});
const account = (
  id: number,
  name: string,
  institutionId: number | null,
  more: Partial<FinancialAccount> = {},
): FinancialAccount => ({
  ...stamps,
  id,
  name,
  institution_id: institutionId,
  kind: institutionId === null ? 'cash' : 'checking',
  currency: 'CLP',
  opening_amount: '0',
  overdraft_limit: '0',
  opening_on: '2026-01-01',
  archived_at: null,
  ...more,
});

const onSaved = vi.fn();
const onClose = vi.fn();
let unmount: (() => void) | null = null;

async function open(
  step: AddStep,
  data: {
    institutions?: FinancialInstitution[];
    accounts?: FinancialAccount[];
    emptyCashAccount?: FinancialAccount;
  } = {},
) {
  const rendered = await render(
    <AddProductDialog
      token="token"
      initialStep={step}
      institutions={data.institutions ?? []}
      accounts={data.accounts ?? []}
      cards={[]}
      emptyCashAccount={data.emptyCashAccount}
      onUnauthorized={vi.fn()}
      onClose={onClose}
      onSaved={onSaved}
    />,
  );
  unmount = rendered.unmount;
  return rendered.container;
}

const save = async (container: Element, text: string) => {
  await click(button(container, text));
  await flush();
};
const alert = (container: Element) => container.querySelector('[role="alert"]')?.textContent;

beforeEach(() => {
  vi.mocked(createInstitution).mockImplementation(async (_token, data) => bank(50, data.name));
  vi.mocked(createAccount).mockResolvedValue(account(1, 'x', 50));
  vi.mocked(createCard).mockResolvedValue({ id: 9 } as FinancialCard);
  vi.mocked(createCurrencyBook).mockResolvedValue({ id: 30 } as CardCurrencyBook);
});

afterEach(() => {
  unmount?.();
  unmount = null;
  document.body.innerHTML = '';
  vi.resetAllMocks();
});

test('creates the bank and the account from one form', async () => {
  const container = await open('choose');
  await click(button(container, /Una cuenta o tarjeta/));
  await save(container, 'Guardar cuenta');
  expect(alert(container)).toBe('Elige tu banco.');
  await click(button(container, 'BancoEstado'));
  await change(byLabel(container, '¿Cuánto tiene hoy?'), '312300');
  await save(container, 'Guardar cuenta');
  expect(createInstitution).toHaveBeenCalledWith('token', { name: 'BancoEstado' });
  expect(createAccount).toHaveBeenCalledWith(
    'token',
    expect.objectContaining({
      name: 'CuentaRUT',
      kind: 'checking',
      institution_id: 50,
      opening_amount: '312300',
    }),
  );
  expect(onSaved).toHaveBeenCalledWith({ kind: 'account', institutionId: 50 });
});

test('a bank the user already has is reused, even typed another way', async () => {
  const container = await open('account', {
    institutions: [bank(7, 'Banco Estado')],
    accounts: [account(1, 'Cuenta de ahorro', 3)],
  });
  await click(button(container, 'Otro banco'));
  await change(byLabel(container, '¿Cuál?'), 'bancoestado');
  await click(button(container, 'Ahorro'));
  await change(byLabel(container, '¿Cuánto tiene hoy?'), '0');
  await save(container, 'Guardar cuenta');
  expect(createInstitution).not.toHaveBeenCalled();
  expect(createAccount).toHaveBeenCalledWith(
    'token',
    expect.objectContaining({ institution_id: 7, name: 'Cuenta de ahorro bancoestado' }),
  );
});

test('an archived bank comes back instead of failing with a repeated name', async () => {
  vi.mocked(restoreInstitution).mockResolvedValue(bank(8, 'Santander'));
  const container = await open('account', { institutions: [bank(8, 'Santander', true)] });
  await click(button(container, 'Santander'));
  await change(byLabel(container, '¿Cuánto tiene hoy?'), '1000');
  await save(container, 'Guardar cuenta');
  expect(restoreInstitution).toHaveBeenCalledWith('token', 8);
  expect(createInstitution).not.toHaveBeenCalled();
});

test('retrying after a failed account does not create the bank twice', async () => {
  vi.mocked(createAccount).mockRejectedValueOnce({ status: 500, code: 'x', message: 'Falló.' });
  const container = await open('account');
  await click(button(container, 'BCI'));
  await change(byLabel(container, '¿Cuánto tiene hoy?'), '1000');
  await save(container, 'Guardar cuenta');
  expect(alert(container)).toBe('Falló.');
  await save(container, 'Guardar cuenta');
  expect(createInstitution).toHaveBeenCalledTimes(1);
  expect(createAccount).toHaveBeenCalledTimes(2);
  expect(onSaved).toHaveBeenCalledTimes(1);
});

test('retrying after a failed limit does not create the card twice', async () => {
  vi.mocked(createCurrencyBook).mockRejectedValueOnce({
    status: 500,
    code: 'x',
    message: 'Falló.',
  });
  const container = await open('card', { institutions: [bank(7, 'Banco de Chile')] });
  await click(button(container, 'Banco de Chile'));
  await change(byLabel(container, '¿Cuánto cupo tiene?'), '800000');
  await change(byLabel(container, '¿Qué día cierra?'), '40');
  await change(byLabel(container, '¿Qué día se paga?'), '10');
  await save(container, 'Guardar tarjeta');
  expect(createCard).not.toHaveBeenCalled();
  await change(byLabel(container, '¿Qué día cierra?'), '28');
  await save(container, 'Guardar tarjeta');
  expect(alert(container)).toContain('La tarjeta quedó guardada, pero falta su cupo.');
  await save(container, 'Guardar tarjeta');
  expect(createCard).toHaveBeenCalledTimes(1);
  expect(createCurrencyBook).toHaveBeenLastCalledWith('token', 9, {
    currency: 'CLP',
    credit_limit: '800000',
    closing_day: 28,
    due_day: 10,
  });
  expect(onSaved).toHaveBeenCalledWith({ kind: 'card', institutionId: 7 });
});

test('what the card already owes is saved once, after its limit', async () => {
  vi.mocked(createCardOpeningDebt).mockRejectedValueOnce({
    status: null,
    code: 'network_error',
    message: 'Sin conexión.',
  });
  const container = await open('card', { institutions: [bank(7, 'Banco de Chile')] });
  await click(button(container, 'Banco de Chile'));
  await change(byLabel(container, '¿Cuánto cupo tiene?'), '800000');
  await change(byLabel(container, '¿Cuánto debes hoy?'), '240000');
  await change(byLabel(container, '¿Qué día cierra?'), '28');
  await change(byLabel(container, '¿Qué día se paga?'), '10');
  await save(container, 'Guardar tarjeta');
  expect(alert(container)).toBe(
    'La tarjeta quedó guardada, pero falta anotar lo que debes. Sin conexión.',
  );
  await save(container, 'Guardar tarjeta');
  expect(createCard).toHaveBeenCalledTimes(1);
  expect(createCurrencyBook).toHaveBeenCalledTimes(1);
  const [first, second] = vi.mocked(createCardOpeningDebt).mock.calls;
  expect(second).toEqual([
    'token',
    9,
    expect.objectContaining({ card_currency_book_id: 30, amount: '240000' }),
  ]);
  expect(second[2].idempotency_key).toBe(first[2].idempotency_key);
  expect(onSaved).toHaveBeenCalledTimes(1);
});

test('the part already billed goes to its statement and is not repeated on retry', async () => {
  vi.mocked(listAllBillingCycles).mockResolvedValue([
    { id: 52, status: 'open', closing_on: '2027-01-28' },
    { id: 51, status: 'closed', closing_on: '2026-12-28' },
  ] as CardBillingCycle[]);
  vi.mocked(createCardOpeningDebt)
    .mockResolvedValueOnce({} as FinancialEvent)
    .mockRejectedValueOnce({ status: null, code: 'network_error', message: 'Sin conexión.' });
  const container = await open('card', { institutions: [bank(7, 'Banco de Chile')] });
  await click(button(container, 'Banco de Chile'));
  await change(byLabel(container, '¿Cuánto cupo tiene?'), '800000');
  await change(byLabel(container, '¿Cuánto debes hoy?'), '240000');
  await change(byLabel(container, '¿Qué día cierra?'), '28');
  await change(byLabel(container, '¿Qué día se paga?'), '10');
  await change(byLabel(container, '¿Cuánto te cobra tu último'), '240001');
  await save(container, 'Guardar tarjeta');
  expect(createCard).not.toHaveBeenCalled();
  await change(byLabel(container, '¿Cuánto te cobra tu último'), '90000');
  await save(container, 'Guardar tarjeta');
  await save(container, 'Guardar tarjeta');
  const sent = vi.mocked(createCardOpeningDebt).mock.calls.map((call) => call[2]);
  expect(sent.map((item) => [item.billing_cycle_id, item.amount])).toEqual([
    [51, '90000'],
    [undefined, '150000'],
    [undefined, '150000'],
  ]);
  expect(sent[2].idempotency_key).toBe(sent[1].idempotency_key);
  expect(onSaved).toHaveBeenCalledTimes(1);
});

test('a card is always a credit card: debit and prepaid are not asked for', async () => {
  const container = await open('card', { institutions: [bank(7, 'BancoEstado')] });
  expect(container.textContent).not.toContain('Débito');
  expect(container.textContent).not.toContain('Prepago');
  expect(container.textContent).toContain('¿Cuánto cupo tiene?');
});

test('the credit card is picked beside the account types, keeping the bank', async () => {
  const container = await open('account', { institutions: [bank(7, 'BancoEstado')] });
  await click(button(container, 'BancoEstado'));
  await click(button(container, 'Tarjeta de crédito'));
  expect(container.textContent).toContain('¿Cuánto cupo tiene?');
  await click(button(container, 'Corriente'));
  expect(container.textContent).toContain('¿Cuánto tiene hoy?');
});

test('cash fills in the empty account every user starts with', async () => {
  const cash = account(2, 'Efectivo — CLP', null);
  const container = await open('cash', { accounts: [cash], emptyCashAccount: cash });
  await change(byLabel(container, '¿Cuánto tienes hoy?'), '20000');
  await save(container, 'Guardar efectivo');
  expect(updateAccount).toHaveBeenCalledWith(
    'token',
    2,
    expect.objectContaining({ name: 'Efectivo', opening_amount: '20000' }),
  );
  expect(createAccount).not.toHaveBeenCalled();
});
