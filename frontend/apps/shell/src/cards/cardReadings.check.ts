import type { CardBillingCycle } from '@finance-ready/shared-types';
import {
  isPositiveAmount,
  payableCycles,
  percentOf,
  subtractAmounts,
  sumAmounts,
} from './cardReadings';
import { todayIn } from '../settings/financialToday';

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

// Explicit check for the money helpers behind "Disponible", account totals and the pay dialog.
export function checkCardReadings() {
  assert(sumAmounts(['1312400', '640000', '188100']) === '2140500', 'CLP sum');
  assert(sumAmounts(['0.1', '0.2']) === '0.3', 'decimal sum is exact');
  assert(sumAmounts([]) === '0', 'empty sum');
  assert(subtractAmounts('1500000', '486300') === '1013700', 'available credit');
  assert(subtractAmounts('1000.00', '86.40') === '913.6', 'USD available');
  assert(subtractAmounts('100', '250') === '-150', 'over limit is negative');
  assert(
    isPositiveAmount('0.0001') && !isPositiveAmount('0') && !isPositiveAmount('-5'),
    'positive',
  );
  assert(percentOf('486300', '1500000') === 32, 'bar width');
  assert(percentOf('2000', '1000') === 100 && percentOf('5', '0') === 0, 'bar is clamped');

  const cycle = (id: number, status: CardBillingCycle['status'], closing_on: string) =>
    ({ id, status, closing_on }) as CardBillingCycle;
  const order = payableCycles([
    cycle(3, 'open', '2026-12-25'),
    cycle(1, 'paid', '2026-10-25'),
    cycle(2, 'closed', '2026-11-25'),
    cycle(4, 'closed', '2026-09-25'),
  ]).map((item) => item.id);
  assert(order.join(',') === '4,2,3', 'billed oldest first, then open; paid excluded');

  // 02:30 UTC on Dec 1 is still Nov 30 in Santiago: "vencido" must follow the financial timezone.
  const instant = new Date('2026-12-01T02:30:00Z');
  assert(todayIn('America/Santiago', instant) === '2026-11-30', 'today in financial timezone');
  assert(todayIn('UTC', instant) === '2026-12-01', 'today in UTC');
}
