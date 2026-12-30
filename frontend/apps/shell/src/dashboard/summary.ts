import type {
  CurrencyCode,
  FinancialDashboard,
  ProjectedCommitment,
  ProjectionReport,
} from '@finance-ready/shared-types';
import {
  formatShortDate,
  isPositiveAmount,
  subtractAmounts,
  sumAmounts,
} from '../cards/cardReadings';
import { formatMoney } from '../transactions/money';

export type UpcomingRow = {
  key: string;
  title: string;
  detail: string;
  dueOn: string;
  amount: string;
  currency: CurrencyCode;
  receivable: boolean;
  /** `late` was due and is unpaid; `unrecorded` is a subscription charge the user has not noted. */
  state: 'ok' | 'late' | 'unrecorded';
  to: string;
};

const isZero = (amount: string) => !/[1-9]/.test(amount);
const nameOf = (item: ProjectedCommitment) => item.name ?? item.label;

/** Account balances, the default currency first. */
export function balances(data: FinancialDashboard) {
  return [...(data.accounts ?? [])].sort(
    (a, b) =>
      Number(b.currency === data.default_currency) - Number(a.currency === data.default_currency),
  );
}

/** "Debes $ 186.000 en la tarjeta. Vence el 10 de enero.", currency by currency. */
export function debtLine(data: FinancialDashboard): string {
  if (!data.cards && !data.loans) return '';
  const currencies = [
    ...new Set([
      data.default_currency,
      ...(data.cards ?? []).map((row) => row.currency),
      ...(data.loans ?? []).map((row) => row.currency),
      ...(data.shared ?? []).map((row) => row.currency),
    ]),
  ];
  const sentences = currencies.flatMap((currency) => {
    const money = (amount: string) => formatMoney(amount, currency, data.locale);
    const card = data.cards?.find((row) => row.currency === currency);
    const loan = data.loans?.find((row) => row.currency === currency);
    const owesCard = card && isPositiveAmount(card.obligation);
    const owesLoan = loan && isPositiveAmount(loan.payable_principal);
    const result: string[] = [];
    if (owesCard) {
      const where = card.book_count > 1 ? 'en tus tarjetas' : 'en la tarjeta';
      result.push(
        owesLoan
          ? `Debes ${money(card.obligation)} ${where} y ${money(loan.payable_principal)} en otras deudas.`
          : `Debes ${money(card.obligation)} ${where}.`,
      );
      if (!owesLoan && card.next_due_on && card.next_due_obligation) {
        const due = formatShortDate(card.next_due_on);
        const late = card.next_due_on < data.cutoff_on;
        const whole = isZero(subtractAmounts(card.obligation, card.next_due_obligation));
        result.push(
          whole
            ? `${late ? 'Venció' : 'Vence'} el ${due}.`
            : `${money(card.next_due_obligation)} ${late ? 'vencieron' : 'vencen'} el ${due}.`,
        );
      }
    } else if (owesLoan) {
      result.push(`Debes ${money(loan.payable_principal)}.`);
    }
    const lent = sumAmounts([
      loan?.receivable_principal ?? '0',
      data.shared?.find((row) => row.currency === currency)?.amount ?? '0',
    ]);
    if (isPositiveAmount(lent)) result.push(`Te deben ${money(lent)}.`);
    return result;
  });
  // An active loan whose money was never recorded has installments but no principal owed yet.
  const none = data.cards && data.loans?.every((row) => row.loan_count === 0);
  if (sentences.length === 0 && none) return 'No tienes deudas anotadas.';
  return sentences.join(' ');
}

function installmentText(item: ProjectedCommitment): string {
  const { installment_number: number, installment_count: count } = item;
  if (!number || !count || count === 1) return '';
  return `${number} de ${count}`;
}

function detailOf(item: ProjectedCommitment): string {
  if (item.source === 'card_cycle') return nameOf(item);
  if (item.source === 'loan_installment') {
    const installment = installmentText(item);
    if (item.direction === 'receivable') {
      return installment ? `Te pagan la cuota ${installment}` : 'Te lo pagan a ti';
    }
    return installment ? `Cuota ${installment}` : 'Deuda';
  }
  const parts: string[] = [];
  if (item.charged_to) {
    parts.push(
      `${item.charged_to_kind === 'card' ? 'Se carga a tu' : 'Sale de tu'} ${item.charged_to}`,
    );
  }
  const people = item.shared_with ?? [];
  if (people.length > 0) {
    const names = new Intl.ListFormat('es').format(people);
    parts.push(parts.length ? `lo compartes con ${names}` : `Lo compartes con ${names}`);
  }
  return parts.join(', ') || 'Suscripción';
}

const PATHS: Record<ProjectedCommitment['source'], (item: ProjectedCommitment) => string> = {
  card_cycle: (item) => `/bancos-tarjetas?pagar=${item.currency}`,
  loan_installment: () => '/prestamos-deudas',
  subscription_renewal: () => '/suscripciones',
};

/**
 * What is due, oldest first. Everything overdue from one loan, card or subscription becomes a
 * single row with the sum, and a subscription shows only its next charge.
 */
