import type {
  FinancialCounterparty,
  FinancialInstitution,
  LoanObligation,
  SubscriptionResponsibility,
} from '@finance-ready/shared-types';
import { formatShortDate, isPositiveAmount, subtractAmounts } from '../cards/cardReadings';
import { BUTTON_ROW, BUTTON_TEXT } from '../shell/classes';
import { ItemRow, ProgressBar, RowList, SectionCard } from '../shell/SectionCard';
import { formatMoney } from '../transactions/money';
import type { CardDebt } from './cardDebts';
import {
  installmentLine,
  moneyTotal,
  monthEnd,
  monthName,
  personKey,
  personStatus,
  type Money,
  type PersonDue,
} from './debtSummary';

type Names = {
  institutionById: Map<number, FinancialInstitution>;
  counterpartyById: Map<number, FinancialCounterparty>;
};

type RowData = {
  key: string;
  title: string;
  detail: string;
  late: boolean;
  dueOn: string | null;
  money: Money;
  /** The whole debt, when part of it is already paid. */
  whole?: string;
  progress?: { line: string; paid: number; total: number };
  action: { label: string; onClick: () => void };
  onOpen?: () => void;
  /** Who owes it; their rows go together under their name. */
  person?: string;
  /** What they have to pay this month, for the summary under their name. */
  due?: PersonDue;
  /** Drafts and undelivered loans are listed but add nothing to the totals. */
  counts: boolean;
};

