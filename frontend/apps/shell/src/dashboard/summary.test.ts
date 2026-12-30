import { expect, test } from 'vitest';
import type {
  FinancialDashboard,
  ProjectedCommitment,
  ProjectionReport,
} from '@finance-ready/shared-types';
import { dayLabel, debtLine, isNewUser, mascotLine, upcomingRows } from './summary';

const plain = (text: string | null) => text?.replace(/\u00a0/g, ' ');

function dashboard(changes: Partial<FinancialDashboard> = {}): FinancialDashboard {
  return {
    generated_at: '2026-12-29T12:00:00Z',
    cutoff_on: '2026-12-29',
    from_date: '2026-12-01',
    to_date: '2026-12-29',
    timezone: 'America/Santiago',
    locale: 'es-CL',
    default_currency: 'CLP',
    accounts: [{ currency: 'CLP', position: '412300', account_count: 2 }],
    cards: [],
    loans: [],
    activity: null,
    errors: {},
    schedule_basis: 'current_persisted_schedules',
    ...changes,
  };
}

const card = (changes = {}) => ({
  currency: 'CLP' as const,
  obligation: '186000',
  credit_balance: '0',
  book_count: 1,
  next_due_on: '2027-01-10',
  next_due_obligation: '186000',
  ...changes,
});

const loan = (changes = {}) => ({
  currency: 'CLP' as const,
  payable_principal: '0',
  receivable_principal: '0',
  loan_count: 1,
  next_payable: null,
  next_receivable: null,
  ...changes,
});

let nextId = 1;
function item(changes: Partial<ProjectedCommitment> = {}): ProjectedCommitment {
  const id = nextId++;
  return {
    source: 'card_cycle',
    source_id: id,
    parent_id: id,
    label: 'Visa, estado de cuenta',
    name: 'Visa',
    due_on: '2027-01-10',
    amount: '186000',
    currency: 'CLP',
    direction: 'payable',
    overdue: false,
    ...changes,
  };
}

function report(
  items: ProjectedCommitment[],
  errors: ProjectionReport['errors'] = {},
): ProjectionReport {
  return {
    generated_at: '2026-12-29T12:00:00Z',
    timezone: 'America/Santiago',
    cutoff_on: '2026-12-29',
    horizon_months: 1,
    horizon_end: '2027-01-29',
    sources: ['loans', 'cards', 'subscriptions'],
    errors,
    items,
    overdue: [],
    months: [],
    limitations: [],
  };
}

const installment = (changes: Partial<ProjectedCommitment> = {}) =>
  item({
    source: 'loan_installment',
    label: 'Computador, cuota 4',
    name: 'Computador',
    installment_number: 4,
    installment_count: 12,
    due_on: '2027-01-15',
    amount: '41600',
    ...changes,
  });

const charge = (changes: Partial<ProjectedCommitment> = {}) =>
  item({
    source: 'subscription_renewal',
    label: 'Netflix',
    name: 'Netflix',
    due_on: '2027-01-03',
    amount: '9990',
    ...changes,
  });

test('says what is owed, where and when', () => {
  const line = (cards: unknown[], loans: unknown[] = []) =>
    plain(debtLine(dashboard({ cards, loans } as Partial<FinancialDashboard>)));
  expect(line([card()])).toBe('Debes $ 186.000 en la tarjeta. Vence el 10 de enero.');
  expect(line([card({ next_due_on: '2026-12-10' })])).toContain('Venció el 10 de diciembre.');
  expect(line([card({ next_due_obligation: '50000', book_count: 2 })])).toBe(
    'Debes $ 186.000 en tus tarjetas. $ 50.000 vencen el 10 de enero.',
  );
  expect(line([card()], [loan({ payable_principal: '499200' })])).toBe(
    'Debes $ 186.000 en la tarjeta y $ 499.200 en otras deudas.',
  );
  expect(line([], [loan({ receivable_principal: '80000' })])).toBe('Te deben $ 80.000.');
  expect(line([card(), card({ currency: 'USD', obligation: '20.5', next_due_on: null })])).toBe(
    'Debes $ 186.000 en la tarjeta. Vence el 10 de enero. Debes US$ 20,50 en la tarjeta.',
  );
  expect(
    plain(
      debtLine(
        dashboard({
          loans: [loan({ receivable_principal: '4400' })],
          shared: [{ currency: 'CLP', amount: '2200' }],
        }),
      ),
    ),
  ).toBe('Te deben $ 6.600.');
  expect(line([])).toBe('No tienes deudas anotadas.');
  expect(line([], [loan()])).toBe('');
});

test('does not claim there are no debts when a block failed', () => {
  expect(debtLine(dashboard({ cards: null, errors: { cards: 'x' } }))).toBe('');
});