export function upcomingRows(report: ProjectionReport): UpcomingRow[] {
  const groups = new Map<string, ProjectedCommitment[]>();
  for (const item of [...report.items].sort((a, b) => a.due_on.localeCompare(b.due_on))) {
    const parent = `${item.source}-${item.parent_id}-${item.currency}`;
    if (item.overdue) {
      const key = `${parent}-late`;
      groups.set(key, [...(groups.get(key) ?? []), item]);
    } else if (item.source === 'subscription_renewal') {
      if (!groups.has(parent)) groups.set(parent, [item]);
    } else {
      groups.set(`${parent}-${item.source_id}`, [item]);
    }
  }
  return [...groups].map(([key, items]) => {
    const [first] = items;
    const since = formatShortDate(first.due_on);
    const several = items.length > 1;
    let detail = detailOf(first);
    let state: UpcomingRow['state'] = 'ok';
    if (first.overdue && first.source === 'subscription_renewal') {
      state = 'unrecorded';
      detail = several ? `${items.length} cobros por registrar` : 'Cobro por registrar';
    } else if (first.overdue) {
      state = 'late';
      detail =
        several && first.source === 'loan_installment'
          ? `${items.length} cuotas atrasadas desde el ${since}`
          : `${detail}, venció el ${since}`;
    }
    return {
      key,
      title: first.source === 'card_cycle' ? 'Pago de la tarjeta' : nameOf(first),
      detail,
      dueOn: first.due_on,
      amount: sumAmounts(items.map((item) => item.amount)),
      currency: first.currency,
      receivable: first.direction === 'receivable',
      state,
      to: PATHS[first.source](first),
    };
  });
}

/** Nothing on record yet: the zero balance comes from the account every user starts with. */
export function isNewUser(data: FinancialDashboard, report: ProjectionReport | null): boolean {
  return (
    Object.keys(data.errors).length === 0 &&
    (data.accounts ?? []).every((row) => isZero(row.position)) &&
    (data.cards ?? []).every((row) => isZero(row.obligation)) &&
    (data.loans ?? []).every((row) => row.loan_count === 0) &&
    (data.activity?.groups ?? []).every((row) => row.event_count === 0) &&
    report !== null &&
    Object.keys(report.errors).length === 0 &&
    report.items.length === 0
  );
}

/** What the raccoon says: whether today's money covers what is due within the month. */
export function mascotLine(
  data: FinancialDashboard,
  report: ProjectionReport | null,
): string | null {
  // With a source missing any conclusion could be wrong.
  if (!report || Object.keys(report.errors).length > 0) return null;
  const payable = report.items.filter((item) => item.direction === 'payable');
  if (payable.length === 0)
    return `Nada por pagar hasta el ${formatShortDate(report.horizon_end)}.`;

  const late = payable.find((item) => item.overdue && item.source !== 'subscription_renewal');
  if (late) {
    const day = formatShortDate(late.due_on);
    return late.source === 'card_cycle'
      ? `${nameOf(late)} venció el ${day}. Págala primero.`
      : `${nameOf(late)} venció el ${day}. Parte por ahí.`;
  }

  const have = data.accounts?.find((row) => row.currency === data.default_currency)?.position;
  // A subscription charged to a card is paid with the card, not with today's money.
  const fromAccounts = payable.filter(
    (item) => item.currency === data.default_currency && item.charged_to_kind !== 'card',
  );
  if (have === undefined || fromAccounts.length === 0) {
    const [next] = [...payable].sort((a, b) => a.due_on.localeCompare(b.due_on));
    return `Lo próximo es ${nameOf(next)}, el ${formatShortDate(next.due_on)}.`;
  }
  const money = (amount: string) => formatMoney(amount, data.default_currency, data.locale);
  const cards = fromAccounts.filter((item) => item.source === 'card_cycle');
  const total = sumAmounts(fromAccounts.map((item) => item.amount));
  const missing = subtractAmounts(total, have);
  if (cards.length === 0) {
    return isPositiveAmount(missing)
      ? `Te faltan ${money(missing)} para lo que viene.`
      : `Te alcanza para lo que viene y te quedan ${money(subtractAmounts(have, total))}.`;
  }
  const cardTotal = sumAmounts(cards.map((item) => item.amount));
  const which =
    new Set(cards.map((item) => item.parent_id)).size > 1 ? 'tus tarjetas' : 'la tarjeta';
  const missingForCards = subtractAmounts(cardTotal, have);
  if (isPositiveAmount(missingForCards))
    return `Te faltan ${money(missingForCards)} para ${which}.`;
  if (isPositiveAmount(missing)) {
    return `Te alcanza para ${which}, pero te faltan ${money(missing)} para lo demás.`;
  }
  return `Te alcanza para ${which} y te quedan ${money(subtractAmounts(have, cardTotal))}.`;
}

/** "Hoy", "Mañana" or "3 ene". */
export function dayLabel(dueOn: string, today: string): string {
  const days = Math.round(
    (Date.parse(`${dueOn}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000,
  );
  if (days === 0) return 'Hoy';
  if (days === 1) return 'Mañana';
  return new Intl.DateTimeFormat('es-CL', { day: 'numeric', month: 'short', timeZone: 'UTC' })
    .format(new Date(`${dueOn}T00:00:00Z`))
    .replace('-', ' ')
    .replace('.', '');
}
