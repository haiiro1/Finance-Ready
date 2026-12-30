import { usePageTitle } from '../seo/usePageTitle';
import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import type {
  CurrencyCode,
  FinancialCategory,
  FinancialMonthlySummary,
  ObservedReport,
  ProjectedCommitment,
  ProjectionReport,
} from '@finance-ready/shared-types';
import { useAuth } from '../auth/useAuth';
import {
  formatShortDate,
  isPositiveAmount,
  percentOf,
  subtractAmounts,
} from '../cards/cardReadings';
import { formatMonth } from '../finanzas/analysisMath';
import { ChoicePills } from '../shell/ChoicePills';
import { BUTTON_ROW, PAGE } from '../shell/classes';
import { PageHeader } from '../shell/PageHeader';
import { ItemRow, RowList, SectionCard } from '../shell/SectionCard';
import { useIsDesktop } from '../shell/useIsDesktop';
import { listAllCategories } from '../transactions/categoriesApi';
import { formatMoney } from '../transactions/money';
import type { TransactionsApiError } from '../transactions/transactionsApi';
import { getObservedReport, getProjections } from './reportsApi';
import { localToday, presetPeriod } from './reportPeriods';
import type { PeriodPreset } from './reportPeriods';

type Preset = Exclude<PeriodPreset, 'custom' | 'quarter'>;

const PRESETS: Array<{ value: Preset; label: string }> = [
  { value: 'month', label: 'Este mes' },
  { value: 'previous', label: 'Mes anterior' },
  { value: 'year', label: 'Por año' },
];
const HISTORY_MONTHS = 6;
const YEARS_BACK = 10;
const YEARS_AHEAD = 5; // same limit as the backend
const COMMITMENT_MONTHS = 3;
const SOURCE_NAMES: Record<string, string> = {
  loans: 'las deudas',
  cards: 'las tarjetas',
  subscriptions: 'las suscripciones',
};
const SECTION = 'rounded-2xl bg-card px-5 py-5 sm:px-8';
const EMPTY = 'border-t py-4 text-muted-foreground';

type Loaded<T> = { key: string; data: T | null; error: string | null };

function loadError(error: TransactionsApiError): string {
  return error?.code === 'network_error' ? error.message : 'No se pudo cargar el reporte.';
}

/**
 * One GET per distinct `key` (it must describe everything `load` reads), kept while the page is
 * open so going back to a period does not ask again. A null key asks nothing.
 */
