import { useEffect, useState } from 'react';
import type {
  CardBillingCycle,
  CardCurrencyBook,
  CurrencyCode,
  FinancialCard,
} from '@finance-ready/shared-types';
import {
  getCardObligation,
  listAllBillingCycles,
  listAllCards,
  listCurrencyBooks,
  type CardsApiError,
} from './cardsApi';

export type CreditBookOption = {
  key: string;
  card: FinancialCard;
  book: CardCurrencyBook;
  label: string;
};

const CURRENCY_SCOPE: Record<CurrencyCode, string> = {
  CLP: 'Nacional',
  USD: 'Internacional',
  EUR: 'Internacional',
};

export function creditBookLabel(card: FinancialCard, book: CardCurrencyBook): string {
  return `${card.alias} · ${CURRENCY_SCOPE[book.currency]} (${book.currency})`;
}

export async function loadCreditBooks(token: string): Promise<CreditBookOption[]> {
  const cards = (await listAllCards(token)).filter(
    (card) => card.type === 'credit' && card.archived_at === null,
  );
  const pages = await Promise.all(cards.map((card) => listCurrencyBooks(token, card.id, false)));
  return cards.flatMap((card, index) =>
    (pages[index]?.items ?? [])
      .filter((book) => book.book_type === 'credit' && book.archived_at === null)
      .map((book) => ({
        key: `${card.id}:${book.id}`,
        card,
        book,
        label: creditBookLabel(card, book),
      })),
  );
}

const NO_BOOKS: CreditBookOption[] = [];

export function useCreditBooks(token: string | null, attempt = 0) {
  // Keyed by token: loading is derived instead of reset inside the effect.
  const [result, setResult] = useState<{
    token: string;
    books: CreditBookOption[];
    error: string | null;
  } | null>(null);
  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    loadCreditBooks(token)
      .then((items) => {
        if (!cancelled) setResult({ token, books: items, error: null });
      })
      .catch((caught: CardsApiError) => {
        if (!cancelled)
          setResult({
            token,
            books: [],
            error: caught.message ?? 'No se pudieron cargar las tarjetas.',
          });
      });
    return () => {
      cancelled = true;
    };
  }, [token, attempt]);
  const current = result?.token === token ? result : null;
  return {
    books: current?.books ?? NO_BOOKS,
    loading: Boolean(token) && !current,
    error: current?.error ?? null,
  };
}

/** First open cycle by closing date: the backend only accepts the current open cycle. */
export function currentOpenCycle(cycles: CardBillingCycle[]): CardBillingCycle | null {
  return (
    [...cycles]
      .filter((cycle) => cycle.status === 'open')
      .sort((left, right) => left.closing_on.localeCompare(right.closing_on))[0] ?? null
  );
}

/** Installments billed before `cycle` for a purchase: one per closing since the purchase date. */
export function installmentsBefore(
  cycle: CardBillingCycle,
  occurredOn: string,
  closingDay: number | null,
): number {
  if (!occurredOn) return 0;
  const [year, month, day] = occurredOn.split('-').map(Number);
  const [closingYear, closingMonth, cycleDay] = cycle.closing_on.split('-').map(Number);
  // A purchase after the closing day is billed the next month.
  const firstClosing = year * 12 + month + (day > (closingDay ?? cycleDay) ? 1 : 0);
  return Math.max(0, closingYear * 12 + closingMonth - firstClosing);
}

/** The last statement the bank closed, unless it is already paid. */
export function unpaidStatement(cycles: CardBillingCycle[]): CardBillingCycle | null {
  const last = cycles
    .filter((cycle) => cycle.status !== 'open')
    .sort((left, right) => right.closing_on.localeCompare(left.closing_on))[0];
  return last?.status === 'closed' ? last : null;
}

export type CardSnapshot = { obligation: string; cycle: CardBillingCycle | null };

/** Registered debt and current open cycle per credit book, for choosing a card. */
export function useCardSnapshots(token: string | null, books: CreditBookOption[]) {
  const [snapshots, setSnapshots] = useState<Record<string, CardSnapshot>>({});
  useEffect(() => {
    if (!token || books.length === 0) return;
    let cancelled = false;
    Promise.all(
      books.map(async ({ key, card, book }) => {
        const [total, cycles] = await Promise.all([
          getCardObligation(token, card.id, book.id),
          listAllBillingCycles(token, card.id, book.id),
        ]);
        return [key, { obligation: total.obligation, cycle: currentOpenCycle(cycles) }] as const;
      }),
    )
      .then((entries) => {
        if (!cancelled) setSnapshots(Object.fromEntries(entries));
      })
      .catch(() => {
        if (!cancelled) setSnapshots({});
      });
    return () => {
      cancelled = true;
    };
  }, [token, books]);
  return snapshots;
}
