// @vitest-environment jsdom
import { afterEach, expect, test, vi } from 'vitest';
import type {
  CardBillingCycle,
  CardCurrencyBook,
  FinancialCard,
  FinancialEvent,
} from '@finance-ready/shared-types';
import { button, byLabel, change, click, flush, render } from '../test/dom';
import { createCardOpeningDebt, listAllBillingCycles, updateBillingCycle } from './cardsApi';
import { OpeningDebtDialog } from './OpeningDebtDialog';

vi.mock('./cardsApi', async (original) => ({
  ...(await original<typeof import('./cardsApi')>()),
  listAllBillingCycles: vi.fn(),
  updateBillingCycle: vi.fn(),
  createCardOpeningDebt: vi.fn(),
}));

const cycle = (id: number, status: string, closing_on: string, due_on: string) =>
  ({ id, status, closing_on, due_on }) as CardBillingCycle;
const statement = cycle(1, 'closed', '2026-12-25', '2027-01-05');
const current = cycle(2, 'open', '2027-01-25', '2027-02-05');
const onSaved = vi.fn();
const onUnauthorized = vi.fn();

afterEach(() => {
  vi.clearAllMocks();
  document.body.innerHTML = '';
});

async function open(cycles: CardBillingCycle[], today = '2027-01-03') {
  vi.mocked(listAllBillingCycles).mockResolvedValue(cycles);
  vi.mocked(createCardOpeningDebt).mockResolvedValue({ id: 9 } as FinancialEvent);
  await render(
    <OpeningDebtDialog
      token="token"
      card={{ id: 3, alias: 'Visa' } as FinancialCard}
      book={{ id: 7, currency: 'CLP' } as CardCurrencyBook}
      today={today}
      onClose={vi.fn()}
      onSaved={onSaved}
      onUnauthorized={onUnauthorized}
    />,
  );
  await flush();
  await change(byLabel(document.body, '¿Cuánto debías?'), '80000');
}

test('a closed statement still unpaid is where the debt goes, with the due date of the bank', async () => {
  vi.mocked(updateBillingCycle).mockResolvedValue({ ...statement, due_on: '2027-01-07' });
  await open([current, statement]);
  await change(byLabel(document.body, '¿Hasta cuándo puedes pagarlo?'), '2027-01-07');
  await click(button(document.body, 'Guardar deuda'));
  await flush();
  expect(updateBillingCycle).toHaveBeenCalledWith('token', 3, 7, 1, { due_on: '2027-01-07' });
  expect(createCardOpeningDebt).toHaveBeenCalledWith(
    'token',
    3,
    expect.objectContaining({ billing_cycle_id: 1, amount: '80000' }),
  );
  expect(onSaved).toHaveBeenCalledTimes(1);
});

test('what is not billed yet goes to the current period', async () => {
  await open([current, statement]);
  await click(button(document.body, 'Todavía no'));
  await click(button(document.body, 'Guardar deuda'));
  await flush();
  expect(updateBillingCycle).not.toHaveBeenCalled();
  expect(vi.mocked(createCardOpeningDebt).mock.calls[0][2]).not.toHaveProperty('billing_cycle_id');
});

test('a paid statement is not offered', async () => {
  await open([current, { ...statement, status: 'paid' }]);
  expect(document.body.textContent).not.toContain('¿Ya te lo facturaron?');
});
