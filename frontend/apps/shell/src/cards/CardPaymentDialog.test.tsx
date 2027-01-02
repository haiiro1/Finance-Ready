// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, test, vi } from 'vitest';
import type {
  CardBillingCycle,
  CardCurrencyBook,
  FinancialAccount,
  FinancialCard,
} from '@finance-ready/shared-types';
import { button, byLabel, change, click, flush } from '../test/dom';
import { CardPaymentDialog } from './CardPaymentDialog';
import { getCardObligation, payBillingCycle } from './cardsApi';

vi.mock('./cardsApi', async (original) => ({
  ...(await original<typeof import('./cardsApi')>()),
  getCardObligation: vi.fn(),
  payBillingCycle: vi.fn(),
}));

afterEach(() => {
  document.body.innerHTML = '';
});

test('a session refresh (new token) keeps the amount being typed', async () => {
  vi.mocked(getCardObligation).mockResolvedValue({ obligation: '1000' } as never);
  const cycles = [{ id: 1, status: 'closed', closing_on: '2026-12-01', due_on: '2026-12-10' }];
  const noop = () => undefined;
  const dialog = (token: string) => (
    <CardPaymentDialog
      token={token}
      card={{ id: 3, alias: 'Visa' } as FinancialCard}
      book={{ id: 7, currency: 'CLP' } as CardCurrencyBook}
      cycles={cycles as CardBillingCycle[]}
      accounts={[{ id: 2, currency: 'CLP', archived_at: null } as FinancialAccount]}
      today="2026-12-28"
      onClose={noop}
      onPaid={noop}
      onUnauthorized={noop}
    />
  );
  const container = document.body.appendChild(document.createElement('div'));
  const root = createRoot(container);
  await act(async () => root.render(dialog('a')));
  await flush();
  const amount = container.querySelector<HTMLInputElement>('input[inputmode="decimal"]')!;
  await change(amount, '250');

  await act(async () => root.render(dialog('b')));
  await flush();
  expect(amount.value).toBe('250');
});

test('the oldest billed period is recommended over the open one', async () => {
  vi.mocked(getCardObligation).mockResolvedValue({ obligation: '1000' } as never);
  const cycles = [
    { id: 2, status: 'open', closing_on: '2027-01-01', due_on: '2027-01-10' },
    { id: 1, status: 'closed', closing_on: '2026-12-01', due_on: '2026-12-10' },
  ];
  const noop = () => undefined;
  const container = document.body.appendChild(document.createElement('div'));
  await act(async () =>
    createRoot(container).render(
      <CardPaymentDialog
        token="a"
        card={{ id: 3, alias: 'Visa' } as FinancialCard}
        book={{ id: 7, currency: 'CLP' } as CardCurrencyBook}
        cycles={cycles as CardBillingCycle[]}
        accounts={[{ id: 2, currency: 'CLP', archived_at: null } as FinancialAccount]}
        today="2026-12-28"
        onClose={noop}
        onPaid={noop}
        onUnauthorized={noop}
      />,
    ),
  );
  await flush();
  const [first, second] = container.querySelectorAll('button[aria-pressed]');
  expect(first.getAttribute('aria-pressed')).toBe('true');
  expect(first.textContent).toContain('Te toca pagar');
  expect(first.textContent).toContain('venció');
  expect(second.textContent).toContain('Adelantar');
});

test('a USD card is paid from a CLP account with what the bank charged', async () => {
  vi.mocked(getCardObligation).mockResolvedValue({ obligation: '20.50' } as never);
  vi.mocked(payBillingCycle).mockResolvedValue({} as never);
  const cycles = [{ id: 1, status: 'closed', closing_on: '2026-12-01', due_on: '2026-12-10' }];
  const noop = () => undefined;
  const container = document.body.appendChild(document.createElement('div'));
  await act(async () =>
    createRoot(container).render(
      <CardPaymentDialog
        token="a"
        card={{ id: 3, alias: 'Visa' } as FinancialCard}
        book={{ id: 7, currency: 'USD' } as CardCurrencyBook}
        cycles={cycles as CardBillingCycle[]}
        accounts={[
          { id: 2, name: 'Corriente', currency: 'CLP', archived_at: null } as FinancialAccount,
        ]}
        today="2026-12-28"
        onClose={noop}
        onPaid={noop}
        onUnauthorized={noop}
      />,
    ),
  );
  await flush();
  await click(button(container, 'Registrar pago'));
  expect(container.textContent).toContain('Escribe cuánto se descontó de tu cuenta.');
  expect(payBillingCycle).not.toHaveBeenCalled();

  await change(byLabel(container, 'Se descontó en CLP'), '20500');
  expect(container.textContent).toMatch(/Tipo de cambio: \$\s1\.000 por USD/);
  await click(button(container, 'Registrar pago'));
  await flush();
  expect(payBillingCycle).toHaveBeenCalledWith(
    'a',
    3,
    1,
    expect.objectContaining({ account_id: 2, amount: '20.5', account_amount: '20500' }),
  );
});
