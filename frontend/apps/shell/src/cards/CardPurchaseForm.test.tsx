// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type {
  CardBillingCycle,
  CardCurrencyBook,
  FinancialCard,
  FinancialCategory,
  FinancialEvent,
} from '@finance-ready/shared-types';
import { button, byLabel, change, click, deferred, flush, render } from '../test/dom';
import { CardPurchaseForm } from './CardPurchaseForm';
import type { CreditBookOption } from './creditBooks';
import { createCardPurchase, listAllBillingCycles } from './cardsApi';

// Stable like the real AuthProvider: a new logout per render would re-run the load effects forever.
const auth = vi.hoisted(() => ({ token: 'token', logout: () => undefined }));
vi.mock('../auth/useAuth', () => ({ useAuth: () => auth }));
vi.mock('../loans/loansApi', () => ({ listAllCounterparties: vi.fn(async () => []) }));
vi.mock('./cardsApi', async (original) => ({
  ...(await original<typeof import('./cardsApi')>()),
  listAllBillingCycles: vi.fn(),
  createCardPurchase: vi.fn(),
}));

const stamp = '2026-12-01T00:00:00Z';
const card = { id: 3, alias: 'Visa', type: 'credit', archived_at: null } as FinancialCard;
const book = {
  id: 7,
  card_id: 3,
  currency: 'USD',
  book_type: 'credit',
  archived_at: null,
} as CardCurrencyBook;
const books: CreditBookOption[] = [{ key: '3:7', card, book, label: 'Visa · Internacional (USD)' }];
const category = { id: 5, name: 'Comida', type: 'expense', deleted_at: null } as FinancialCategory;
const cycle = {
  id: 11,
  card_currency_book_id: 7,
  period_start: '2026-12-01',
  period_end: '2026-12-31',
  closing_on: '2099-12-31',
  due_on: '2100-01-10',
  status: 'open',
  closed_at: null,
  paid_at: null,
  created_at: stamp,
  updated_at: stamp,
} as CardBillingCycle;

beforeEach(() => vi.mocked(listAllBillingCycles).mockResolvedValue([cycle]));
afterEach(() => {
  vi.clearAllMocks();
  document.body.innerHTML = '';
});

test('card purchase from Finanzas: locks while sending, keeps the key on retry, succeeds only after the response', async () => {
  const onSaved = vi.fn();
  const { container } = await render(
    <CardPurchaseForm
      books={books}
      selectedKey="3:7"
      categories={[category]}
      onSaved={onSaved}
      onCancel={vi.fn()}
    />,
  );
  await flush();
  await change(byLabel(container, 'Monto'), '1.250,50');
  await change(byLabel(container, 'Descripción'), 'Teléfono');

  const first = deferred<FinancialEvent>();
  vi.mocked(createCardPurchase).mockReturnValueOnce(first.promise);
  await click(button(container, 'Registrar compra'));

  // In flight: button locked, nothing reported as saved yet.
  expect(button(container, 'Registrando…').disabled).toBe(true);
  expect(onSaved).not.toHaveBeenCalled();
  const sent = vi.mocked(createCardPurchase).mock.calls[0][2];
  expect(sent.billed_amount).toBe('1250.5');

  first.reject({ status: null, code: 'network_error', message: 'Sin conexión.', field: null });
  await flush();
  expect(container.querySelector('[role=alert]')?.textContent).toBe('Sin conexión.');
  expect(onSaved).not.toHaveBeenCalled();

  const saved = { id: 99 } as FinancialEvent;
  vi.mocked(createCardPurchase).mockResolvedValueOnce(saved);
  await click(button(container, 'Registrar compra'));
  await flush();

  const retry = vi.mocked(createCardPurchase).mock.calls[1][2];
  expect(retry.idempotency_key).toBe(sent.idempotency_key);
  expect(onSaved).toHaveBeenCalledExactlyOnceWith(saved);
});

test('editing the purchase after a failure sends it as a new operation', async () => {
  const { container } = await render(
    <CardPurchaseForm
      books={books}
      selectedKey="3:7"
      categories={[category]}
      onSaved={vi.fn()}
      onCancel={vi.fn()}
    />,
  );
  await flush();
  await change(byLabel(container, 'Monto'), '10');
  await change(byLabel(container, 'Descripción'), 'Café');
  vi.mocked(createCardPurchase).mockRejectedValueOnce({
    status: 500,
    code: 'unexpected_error',
    message: 'Falló',
    field: null,
  });
  await click(button(container, 'Registrar compra'));
  await flush();

  await change(byLabel(container, 'Monto'), '12');
  vi.mocked(createCardPurchase).mockResolvedValueOnce({ id: 1 } as FinancialEvent);
  await click(button(container, 'Registrar compra'));
  await flush();

  const [first, second] = vi.mocked(createCardPurchase).mock.calls.map((call) => call[2]);
  expect(second.billed_amount).toBe('12');
  expect(second.idempotency_key).not.toBe(first.idempotency_key);
});