function useLoad<T>(key: string | null, load: () => Promise<T>, onUnauthorized: () => void) {
  const [loaded, setLoaded] = useState(() => new Map<string, Loaded<T>>());
  const needed = key !== null && !loaded.has(key);
  useEffect(() => {
    if (!needed) return;
    let active = true;
    // Kept even if the user already moved on: the answer is still good for that key.
    const keep = (state: Loaded<T>) => setLoaded((all) => new Map(all).set(state.key, state));
    load()
      .then((data) => keep({ key, data, error: null }))
      .catch((caught: unknown) => {
        const error = caught as TransactionsApiError;
        if (error?.status === 401) {
          if (active) onUnauthorized();
          return;
        }
        keep({ key, data: null, error: loadError(error) });
      });
    return () => {
      active = false;
    };
    // `load` is a new function on every render; `key` says when to run it again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, needed, onUnauthorized]);
  return key === null ? null : (loaded.get(key) ?? null);
}

/** "2026-07" … "2026-12", ending in the month of `today`. */
function lastMonths(today: string, count: number): string[] {
  const [year, month] = today.split('-').map(Number);
  return Array.from({ length: count }, (_, index) =>
    new Date(Date.UTC(year, month - count + index, 1)).toISOString().slice(0, 7),
  );
}

const monthName = (month: string) => formatMonth(month.slice(0, 7)).split(' ')[0];
const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

export function ReportesPage() {
  usePageTitle('Reportes', { noindex: true });
  const { token, logout } = useAuth();
  const [today] = useState(localToday);
  const isDesktop = useIsDesktop();
  const [preset, setPreset] = useState<Preset>('month');
  const thisYear = Number(today.slice(0, 4));
  const [year, setYear] = useState(thisYear);
  const [attempt, setAttempt] = useState(0);
  const [categories, setCategories] = useState<FinancialCategory[]>([]);
  const byYear = preset === 'year';
  const future = byYear && year > thisYear;
  const past = byYear && year < thisYear;
  const period = presetPeriod(preset, byYear ? `${year}-01-01` : today);
  const months = byYear ? lastMonths(`${year}-12`, 12) : lastMonths(today, HISTORY_MONTHS);
  const retry = () => setAttempt((value) => value + 1);
  // The route is protected, so there is always a token here.
  const auth = token ?? '';

  const report = useLoad<ObservedReport>(
    future ? null : `${auth}:${period.from}:${period.to}:${attempt}`,
    () => getObservedReport(auth, period),
    logout,
  );
  const lastSixMonths = useLoad<ObservedReport>(
    byYear ? null : `${auth}:${months[0]}:${attempt}`,
    () => getObservedReport(auth, { from: `${months[0]}-01`, to: presetPeriod('month', today).to }),
    logout,
  );
  const projections = useLoad<ProjectionReport>(
    past ? null : `${auth}:${byYear ? year : 'next'}:${attempt}`,
    () => getProjections(auth, byYear ? { year } : COMMITMENT_MONTHS),
    logout,
  );

  useEffect(() => {
    let active = true;
    listAllCategories(auth)
      .then((items) => {
        if (active) setCategories(items);
      })
      .catch(() => undefined); // names fall back to "Categoría #id"
    return () => {
      active = false;
    };
  }, [auth]);

  const activityError = report?.error ?? report?.data?.errors.activity;
  const history = byYear ? report : lastSixMonths;

  return (
    <div className={PAGE}>
      <PageHeader
        title="Reportes"
        subtitle="En qué se te va la plata y cuánto tienes comprometido."
        says={report?.data ? comparisonLine(report.data, preset, past) : null}
        underMore
      />

      <ChoicePills label="Período" options={PRESETS} value={preset} onChange={setPreset} />

      {byYear && (
        <YearPicker
          year={year}
          min={thisYear - YEARS_BACK}
          max={thisYear + YEARS_AHEAD}
          onChange={setYear}
        />
      )}

      {future ? null : !report ? (
        <Waiting>Cargando reporte…</Waiting>
      ) : !report.data || activityError ? (
        <Failure message={activityError ?? 'No se pudo cargar el reporte.'} onRetry={retry} />
      ) : (
        <Categories
          report={report.data}
          categories={categories}
          title={
            past
              ? `En qué gastaste en ${year}`
              : spendingTitle(preset, monthName(period.from), isDesktop)
          }
        />
      )}

      {future ? null : !history ? (
        <Waiting>Cargando los últimos meses…</Waiting>
      ) : !history.data?.activity ? (
        // In the year view the failure is the report's, already shown above.
        byYear ? null : (
          <Failure message={history.error ?? 'No se pudo cargar el reporte.'} onRetry={retry} />
        )
      ) : (
        <History
          key={months[0]}
          months={months}
          today={today}
          rows={history.data.activity.monthly}
          currency={history.data.default_currency}
        />
      )}

      {past ? null : !projections ? (
        <Waiting>Cargando compromisos…</Waiting>
      ) : !projections.data ? (
        <Failure message="No se pudieron cargar los compromisos." onRetry={retry} />
      ) : (
        <Commitments report={projections.data} year={byYear ? year : null} onRetry={retry} />
      )}
    </div>
  );
}

function YearPicker({
  year,
  min,
  max,
  onChange,
}: {
  year: number;
  min: number;
  max: number;
  onChange: (year: number) => void;
}) {
  const arrow = `${BUTTON_ROW} disabled:opacity-40`;
  return (
    <div className="flex items-center justify-center gap-4 sm:justify-start">
      <button
        type="button"
        className={arrow}
        aria-label="Año anterior"
        disabled={year <= min}
        onClick={() => onChange(year - 1)}
      >
        ‹
      </button>
      <span className="text-lg font-semibold tabular-nums" aria-live="polite">
        {year}
      </span>
      <button
        type="button"
        className={arrow}
        aria-label="Año siguiente"
        disabled={year >= max}
        onClick={() => onChange(year + 1)}
      >
        ›
      </button>
    </div>
  );
}

/** "Gastaste $ 59.460 menos que en noviembre.", in the default currency. */
function comparisonLine(report: ObservedReport, preset: Preset, past: boolean): string | null {
  const currency = report.default_currency;
  const now = report.activity?.groups.find((item) => item.currency === currency);
  const before = report.comparison?.groups.find((item) => item.currency === currency);
  if (report.errors.activity || report.errors.comparison) return null;
  if (!now?.event_count || !before?.event_count || !report.comparison_from) return null;
  // A month in progress is compared with the same days of the earlier one.
  const earlier = monthName(report.comparison_from);
  let than: string;
  if (past) {
    than = `en ${report.comparison_from.slice(0, 4)}`;
  } else if (preset === 'year') {
    than = report.is_partial ? 'a esta altura del año pasado' : 'el año pasado';
  } else {
    than = report.is_partial ? `a esta altura de ${earlier}` : `en ${earlier}`;
  }
  const less = subtractAmounts(before.expense, now.expense);
  if (isPositiveAmount(less)) return `Gastaste ${formatMoney(less, currency)} menos que ${than}.`;
  const more = subtractAmounts(now.expense, before.expense);
  if (isPositiveAmount(more)) return `Gastaste ${formatMoney(more, currency)} más que ${than}.`;
  return `Gastaste lo mismo que ${than}.`;
}

/** The phone only names the period: the question doesn't fit next to the total. */
function spendingTitle(preset: Preset, month: string, isDesktop: boolean): string {
  if (preset === 'year') return isDesktop ? 'En qué gastaste este año' : 'Este año';
  return isDesktop ? `En qué gastaste en ${month}` : capitalize(month);
}

function Categories({
  report,
  categories,
  title,
}: {
  report: ObservedReport;
  categories: FinancialCategory[];
  title: string;
}) {
  const names = new Map(categories.map((category) => [category.id, category.name]));
  const groups = (report.activity?.groups ?? [])
    .filter((group) => isPositiveAmount(group.expense))
    .sort(
      (a, b) =>
        Number(b.currency === report.default_currency) -
        Number(a.currency === report.default_currency),
    );
  if (groups.length === 0) {
    return (
      <SectionCard title={title}>
        <p className={EMPTY}>
          No hay gastos en este período. Cuando anotes uno en Movimientos aparecerá aquí.
        </p>
      </SectionCard>
    );
  }
  return (
    <>
      {groups.map((group) => {
        const rows = (report.activity?.expenses_by_category ?? [])
          .filter((item) => item.currency === group.currency)
          .sort((a, b) => Number(b.amount) - Number(a.amount));
        const largest = rows[0]?.amount ?? '0';
        return (
          <SectionCard
            key={group.currency}
            title={title}
            value={formatMoney(group.expense, group.currency)}
          >
            <ul>
              {rows.map((row) => (
                <li
                  key={row.category_id}
                  className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1.5 py-2 sm:grid-cols-[8rem_minmax(0,1fr)_7rem] sm:gap-x-4"
                >
                  <span className="wrap-break-word text-foreground">
                    {names.get(row.category_id) ?? `Categoría #${row.category_id}`}
                  </span>
                  <span className="whitespace-nowrap font-semibold tabular-nums text-foreground sm:order-last">
                    {formatMoney(row.amount, group.currency)}
                  </span>
                  <span aria-hidden="true" className="col-span-2 sm:col-span-1">
                    <span
                      className="block h-3 rounded-r bg-[#c4721f] sm:h-5"
                      style={{ width: `${Math.max(1, percentOf(row.amount, largest))}%` }}
                    />
                  </span>
                </li>
              ))}
            </ul>
          </SectionCard>
        );
      })}
    </>
  );
}

/** Income and expense of the last months, in the default currency. */
function History({
  months,
  today,
  rows,
  currency,
}: {
  months: string[];
  today: string;
  rows: FinancialMonthlySummary[];
  currency: CurrencyCode;
}) {
  const current = today.slice(0, 7);
  const [picked, setPicked] = useState(
    months.includes(current) ? current : months[months.length - 1],
  );
  const data = months.map((month) => {
    const row = rows.find((item) => item.month.startsWith(month) && item.currency === currency);
    return { month, income: row?.income ?? '0', expense: row?.expense ?? '0' };
  });
  // Bar heights only: every amount on screen is the backend's string.
  const scale = Math.max(...data.flatMap((item) => [item.income, item.expense]).map(Number), 1);
  const height = (value: string) =>
    isPositiveAmount(value) ? `${Math.max(2, (Number(value) / scale) * 100)}%` : '0';
  const money = (value: string) => formatMoney(value, currency);
  const shown = data.find((item) => item.month === picked) ?? data[data.length - 1];
  const short = (month: string) => capitalize(monthName(month).slice(0, 3));
  const full = months.length > 6;
  const bar = full ? 'w-2 sm:w-3' : 'w-4 sm:w-5';

  return (
    <SectionCard title="Entradas y gastos por mes">
      <div className="hidden gap-5 pb-4 text-[15px] lg:flex" aria-hidden="true">
        <Legend color="bg-[#008a7c]">Entró</Legend>
        <Legend color="bg-[#c4721f]">Gastaste</Legend>
      </div>
      {/* Below desktop the amounts don't fit under each bar: they show for the chosen month. */}
      <dl className={`flex gap-3 pb-3 ${full ? '' : 'lg:hidden'}`} aria-live="polite">
        {[
          { label: 'Entró', value: shown.income, color: 'bg-[#008a7c]' },
          { label: 'Gastaste', value: shown.expense, color: 'bg-[#c4721f]' },
        ].map((item) => (
          <div key={item.label} className="flex-1">
            <dt className="text-[15px]">
              <Legend color={item.color}>
                {item.label} en {short(shown.month).toLowerCase()}
              </Legend>
            </dt>
            <dd className="text-lg font-semibold tabular-nums">{money(item.value)}</dd>
          </div>
        ))}
      </dl>
      <div className="flex pb-2 sm:gap-2">
        {data.map((item) => (
          <button
            key={item.month}
            type="button"
            aria-pressed={item.month === shown.month}
            aria-label={`${short(item.month)}: entró ${money(item.income)}, gastaste ${money(item.expense)}`}
            onClick={() => setPicked(item.month)}
            className={`flex min-w-0 flex-1 flex-col items-center gap-2 rounded-[10px] py-2 text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
              item.month === shown.month ? 'max-lg:bg-accent' : ''
            }`}
          >
            <span className="flex h-32 w-full items-end justify-center gap-0.5 border-border sm:h-40 sm:border-b">
              <span
                className={`rounded-t bg-[#008a7c] ${bar}`}
                style={{ height: height(item.income) }}
              />
              <span
                className={`rounded-t bg-[#c4721f] ${bar}`}
                style={{ height: height(item.expense) }}
              />
            </span>
            {full ? (
              <>
                <span className="sm:hidden">{short(item.month).charAt(0)}</span>
                <span className="hidden sm:inline">{short(item.month)}</span>
              </>
            ) : (
              short(item.month)
            )}
            {/* Twelve pairs of amounts don't fit under the bars: the chosen month shows below. */}
            <span
              className={`hidden text-center font-normal tabular-nums text-muted-foreground ${full ? '' : 'lg:block'}`}
            >
              {money(item.income)}
              <br />
              {money(item.expense)}
            </span>
          </button>
        ))}
      </div>
      <p className={`pb-2 text-sm text-muted-foreground ${full ? '' : 'lg:hidden'}`}>
        Toca un mes para ver sus montos.
      </p>
    </SectionCard>
  );
}

function Legend({ color, children }: { color: string; children: ReactNode }) {
  return (
    <span className="flex items-center gap-2">
      <span aria-hidden="true" className={`h-3 w-3 rounded-[3px] ${color}`} />
      <span>{children}</span>
    </span>
  );
}

/** The API labels "Computador, cuota 3" and "Visa, estado de cuenta"; here only the name. */
const nameOf = (item: ProjectedCommitment) =>
  item.label.replace(/, (cuota \d+|estado de cuenta)$/, '');

/** "Visa, Gimnasio y cuota de Computador". */
function commitmentTitle(items: ProjectedCommitment[]): string {
  const names = [
    ...new Set(
      items.map((item) =>
        item.source === 'loan_installment' ? `cuota de ${nameOf(item)}` : nameOf(item),
      ),
    ),
  ];
  const shown = names.length > 3 ? [...names.slice(0, 2), `${names.length - 2} más`] : names;
  return capitalize(new Intl.ListFormat('es').format(shown));
}

/** What is already known to be due, month by month. Totals are the backend's. */
function Commitments({
  report,
  year,
  onRetry,
}: {
  report: ProjectionReport;
  year: number | null;
  onRetry: () => void;
}) {
  const later = year !== null && year > Number(report.cutoff_on.slice(0, 4));
  const failed = Object.keys(report.errors);
  const months = report.months
    .filter((month) => isPositiveAmount(month.payable))
    .sort((a, b) => a.month.localeCompare(b.month) || a.currency.localeCompare(b.currency));
  const overdue = report.overdue.filter((item) => isPositiveAmount(item.payable));

  return (
    <SectionCard
      title={
        year === null
          ? 'Lo que ya tienes comprometido'
          : later
            ? `Previsto para ${year}`
            : `Previsto para lo que queda de ${year}`
      }
    >
      {year !== null && (
        <p className="pb-3 text-muted-foreground">
          Todavía no es gasto. Son las cuotas, tarjetas y suscripciones que ya anotaste; las compras
          nuevas no se cuentan.
        </p>
      )}
      {failed.length > 0 && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-3 pb-3">
          <p className="text-foreground">
            No pudimos cargar {failed.map((source) => SOURCE_NAMES[source] ?? source).join(', ')}.
            Lo que ves está incompleto.
          </p>
          <Retry onRetry={onRetry} />
        </div>
      )}
      {!later && overdue.length > 0 && (
        <p className="pb-3 font-semibold text-amber-800 dark:text-amber-300">
          Tienes vencido sin pagar{' '}
          {overdue.map((item) => formatMoney(item.payable, item.currency)).join(' + ')}.
        </p>
      )}
      {months.length === 0 ? (
        <p className={EMPTY}>
          {year === null
            ? 'No tienes cuotas, tarjetas ni suscripciones por pagar.'
            : `No hay nada anotado por pagar en ${year}.`}
        </p>
      ) : (
        <RowList>
          {months.map((month) => {
            const items = report.items.filter(
              (item) =>
                item.direction === 'payable' &&
                !item.overdue &&
                item.currency === month.currency &&
                item.due_on.startsWith(month.month.slice(0, 7)),
            );
            const card = items.find((item) => item.source === 'card_cycle');
            return (
              <ItemRow
                key={`${month.month}-${month.currency}`}
                title={capitalize(monthName(month.month))}
                detail={`${commitmentTitle(items)}. ${
                  card
                    ? `Lo que ya está en tu ${nameOf(card)} se paga el ${formatShortDate(card.due_on)}`
                    : 'Sin contar compras nuevas con la tarjeta'
                }.`}
                amount={formatMoney(month.payable, month.currency)}
              />
            );
          })}
        </RowList>
      )}
    </SectionCard>
  );
}

function Retry({ onRetry }: { onRetry: () => void }) {
  return (
    <button type="button" onClick={onRetry} className={BUTTON_ROW}>
      Reintentar
    </button>
  );
}

function Waiting({ children }: { children: ReactNode }) {
  return (
    <p role="status" className={`${SECTION} py-6 text-muted-foreground`}>
      {children}
    </p>
  );
}

function Failure({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div role="alert" className={`${SECTION} flex flex-wrap items-center gap-3 py-5`}>
      <p className="flex-1 text-foreground">{message}</p>
      <Retry onRetry={onRetry} />
    </div>
  );
}