/** Active debts and drafts, soonest to pay first; the ones without a date go last. */
export function DebtsOverview({
  loans,
  cards,
  cardsError,
  shared,
  sharedError,
  today,
  institutionById,
  counterpartyById,
  onRetryCards,
  onRetryShared,
  onReimburse,
  onOpen,
  onPay,
  onContinueDraft,
  onPayCard,
}: Names & {
  loans: LoanObligation[];
  cards: CardDebt[] | null;
  cardsError: string | null;
  /** Pending parts of shared subscriptions, one per person and charge; null while loading. */
  shared: SubscriptionResponsibility[] | null;
  sharedError: string | null;
  today: string;
  onRetryCards: () => void;
  onRetryShared: () => void;
  onReimburse: (item: SubscriptionResponsibility) => void;
  onOpen: (loan: LoanObligation) => void;
  onPay: (loan: LoanObligation) => void;
  onContinueDraft: (loan: LoanObligation) => void;
  onPayCard: (debt: CardDebt) => void;
}) {
  const loanRow = (loan: LoanObligation): RowData => {
    const borrowed = loan.direction === 'borrowed';
    const party = loanParty(loan, { institutionById, counterpartyById });
    const next = loan.next_installment;
    const dueOn = loan.status === 'active' ? (next?.due_on ?? null) : null;
    const draft = loan.status === 'draft';
    const undelivered = loan.status === 'active' && !isPositiveAmount(loan.outstanding_principal);
    const line = installmentLine(loan);
    const when = draft
      ? 'borrador, todavía no cuenta'
      : undelivered
        ? 'falta anotar la entrega del dinero'
        : dueOn
          ? `${line ? 'próxima cuota' : 'se paga'} el ${formatShortDate(dueOn)}`
          : 'sin fecha de pago';
    const late = loan.is_overdue && dueOn !== null;
    const status = late ? `venció el ${formatShortDate(dueOn)}` : when;
    const sentence = status.charAt(0).toUpperCase() + status.slice(1);
    return {
      key: `loan-${loan.id}`,
      title: loan.name,
      detail: borrowed && party ? `${party}, ${status}` : sentence,
      person: borrowed ? undefined : (party ?? undefined),
      due: {
        currency: loan.currency,
        // The web can be published minutes before the API that sends these two.
        thisMonth: loan.due_this_month ?? '0',
        overdue: loan.overdue_amount ?? '0',
        payBy: dueOn,
      },
      counts: !draft && !undelivered,
      late,
      dueOn,
      money: {
        amount: draft || undelivered ? loan.principal : loan.outstanding_principal,
        currency: loan.currency,
      },
      whole:
        !draft &&
        !undelivered &&
        isPositiveAmount(subtractAmounts(loan.principal, loan.outstanding_principal))
          ? loan.principal
          : undefined,
      progress: line
        ? { line, paid: loan.paid_installment_count, total: loan.installment_count }
        : undefined,
      action: draft
        ? { label: 'Continuar', onClick: () => onContinueDraft(loan) }
        : undelivered
          ? { label: 'Completar', onClick: () => onOpen(loan) }
          : {
              label: borrowed ? (line ? 'Pagar cuota' : 'Pagar') : 'Ya me pagó',
              onClick: () => onPay(loan),
            },
      onOpen: () => onOpen(loan),
    };
  };
  const cardRow = (debt: CardDebt): RowData => {
    const { card, book, key } = debt.option;
    const bank = institutionById.get(card.institution_id)?.name;
    const late = debt.dueOn !== null && debt.dueOn < today;
    const when = debt.dueOn
      ? `${late ? 'venció' : 'se paga'} el ${formatShortDate(debt.dueOn)}`
      : 'sin período abierto';
    return {
      key: `card-${key}`,
      title: card.alias,
      detail: bank ? `${bank}, ${when}` : when.charAt(0).toUpperCase() + when.slice(1),
      counts: true,
      due: {
        currency: book.currency,
        thisMonth: debt.thisMonth,
        overdue: late ? debt.thisMonth : '0',
        payBy: debt.dueOn,
      },
      late,
      dueOn: debt.dueOn,
      money: { amount: debt.obligation, currency: book.currency },
      action: { label: 'Pagar', onClick: () => onPayCard(debt) },
    };
  };
  const sharedRow = (item: SubscriptionResponsibility): RowData => {
    const sameYear = item.due_on.slice(0, 4) === today.slice(0, 4);
    // The charge is owed during its month and becomes overdue when the month ends.
    const payBy = monthEnd(item.due_on);
    const late = payBy < today;
    const day = `${formatShortDate(item.due_on)}${sameYear ? '' : ` de ${item.due_on.slice(0, 4)}`}`;
    return {
      key: `shared-${item.id}`,
      title: `${item.subscription_name}, ${monthName(item.due_on, today)}`,
      detail: `Cobro del ${day}${late ? ', atrasado' : ''}`,
      person: item.participant_alias,
      due: {
        currency: item.currency,
        thisMonth: payBy <= monthEnd(today) ? item.pending_amount : '0',
        overdue: late ? item.pending_amount : '0',
        payBy,
      },
      counts: true,
      late,
      dueOn: item.due_on,
      money: { amount: item.pending_amount, currency: item.currency },
      whole: isPositiveAmount(item.reimbursed_amount) ? item.amount : undefined,
      action: { label: 'Ya me pagó', onClick: () => onReimburse(item) },
    };
  };
  const active = (direction: LoanObligation['direction']) =>
    loans.filter((loan) => loan.direction === direction && loan.status === 'active');
  const rows = (direction: LoanObligation['direction'], extra: RowData[]) =>
    [
      ...extra,
      ...loans
        .filter(
          (loan) =>
            loan.direction === direction && (loan.status === 'active' || loan.status === 'draft'),
        )
        .map(loanRow),
    ].sort((left, right) => (left.dueOn ?? '9999').localeCompare(right.dueOn ?? '9999'));

  const owedRows = rows('borrowed', (cards ?? []).map(cardRow));
  const lentRows = rows('lent', (shared ?? []).map(sharedRow));
  const owedTotal = moneyTotal([
    ...active('borrowed').map(loanMoney),
    ...(cards ?? []).map(cardMoney),
  ]);

  return (
    <>
      <SectionCard title="Lo que debes">
        {owedTotal && (
          <Figures
            thisMonth={moneyTotal(
              owedRows.flatMap((row) =>
                row.counts && row.due
                  ? [{ amount: row.due.thisMonth, currency: row.due.currency }]
                  : [],
              ),
            )}
            total={owedTotal}
            className="border-t py-3"
          />
        )}
        {cardsError ? (
          <p role="alert" className="border-t py-3">
            No pudimos cargar tus tarjetas, así que no están en este total.{' '}
            <button type="button" onClick={onRetryCards} className={BUTTON_TEXT}>
              Reintentar
            </button>
          </p>
        ) : cards ? null : (
          <p role="status" className="border-t py-4 text-muted-foreground">
            Cargando tus tarjetas…
          </p>
        )}
        <DebtRows
          rows={owedRows}
          today={today}
          empty={cards ? 'No tienes deudas anotadas.' : null}
        />
      </SectionCard>
      <SectionCard
        title="Lo que te deben"
        value={
          moneyTotal([...active('lent').map(loanMoney), ...(shared ?? []).map(sharedMoney)]) ||
          undefined
        }
      >
        {sharedError ? (
          <p role="alert" className="border-t py-3">
            No pudimos cargar tus suscripciones compartidas, así que no están en este total.{' '}
            <button type="button" onClick={onRetryShared} className={BUTTON_TEXT}>
              Reintentar
            </button>
          </p>
        ) : shared ? null : (
          <p role="status" className="border-t py-4 text-muted-foreground">
            Cargando tus suscripciones compartidas…
          </p>
        )}
        <DebtRows
          rows={lentRows}
          today={today}
          empty={shared ? 'Nadie te debe por ahora.' : null}
        />
      </SectionCard>
    </>
  );
}