test('a purchase for someone else sends what they owe, up to the whole amount', async () => {
  vi.mocked(createCardPurchase).mockResolvedValue({ id: 1 } as FinancialEvent);
  const { container } = await render(
    <CardPurchaseForm
      books={books}
      selectedKey="3:7"
      categories={[category]}
      onSaved={vi.fn()}
      onCancel={vi.fn()}
    />,
  );
  await flush();
  await change(byLabel(container, 'Monto'), '60');
  await change(byLabel(container, 'Descripción'), 'Zapatillas');
  await click(container.querySelector('input[type=checkbox]')!);
  await click(button(container, 'Registrar compra'));
  expect(container.querySelector('[role=alert]')?.textContent).toBe(
    'Escribe de quién es la otra parte.',
  );
  await change(byLabel(container, '¿De quién?'), 'Cami');
  await change(byLabel(container, '¿Cuánto te debe?'), '60,01');
  await click(button(container, 'Registrar compra'));
  expect(container.querySelector('[role=alert]')?.textContent).toContain('no puede ser más');
  await click(button(container, 'Todo'));
  await click(button(container, 'Registrar compra'));
  await flush();
  expect(createCardPurchase).toHaveBeenCalledTimes(1);
  expect(vi.mocked(createCardPurchase).mock.calls[0][2].shared).toEqual({
    person: 'Cami',
    amount: '60',
  });
});

test('a purchase dated in a closed statement still to be paid goes there, unless the person moves it', async () => {
  const statement = {
    ...cycle,
    id: 10,
    status: 'closed',
    period_start: '2099-10-26',
    closing_on: '2099-11-25',
    due_on: '2099-12-05',
  } as CardBillingCycle;
  vi.mocked(listAllBillingCycles).mockResolvedValue([cycle, statement]);
  vi.mocked(createCardPurchase).mockResolvedValue({ id: 1 } as FinancialEvent);
  const { container } = await render(
    <CardPurchaseForm
      books={books}
      selectedKey="3:7"
      categories={[category]}
      onSaved={vi.fn()}
      onCancel={vi.fn()}
    />,
  );
  await flush();
  await change(byLabel(container, 'Monto'), '60');
  await change(byLabel(container, 'Descripción'), 'Zapatillas');
  const send = async (date: string) => {
    await change(byLabel(container, 'Fecha de compra'), date);
    await click(button(container, 'Registrar compra'));
    await flush();
    return vi.mocked(createCardPurchase).mock.lastCall![2].billing_cycle_id;
  };
  expect(await send('2099-11-10')).toBe(10);
  expect(await send('2099-11-26')).toBe(11);
  expect(container.textContent).not.toContain('¿Cuándo pagas esta compra?');
  await change(byLabel(container, 'Fecha de compra'), '2099-11-25');
  await click(button(container, 'El 10 de enero'));
  await click(button(container, 'Registrar compra'));
  await flush();
  expect(vi.mocked(createCardPurchase).mock.lastCall![2].billing_cycle_id).toBe(11);
});

test('an old purchase works out the installments already paid, and they can be corrected', async () => {
  const statement = {
    ...cycle,
    id: 10,
    status: 'closed',
    period_start: '2099-11-20',
    closing_on: '2099-12-19',
    due_on: '2100-01-05',
  } as CardBillingCycle;
  const current = { ...cycle, closing_on: '2100-01-19', due_on: '2100-02-05' } as CardBillingCycle;
  vi.mocked(listAllBillingCycles).mockResolvedValue([current, statement]);
  vi.mocked(createCardPurchase).mockResolvedValue({ id: 1 } as FinancialEvent);
  const { container } = await render(
    <CardPurchaseForm
      books={[{ ...books[0], book: { ...book, closing_day: 19 } }]}
      selectedKey="3:7"
      categories={[category]}
      onSaved={vi.fn()}
      onCancel={vi.fn()}
    />,
  );
  await flush();
  await change(byLabel(container, 'Monto'), '60');
  await change(byLabel(container, 'Descripción'), 'Zapatillas');
  expect(container.textContent).not.toContain('¿Cuántas ya pagaste?');
  await change(byLabel(container, 'Número de cuotas'), '6');
  const paid = () => byLabel(container, '¿Cuántas ya pagaste?') as HTMLInputElement;

  // Bought on the closing day: billed in September. A day later it is billed in October.
  await change(byLabel(container, 'Fecha de compra'), '2099-09-19');
  expect(paid().value).toBe('3');
  expect(container.textContent).toContain('Empezaste a pagarla el 5 oct 2099. Quedan 3 cuotas');
  await change(byLabel(container, 'Fecha de compra'), '2099-09-20');
  expect(paid().value).toBe('2');
  await click(button(container, 'El 5 de febrero'));
  expect(paid().value).toBe('3');
  await change(byLabel(container, 'Fecha de compra'), '2099-01-10');
  await click(button(container, 'Registrar compra'));
  expect(container.querySelector('[role=alert]')?.textContent).toContain('entre 0 y 5');

  await change(paid(), '4');
  await click(button(container, 'Registrar compra'));
  await flush();
  expect(createCardPurchase).toHaveBeenCalledTimes(1);
  expect(vi.mocked(createCardPurchase).mock.lastCall![2]).toMatchObject({
    billing_cycle_id: 11,
    installments: 6,
    paid_installments: 4,
  });

  // Someone else's part: what they already paid back is asked, never assumed.
  await click(container.querySelector('input[type=checkbox]')!);
  await change(byLabel(container, '¿De quién?'), 'Cami');
  await change(byLabel(container, '¿Cuánto te debe?'), '60');
  await click(button(container, 'Registrar compra'));
  expect(container.querySelector('[role=alert]')?.textContent).toContain('ya te pagó Cami');
  await change(byLabel(container, '¿Cuántas ya te pagó Cami?'), '1');
  await click(button(container, 'Registrar compra'));
  await flush();
  expect(vi.mocked(createCardPurchase).mock.lastCall![2].shared).toEqual({
    person: 'Cami',
    amount: '60',
    paid_installments: 1,
  });
});
