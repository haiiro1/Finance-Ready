import type { CardBillingCycle, CardCurrencyBook } from '@finance-ready/shared-types';
import { getCardObligation, listAllBillingCycles } from './cardsApi';

/** What a credit book row shows: total debt, cycles and the oldest billed amount still unpaid. */
export type BookReading = {
  obligation: string;
  cycles: CardBillingCycle[];
  billed: { cycle: CardBillingCycle; pending: string } | null;
};

const SCALE = 10_000n;

function toScaled(value: string): bigint {
  const negative = value.startsWith('-');
  const unsigned = negative ? value.slice(1) : value;
  const [whole, fraction = ''] = unsigned.split('.');
  const scaled = BigInt(whole || '0') * SCALE + BigInt(fraction.padEnd(4, '0').slice(0, 4));
  return negative ? -scaled : scaled;
}

function fromScaled(value: bigint): string {
  const negative = value < 0n;
  const absolute = negative ? -value : value;
  const fraction = (absolute % SCALE).toString().padStart(4, '0').replace(/0+$/, '');
  return `${negative ? '-' : ''}${absolute / SCALE}${fraction ? `.${fraction}` : ''}`;
}

/** Exact sum of decimal strings in the same currency. */
export function sumAmounts(values: string[]): string {
  return fromScaled(values.reduce((total, value) => total + toScaled(value), 0n));
}

/** Exact `left - right` for decimal strings in the same currency. */
export function subtractAmounts(left: string, right: string): string {
  return fromScaled(toScaled(left) - toScaled(right));
}

export function isPositiveAmount(value: string): boolean {
  return toScaled(value) > 0n;
}

/** Whole percentage (0–100) of `part` over `total`, for bar widths only. */
export function percentOf(part: string, total: string): number {
  const whole = toScaled(total);
  if (whole <= 0n) return 0;
  const ratio = Number((toScaled(part) * 100n) / whole);
  return Math.max(0, Math.min(100, ratio));
}

/** Billed-but-unpaid cycles (oldest first), then the open one: the cycles a payment can target. */
export function payableCycles(cycles: CardBillingCycle[]): CardBillingCycle[] {
  const byClosing = [...cycles].sort((left, right) => left.closing_on.localeCompare(right.closing_on));
  return [
    ...byClosing.filter((cycle) => cycle.status === 'closed'),
    ...byClosing.filter((cycle) => cycle.status === 'open'),
  ];
}

export async function loadBookReading(
  token: string,
  cardId: number,
  book: CardCurrencyBook,
): Promise<BookReading> {
  const [total, cycles] = await Promise.all([
    getCardObligation(token, cardId, book.id),
    listAllBillingCycles(token, cardId, book.id),
  ]);
  let billed: BookReading['billed'] = null;
  for (const cycle of payableCycles(cycles).filter((item) => item.status === 'closed')) {
    const pending = (await getCardObligation(token, cardId, book.id, cycle.id)).obligation;
    if (isPositiveAmount(pending)) {
      billed = { cycle, pending };
      break;
    }
  }
  return { obligation: total.obligation, cycles, billed };
}

export function todayIso(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

export function formatShortDate(value: string): string {
  return new Intl.DateTimeFormat('es-CL', { day: 'numeric', month: 'long' }).format(new Date(`${value}T12:00:00`));
}