function loanParty(loan: LoanObligation, names: Names): string | null {
  if (loan.institution_id) return names.institutionById.get(loan.institution_id)?.name ?? null;
  return loan.counterparty_id
    ? (names.counterpartyById.get(loan.counterparty_id)?.alias ?? null)
    : null;
}

const loanMoney = (loan: LoanObligation): Money => ({
  amount: loan.outstanding_principal,
  currency: loan.currency,
});
const sharedMoney = (item: SubscriptionResponsibility): Money => ({
  amount: item.pending_amount,
  currency: item.currency,
});
const cardMoney = (debt: CardDebt): Money => ({
  amount: debt.obligation,
  currency: debt.option.book.currency,
});

function DebtRows({
  rows,
  today,
  empty,
}: {
  rows: RowData[];
  today: string;
  empty: string | null;
}) {
  if (rows.length === 0) {
    return empty && <p className="border-t py-5 text-muted-foreground">{empty}</p>;
  }
  // Rows arrive soonest first, so each person takes the place of their soonest debt.
  const people = new Map<string, RowData[]>();
  for (const row of rows) {
    const key = row.person ? `person-${personKey(row.person)}` : row.key;
    people.set(key, [...(people.get(key) ?? []), row]);
  }
  return (
    <RowList>
      {[...people].map(([key, items]) =>
        items[0].person === undefined ? (
          <DebtRow key={key} row={items[0]} />
        ) : (
          <li key={key} className="py-3.5 sm:py-4">
            <PersonSummary name={items[0].person} items={items} today={today} />
            <ul className="mt-2 divide-y border-l-2 pl-4 sm:pl-5">
              {items.map((row) => (
                <DebtRow key={row.key} row={row} />
              ))}
            </ul>
          </li>
        ),
      )}
    </RowList>
  );
}

/** What someone has to pay this month, whether they are late, and all they still owe. */
function PersonSummary({ name, items, today }: { name: string; items: RowData[]; today: string }) {
  const counted = items.filter((item) => item.counts);
  const dues = counted.flatMap((item) => (item.due ? [item.due] : []));
  const status = personStatus(dues, today);
  return (
    <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
      <div className="min-w-0">
        <h3 className="font-semibold wrap-anywhere sm:text-[17px]">{name}</h3>
        {counted.length > 0 && (
          <p
            className={`mt-0.5 text-sm sm:text-[15px] ${
              status.late
                ? 'font-semibold text-rose-700 dark:text-rose-300'
                : 'text-muted-foreground'
            }`}
          >
            {status.text}
          </p>
        )}
      </div>
      {counted.length > 0 && (
        <Figures
          thisMonth={moneyTotal(
            dues.map((due) => ({ amount: due.thisMonth, currency: due.currency })),
          )}
          total={moneyTotal(counted.map((item) => item.money))}
          className="basis-full sm:basis-auto sm:text-right"
        />
      )}
    </div>
  );
}

