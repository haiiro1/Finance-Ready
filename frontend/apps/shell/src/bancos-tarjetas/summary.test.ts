import { expect, test } from 'vitest';
import type { FinancialAccount, FinancialCard } from '@finance-ready/shared-types';
import { mascotLine, totalsByCurrency, totalsLine } from './summary';

const account = (id: number, currency = 'CLP') => ({ id, currency }) as FinancialAccount;
const plain = (text: string | null) => text?.replace(/\u00a0/g, ' ');
const bill = {
  card: { alias: 'Visa' } as FinancialCard,
  currency: 'CLP' as const,
  dueOn: '2027-01-10',
  pending: '186000',
};

test('adds up each currency on its own', () => {
  const totals = totalsByCurrency(
    [account(1), account(2), account(3, 'USD')],
    { 1: '80000', 2: '332300', 3: '20.5' },
    { CLP: '186000' },
  );
  expect(plain(totalsLine(totals, false))).toBe(
    'Tienes $ 412.300 y debes $ 186.000 en tarjetas. Tienes US$ 20,50.',
  );
});

test('gives no total while a balance is missing or failed', () => {
  const incomplete: Record<number, string | 'error'>[] = [
    { 1: '80000' },
    { 1: '80000', 2: 'error' },
  ];
  for (const positions of incomplete) {
    const totals = totalsByCurrency([account(1), account(2)], positions, {});
    expect(totalsLine(totals, false)).not.toMatch(/\d/);
  }
});

test('the raccoon says whether the money covers the next bill', () => {
  const line = (have: string | null, today = '2026-12-28') =>
    plain(mascotLine([{ currency: 'CLP', have, owed: '186000' }], bill, today, true));
  expect(line('412300')).toBe('Visa se paga el 10 de enero. Te alcanza.');
  expect(line('100000')).toBe('Visa se paga el 10 de enero. Te faltan $ 86.000.');
  expect(line(null)).toBe('Visa se paga el 10 de enero.');
  expect(line('412300', '2027-01-11')).toBe('Visa venció el 10 de enero. Págala primero.');
  expect(mascotLine([], null, '2026-12-28', false)).toBeNull();
});
