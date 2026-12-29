import type { CurrencyCode, FinancialAccount } from '@finance-ready/shared-types';
import {
  formatShortDate,
  isPositiveAmount,
  subtractAmounts,
  sumAmounts,
} from '../cards/cardReadings';
import type { NextBill } from '../cards/CardsPanel';
import { formatMoney } from '../transactions/money';

/** `have` and `owed` are null while they load or when a balance could not be read. */
export type CurrencyTotals = {
  currency: CurrencyCode;
  have: string | null;
  owed: string | null | undefined;
};

const CURRENCIES: CurrencyCode[] = ['CLP', 'USD', 'EUR'];

export function totalsByCurrency(
  accounts: FinancialAccount[],
  positions: Record<number, string | 'error'>,
  owed: Partial<Record<CurrencyCode, string | null>>,
): CurrencyTotals[] {
  return CURRENCIES.flatMap((currency) => {
    const inCurrency = accounts.filter((account) => account.currency === currency);
    if (inCurrency.length === 0 && owed[currency] === undefined) return [];
    const values = inCurrency.map((account) => positions[account.id]);
    const complete = values.every((value) => value !== undefined && value !== 'error');
    return [{ currency, have: complete ? sumAmounts(values) : null, owed: owed[currency] }];
  });
}

/** "Tienes $ 412.300 y debes $ 186.000 en tarjetas.", one sentence per currency. */
export function totalsLine(totals: CurrencyTotals[], cardsLoading: boolean): string {
  if (cardsLoading || totals.some((item) => item.have === null || item.owed === null)) {
    return 'Lo que tienes y lo que debes, banco por banco.';
  }
  return totals
    .map(({ currency, have, owed }) => {
      const money = formatMoney(have!, currency);
      return owed && isPositiveAmount(owed)
        ? `Tienes ${money} y debes ${formatMoney(owed, currency)} en tarjetas.`
        : `Tienes ${money}.`;
    })
    .join(' ');
}

/** What the raccoon says: the next bill and whether today's money covers it. */
export function mascotLine(
  totals: CurrencyTotals[],
  bill: NextBill | null,
  today: string,
  loaded: boolean,
): string | null {
  if (!loaded) return null;
  if (!bill) {
    return totals.some((item) => item.owed === null) ? null : 'Nada por pagar por ahora.';
  }
  const when = formatShortDate(bill.dueOn);
  if (bill.dueOn < today) return `${bill.card.alias} venció el ${when}. Págala primero.`;
  const start = `${bill.card.alias} se paga el ${when}.`;
  const have = totals.find((item) => item.currency === bill.currency)?.have;
  if (have === null || have === undefined) return start;
  const missing = subtractAmounts(bill.pending, have);
  return isPositiveAmount(missing)
    ? `${start} Te faltan ${formatMoney(missing, bill.currency)}.`
    : `${start} Te alcanza.`;
}
