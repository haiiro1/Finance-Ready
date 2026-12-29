import { useEffect, useState } from 'react';
import type { CardBillingCycle } from '@finance-ready/shared-types';
import { isPositiveAmount, loadBookReading } from '../cards/cardReadings';
import { currentOpenCycle, type CreditBookOption } from '../cards/creditBooks';
import type { CardsApiError } from '../cards/cardsApi';

export type CardDebt = {
  option: CreditBookOption;
  obligation: string;
  cycles: CardBillingCycle[];
  /** When the oldest bill still unpaid is due, or the current cycle if nothing is billed. */
  dueOn: string | null;
};

/** Credit cards with something to pay. `debts` is null while loading or after an error. */
export function useCardDebts(token: string | null, books: CreditBookOption[], reloadKey: number) {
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
  }, [token, books, reloadKey]);
  // Debts read for another list of cards do not count; a reload keeps showing the last ones.
  const current = result?.books === books ? result : null;
  return { debts: current?.debts ?? null, error: current?.error ?? null };
}
