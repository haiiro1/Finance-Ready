import { useEffect, useState } from 'react';
import type { CardBillingCycle } from '@finance-ready/shared-types';
import {
  isPositiveAmount,
  loadBookReading,
  payableCycles,
  subtractAmounts,
  sumAmounts,
  type BookReading,
} from '../cards/cardReadings';
import { currentOpenCycle, type CreditBookOption } from '../cards/creditBooks';
import { getCardObligation, type CardsApiError } from '../cards/cardsApi';
import { monthEnd } from './debtSummary';

export type CardDebt = {
  option: CreditBookOption;
  obligation: string;
  /** What is already billed or falls due before the month ends. */
  thisMonth: string;
  cycles: CardBillingCycle[];
  /** When the oldest bill still unpaid is due, or the current cycle if nothing is billed. */
  dueOn: string | null;
};

/**
 * The billed amounts still unpaid plus the open cycles due by the end of this month. Closed cycles
 * before the oldest unpaid one are already settled, so they are not asked for again.
 */
async function dueThisMonth(
  token: string,
  { card, book }: CreditBookOption,
  { billed, cycles, obligation }: BookReading,
  today: string,
): Promise<string> {
  if (!isPositiveAmount(obligation)) return '0';
  const end = monthEnd(today);
  const payable = payableCycles(cycles);
  const closed = payable.filter((cycle) => cycle.status === 'closed');
  const rest = [
    ...(billed ? closed.slice(closed.findIndex((cycle) => cycle.id === billed.cycle.id) + 1) : []),
    ...payable.filter((cycle) => cycle.status === 'open' && cycle.due_on <= end),
  ];
  const amounts = await Promise.all(
    rest.map(
      async (cycle) => (await getCardObligation(token, card.id, book.id, cycle.id)).obligation,
    ),
  );
  const due = sumAmounts([billed?.pending ?? '0', ...amounts.filter(isPositiveAmount)]);
  // A payment not tied to a cycle lowers the debt but not the cycle, so never ask for more.
  return isPositiveAmount(subtractAmounts(due, obligation)) ? obligation : due;
}

/** Credit cards with something to pay. `debts` is null while loading or after an error. */
export function useCardDebts(
  token: string | null,
  books: CreditBookOption[],
  reloadKey: number,
  today: string,
) {
  const [result, setResult] = useState<{
    books: CreditBookOption[];
    debts: CardDebt[] | null;
    error: string | null;
  } | null>(null);
  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    Promise.all(
      books.map(async (option) => {
        const reading = await loadBookReading(token, option.card.id, option.book);
        const cycle = reading.billed?.cycle ?? currentOpenCycle(reading.cycles);
        return {
          option,
          obligation: reading.obligation,
          thisMonth: await dueThisMonth(token, option, reading, today),
          cycles: reading.cycles,
          dueOn: cycle?.due_on ?? null,
        };
      }),
    )
      .then((debts) => {
        if (cancelled) return;
        setResult({
          books,
          debts: debts.filter((item) => isPositiveAmount(item.obligation)),
          error: null,
        });
      })
      .catch((caught: CardsApiError) => {
        if (cancelled) return;
        setResult({ books, debts: null, error: caught.message ?? 'Revisa tu conexión.' });
      });
    return () => {
      cancelled = true;
    };
  }, [token, books, reloadKey, today]);
  // Debts read for another list of cards do not count; a reload keeps showing the last ones.
  const current = result?.books === books ? result : null;
  return { debts: current?.debts ?? null, error: current?.error ?? null };
}
