import type { CurrencyCode, LoanObligation } from '@finance-ready/shared-types';
import { formatShortDate, isPositiveAmount, sumAmounts } from '../cards/cardReadings';
import { formatMoney } from '../transactions/money';

export type Money = { amount: string; currency: CurrencyCode };

const CURRENCIES: CurrencyCode[] = ['CLP', 'USD', 'EUR'];

/** "$ 560.400 y US$ 20", one total per currency; empty when there is nothing. */
export function moneyTotal(items: Money[]): string {
  return CURRENCIES.flatMap((currency) => {
    const total = sumAmounts(
      items.filter((item) => item.currency === currency).map((item) => item.amount),
    );
    return isPositiveAmount(total) ? [formatMoney(total, currency)] : [];
  }).join(' y ');
}

/** Same person however it was typed, like the backend compares names. */
export function personKey(name: string): string {
  return name.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();
}

/** "enero", or "noviembre de 2026" when it is not this year. */
export function monthName(value: string, today: string): string {
  return new Intl.DateTimeFormat('es-CL', {
    month: 'long',
    ...(value.slice(0, 4) === today.slice(0, 4) ? {} : { year: 'numeric' }),
  }).format(new Date(`${value}T12:00:00`));
}

export type PersonDue = {
  currency: CurrencyCode;
  /** To pay by the end of this month, the overdue part included. */
  thisMonth: string;
  overdue: string;
  payBy: string | null;
};

/** Last day of the month of an ISO date. */
export function monthEnd(value: string): string {
  const [year, month] = value.split('-').map(Number);
  return new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
}

/** "Debe $ 2.200 atrasados desde el 31 de enero", or until when they can pay. */
export function personStatus(dues: PersonDue[], today: string): { late: boolean; text: string } {
  const payBy = dues
    .flatMap((due) => due.payBy ?? [])
    .sort((left, right) => left.localeCompare(right))[0];
  if (!payBy) return { late: false, text: 'Sin fecha de pago' };
  const year = payBy.slice(0, 4);
  const day = `${formatShortDate(payBy)}${year === today.slice(0, 4) ? '' : ` de ${year}`}`;
  const overdue = moneyTotal(dues.map((due) => ({ amount: due.overdue, currency: due.currency })));
  return overdue
    ? { late: true, text: `Debe ${overdue} atrasados desde el ${day}` }
    : { late: false, text: `Al día, tiene plazo hasta el ${day}` };
}

/** "Debes $ 560.400 y te deben $ 45.000." */
export function totalsLine(owed: string, lent: string): string {
  if (owed && lent) return `Debes ${owed} y te deben ${lent}.`;
  if (owed) return `Debes ${owed}.`;
  if (lent) return `No debes nada y te deben ${lent}.`;
  return 'No debes nada y nadie te debe.';
}

/** "Pagaste 3 de 12 cuotas de $ 41.600"; null when it is paid at once or has no dates. */
export function installmentLine(loan: LoanObligation): string | null {
  if (loan.status !== 'active' || loan.first_due_on === null || loan.installment_count < 2) {
    return null;
  }
  const next = loan.next_installment;
  // A partly paid installment only knows what is left of it, not its full amount.
  const each =
    next && next.status !== 'partially_paid'
      ? ` de ${formatMoney(next.remaining_amount, loan.currency)}`
      : '';
  return `${loan.direction === 'borrowed' ? 'Pagaste' : 'Te pagó'} ${loan.paid_installment_count} de ${loan.installment_count} cuotas${each}`;
}

/** What the raccoon says: something overdue, what is due within a week, or who owes you. */
export function debtMascotLine(
  owed: { name: string; dueOn: string | null }[],
  lent: { person: string; money: Money }[],
  today: string,
): string | null {
  const next = owed
    .filter((item) => item.dueOn !== null)
    .sort((left, right) => left.dueOn!.localeCompare(right.dueOn!))[0];
  if (next && next.dueOn! < today) {
    return `${next.name} venció el ${formatShortDate(next.dueOn!)}.`;
  }
  const inAWeek = new Date(`${today}T12:00:00Z`);
  inAWeek.setUTCDate(inAWeek.getUTCDate() + 7);
  if (next && next.dueOn! <= inAWeek.toISOString().slice(0, 10)) {
    return next.dueOn === today
      ? `Hoy toca pagar ${next.name}.`
      : `El ${formatShortDate(next.dueOn!)} toca pagar ${next.name}.`;
  }
  if (lent[0]) {
    const { person } = lent[0];
    const theirs = lent.filter((item) => personKey(item.person) === personKey(person));
    return `${person} todavía te debe ${moneyTotal(theirs.map((item) => item.money))}.`;
  }
  return owed.length ? null : 'Qué rico no deberle a nadie.';
}