function Figures({
  thisMonth,
  total,
  className,
}: {
  thisMonth: string;
  total: string;
  className: string;
}) {
  return (
    <dl className={`grid grid-cols-2 gap-x-6 ${className}`}>
      {[
        { label: 'A pagar este mes', value: thisMonth },
        { label: 'Deuda total', value: total },
      ].map(({ label, value }) => (
        <div key={label}>
          <dt className="text-sm text-muted-foreground">{label}</dt>
          <dd className="font-semibold tabular-nums sm:text-lg">{value || 'Nada'}</dd>
        </div>
      ))}
    </dl>
  );
}

function DebtRow({ row }: { row: RowData }) {
  const { title, detail, late, money, whole, progress, action, onOpen, person, due } = row;
  // What you owe with a date shows this month apart from the total; people's rows sum it above.
  const split = !person && row.counts && due?.payBy ? due : null;
  const name = person ? `${person}, ${title}` : title;
  return (
    <ItemRow
      title={
        onOpen ? (
          <button
            type="button"
            onClick={onOpen}
            className="rounded-sm text-left underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {title}
          </button>
        ) : (
          title
        )
      }
      detail={
        late ? (
          <span className="font-semibold text-rose-700 dark:text-rose-300">{detail}</span>
        ) : (
          detail
        )
      }
      amount={
        split ? (
          <span className="block text-right">
            <span className="text-sm font-normal text-muted-foreground">Este mes </span>
            {isPositiveAmount(split.thisMonth)
              ? formatMoney(split.thisMonth, split.currency)
              : 'nada'}
            <span className="block text-sm font-normal text-muted-foreground">
              Total {formatMoney(money.amount, money.currency)}
            </span>
          </span>
        ) : whole ? (
          <span className="block text-right">
            {formatMoney(money.amount, money.currency)}
            <span className="block text-sm font-normal text-muted-foreground">
              de {formatMoney(whole, money.currency)}
            </span>
          </span>
        ) : (
          formatMoney(money.amount, money.currency)
        )
      }
      action={
        <button
          type="button"
          onClick={action.onClick}
          aria-label={`${action.label}: ${name}`}
          className={`${BUTTON_ROW} sm:w-36`}
        >
          {action.label}
        </button>
      }
    >
      {progress && (
        <>
          <ProgressBar percent={(progress.paid / progress.total) * 100} label={progress.line} />
          <p aria-hidden="true" className="mt-2 text-sm text-muted-foreground sm:text-[15px]">
            {progress.line}
          </p>
        </>
      )}
    </ItemRow>
  );
}

/** Paid and cancelled debts, out of the way but still one tap from their schedule. */
export function DebtHistory({
  loans,
  onOpen,
}: {
  loans: LoanObligation[];
  onOpen: (loan: LoanObligation) => void;
}) {
  if (loans.length === 0) return null;
  return (
    <details className="rounded-2xl bg-card px-5 sm:px-8">
      <summary className="cursor-pointer rounded-sm py-4 font-semibold text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        Pagadas y canceladas ({loans.length})
      </summary>
      <ul className="divide-y border-t">
        {loans.map((loan) => (
          <li key={loan.id}>
            <button
              type="button"
              onClick={() => onOpen(loan)}
              className="flex w-full items-center justify-between gap-4 rounded-sm py-4 text-left hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <span className="min-w-0 wrap-anywhere">
                <span className="block font-semibold text-foreground">{loan.name}</span>
                <span className="block text-[15px] text-muted-foreground">
                  {loan.status === 'cancelled'
                    ? 'Cancelada'
                    : loan.direction === 'borrowed'
                      ? 'La pagaste completa'
                      : 'Te la pagaron completa'}
                </span>
              </span>
              <span className="whitespace-nowrap font-semibold tabular-nums text-muted-foreground">
                {formatMoney(loan.principal, loan.currency)}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </details>
  );
}
