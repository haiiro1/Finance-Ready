// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, test, vi } from 'vitest';
import { flush } from '../test/dom';
import { CardsPanel } from './CardsPanel';
import {
  getCardObligation,
  listAllBillingCycles,
  listAllCards,
  listCurrencyBooks,
} from './cardsApi';

vi.mock('./cardsApi', async (original) => ({
  ...(await original<typeof import('./cardsApi')>()),
  getCardObligation: vi.fn(),
  listAllBillingCycles: vi.fn(),
  listAllCards: vi.fn(),
  listCurrencyBooks: vi.fn(),
}));
vi.mock('../settings/financialToday', () => ({ useFinancialToday: () => '2026-12-29' }));

const noop = () => undefined;

afterEach(() => {
  document.body.innerHTML = '';
});

test('with installments ahead, the card shows the next closing date and not the last one', async () => {
  vi.mocked(listAllCards).mockResolvedValue([
    { id: 1, alias: 'Visa', type: 'credit', archived_at: null },
  ] as never);
  vi.mocked(listCurrencyBooks).mockResolvedValue({
    items: [
      { id: 7, currency: 'CLP', book_type: 'credit', credit_limit: '1000', archived_at: null },
    ],
  } as never);
  // The API lists cycles from the last closing date to the first.
  vi.mocked(listAllBillingCycles).mockResolvedValue([
    { id: 3, status: 'open', closing_on: '2027-03-21', due_on: '2027-04-05' },
    { id: 2, status: 'open', closing_on: '2027-02-21', due_on: '2027-03-05' },
    { id: 1, status: 'open', closing_on: '2027-01-21', due_on: '2027-02-05' },
  ] as never);
  vi.mocked(getCardObligation).mockResolvedValue({ obligation: '300' } as never);

  const container = document.body.appendChild(document.createElement('div'));
  await act(async () =>
    createRoot(container).render(
      <CardsPanel token="a" logout={noop} institutions={[]} accounts={[]} onNotice={noop}>
        {(view) => view.cards.map((card) => <div key={card.id}>{view.renderCard(card)}</div>)}
      </CardsPanel>,
    ),
  );
  await flush();
  expect(container.textContent).toContain('Cierra el 21 de enero');
});
