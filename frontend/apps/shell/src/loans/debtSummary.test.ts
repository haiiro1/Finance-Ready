import { expect, test } from 'vitest';
import type { LoanObligation } from '@finance-ready/shared-types';
import {
  debtMascotLine,
  installmentLine,
  monthEnd,
  moneyTotal,
  personStatus,
  totalsLine,
} from './debtSummary';

const plain = (value: string | null) => value?.replace(/\s/g, ' ');

test('totals add up by currency and read as one sentence', () => {
  const total = moneyTotal([
    { amount: '20.50', currency: 'USD' },
    { amount: '374400', currency: 'CLP' },
    { amount: '186000', currency: 'CLP' },
    { amount: '0', currency: 'EUR' },
  ]);
  expect(plain(total)).toBe('$ 560.400 y US$ 20,50');
  expect(totalsLine('$ 1', '$ 2')).toBe('Debes $ 1 y te deben $ 2.');
  expect(totalsLine('', '')).toBe('No debes nada y nadie te debe.');
});

test('the installment line only names an amount it knows in full', () => {
  const loan = {
    status: 'active',
    direction: 'borrowed',
    currency: 'CLP',
    first_due_on: '2026-10-15',
    installment_count: 12,
    paid_installment_count: 3,
    next_installment: { remaining_amount: '41600', status: 'scheduled' },
  } as LoanObligation;
  expect(plain(installmentLine(loan))).toBe('Pagaste 3 de 12 cuotas de $ 41.600');
  expect(
    installmentLine({
      ...loan,
      next_installment: { ...loan.next_installment!, status: 'partially_paid' },
    }),
  ).toBe('Pagaste 3 de 12 cuotas');
  expect(installmentLine({ ...loan, installment_count: 1 })).toBeNull();
});

test('the raccoon mentions what is most urgent', () => {
  const lent = [{ person: 'Cami', money: { amount: '45000', currency: 'CLP' as const } }];
  const say = (dueOn: string | null) =>
    plain(debtMascotLine([{ name: 'Notebook', dueOn }], lent, '2026-12-28'));
  expect(say('2026-12-27')).toBe('Notebook venció el 27 de diciembre.');
  expect(say('2026-12-28')).toBe('Hoy toca pagar Notebook.');
  expect(say('2027-01-04')).toBe('El 4 de enero toca pagar Notebook.');
  expect(say('2027-01-05')).toBe('Cami todavía te debe $ 45.000.');
  expect(plain(debtMascotLine([], [...lent, { ...lent[0], person: 'cami' }], '2026-12-28'))).toBe(
    'Cami todavía te debe $ 90.000.',
  );
  expect(debtMascotLine([], [], '2026-12-28')).toBe('Qué rico no deberle a nadie.');
});

test('someone is late only for what is past its deadline', () => {
  const due = (payBy: string | null, overdue = '0') => ({
    currency: 'CLP' as const,
    thisMonth: '2200',
    overdue,
    payBy,
  });
  const say = (...dues: ReturnType<typeof due>[]) => {
    const { late, text } = personStatus(dues, '2027-01-10');
    return [late, plain(text)];
  };
  expect(say(due('2027-01-31'), due('2026-12-31', '2200'), due('2027-01-05', '1000'))).toEqual([
    true,
    'Debe $ 3.200 atrasados desde el 31 de diciembre de 2026',
  ]);
  expect(say(due(null), due('2027-01-31'))).toEqual([
    false,
    'Al día, tiene plazo hasta el 31 de enero',
  ]);
  expect(say(due(null))).toEqual([false, 'Sin fecha de pago']);
  expect(monthEnd('2028-02-03')).toBe('2028-02-29');
  expect(monthEnd('2027-12-31')).toBe('2027-12-31');
});