test('the raccoon compares today’s money with what is due', () => {
  const line = (position: string, items: ProjectedCommitment[]) =>
    plain(
      mascotLine(
        dashboard({ accounts: [{ currency: 'CLP', position, account_count: 1 }] }),
        report(items),
      ),
    );
  expect(line('412300', [item()])).toBe('Te alcanza para la tarjeta y te quedan $ 226.300.');
  expect(line('100000', [item()])).toBe('Te faltan $ 86.000 para la tarjeta.');
  expect(line('200000', [item(), installment()])).toBe(
    'Te alcanza para la tarjeta, pero te faltan $ 27.600 para lo demás.',
  );
  expect(line('50000', [installment()])).toBe('Te alcanza para lo que viene y te quedan $ 8.400.');
  expect(line('0', [])).toBe('Nada por pagar hasta el 29 de enero.');
  expect(line('412300', [installment({ direction: 'receivable' })])).toBe(
    'Nada por pagar hasta el 29 de enero.',
  );
  expect(line('412300', [item(), installment({ overdue: true, due_on: '2026-12-05' })])).toBe(
    'Computador venció el 5 de diciembre. Parte por ahí.',
  );
});

test('a subscription charged to a card does not take today’s money', () => {
  const onCard = charge({ charged_to: 'Visa', charged_to_kind: 'card', amount: '500000' });
  expect(plain(mascotLine(dashboard(), report([onCard, item()])))).toBe(
    'Te alcanza para la tarjeta y te quedan $ 226.300.',
  );
  expect(mascotLine(dashboard(), report([onCard]))).toBe('Lo próximo es Netflix, el 3 de enero.');
});

test('the raccoon stays quiet without all the data', () => {
  expect(mascotLine(dashboard(), null)).toBeNull();
  expect(mascotLine(dashboard(), report([item()], { loans: 'x' }))).toBeNull();
});

test('lists what is due in order with where it is charged', () => {
  const rows = upcomingRows(
    report([
      installment(),
      item(),
      charge({ charged_to: 'Visa', charged_to_kind: 'card', shared_with: ['Cami'] }),
      charge({ name: 'Gimnasio', charged_to: 'CuentaRUT', charged_to_kind: 'account' }),
      installment({ name: 'Ana', direction: 'receivable', installment_count: 1 }),
    ]),
  );
  expect(rows.map((row) => [row.title, row.detail, row.receivable])).toEqual([
    ['Netflix', 'Se carga a tu Visa, lo compartes con Cami', false],
    ['Gimnasio', 'Sale de tu CuentaRUT', false],
    ['Pago de la tarjeta', 'Visa', false],
    ['Computador', 'Cuota 4 de 12', false],
    ['Ana', 'Te lo pagan a ti', true],
  ]);
});

test('joins overdue items of one debt and repeats no subscription', () => {
  const late = { parent_id: 7, overdue: true };
  const rows = upcomingRows(
    report([
      installment({ ...late, due_on: '2026-11-05' }),
      installment({ ...late, due_on: '2026-12-05' }),
      installment({ parent_id: 7 }),
      charge({ parent_id: 9, due_on: '2026-12-20', overdue: true }),
      charge({ parent_id: 9, due_on: '2027-01-03' }),
      charge({ parent_id: 9, due_on: '2027-01-10' }),
    ]),
  );
  expect(rows.map((row) => [row.detail, row.amount, row.state])).toEqual([
    ['2 cuotas atrasadas desde el 5 de noviembre', '83200', 'late'],
    ['Cobro por registrar', '9990', 'unrecorded'],
    ['Suscripción', '9990', 'ok'],
    ['Cuota 4 de 12', '41600', 'ok'],
  ]);
});

test('uses the label while the API does not send the name', () => {
  const [row] = upcomingRows(report([installment({ name: undefined, installment_count: null })]));
  expect([row.title, row.detail]).toEqual(['Computador, cuota 4', 'Deuda']);
});

test('recognizes a user with nothing on record', () => {
  const empty = dashboard({ accounts: [{ currency: 'CLP', position: '0', account_count: 1 }] });
  expect(isNewUser(empty, report([]))).toBe(true);
  expect(isNewUser(empty, null)).toBe(false);
  expect(isNewUser(empty, report([charge()]))).toBe(false);
  expect(isNewUser(dashboard(), report([]))).toBe(false);
});

test('names the days that are close', () => {
  expect(dayLabel('2026-12-29', '2026-12-29')).toBe('Hoy');
  expect(dayLabel('2026-12-30', '2026-12-29')).toBe('Mañana');
  expect(dayLabel('2027-01-03', '2026-12-29')).toBe('3 ene');
});
