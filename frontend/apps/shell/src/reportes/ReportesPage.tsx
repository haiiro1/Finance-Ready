import { usePageTitle } from '../seo/usePageTitle';
import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import type {
  CurrencyCode,
  FinancialCategory,
  FinancialSummaryGroup,
  ObservedReport,
} from '@finance-ready/shared-types';
import { Card } from '@finance-ready/ui-kit';
import { useAuth } from '../auth/useAuth';
import { ExpenseCategories } from '../finanzas/AnalysisCards';
import { listAllCategories } from '../transactions/categoriesApi';
import { formatMoney } from '../transactions/money';
import type { TransactionsApiError } from '../transactions/transactionsApi';
import { ProjectionsPanel } from './ProjectionsPanel';
import { getObservedReport } from './reportsApi';
import { formatDay, localToday, presetPeriod } from './reportPeriods';
import type { PeriodPreset } from './reportPeriods';

const PRESETS: Array<{ id: Exclude<PeriodPreset, 'custom'>; label: string }> = [
  { id: 'month', label: 'Este mes' },
  { id: 'previous', label: 'Mes anterior' },
  { id: 'year', label: 'Este año' },
];

type ReportState = { key: string; report: ObservedReport | null; error: string | null };

function asApiError(error: unknown): TransactionsApiError {
  if (error !== null && typeof error === 'object' && 'message' in error) {
    return error as TransactionsApiError;
  }
  return { status: null, code: 'unexpected_error', message: '', field: null };
}

function loadError(error: TransactionsApiError): string {
  if (error.code === 'invalid_period') {
    return error.field === 'from' && error.message.includes('not started')
      ? 'Ese período todavía no empieza. Elige fechas hasta hoy.'
      : 'Revisa las fechas: el fin debe ser posterior al inicio y el período no puede superar dos años.';
  }
  if (error.code === 'network_error') return error.message;
  return 'No se pudo cargar el reporte.';
}

function currenciesOf(report: ObservedReport): CurrencyCode[] {
  const codes = new Set<CurrencyCode>();
  report.activity?.groups.forEach((item) => codes.add(item.currency));
  report.comparison?.groups.forEach((item) => codes.add(item.currency));
  report.positions?.forEach((item) => codes.add(item.currency));
  report.cards?.forEach((item) => codes.add(item.currency));
  report.loans?.forEach((item) => codes.add(item.currency));
  report.installments?.forEach((item) => codes.add(item.currency));
  return [...codes].sort();
}

export function ReportesPage() {
  usePageTitle('Reportes', { noindex: true });
  const { token, logout } = useAuth();
  const [today] = useState(localToday);
  const [preset, setPreset] = useState<Exclude<PeriodPreset, 'custom'>>('month');
  const period = presetPeriod(preset, today);
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<ReportState | null>(null);
  const [categories, setCategories] = useState<FinancialCategory[]>([]);
  const [showProjections, setShowProjections] = useState(false);
  const requestKey = `${period.from}:${period.to}:${attempt}`;
  const loading = state?.key !== requestKey;

  useEffect(() => {
    if (!token) return;
    let active = true;
    const range = presetPeriod(preset, today);
    const key = `${range.from}:${range.to}:${attempt}`;
    getObservedReport(token, range)
      .then((report) => {
        if (active) setState({ key, report, error: null });
      })
      .catch((caught: unknown) => {
        if (!active) return;
        const error = asApiError(caught);
        if (error.status === 401) return logout();
        setState({ key, report: null, error: loadError(error) });
      });
    return () => {
      active = false;
    };
  }, [token, preset, today, attempt, logout]);

  useEffect(() => {
    if (!token) return;
    let active = true;
    listAllCategories(token)
      .then((items) => {
        if (active) setCategories(items);
      })
      .catch(() => undefined); // names fall back to "Categoría #id"
    return () => {
      active = false;
    };
  }, [token]);

  const report = loading ? null : (state?.report ?? null);
  const currencies = report ? currenciesOf(report) : [];
  const retry = () => setAttempt((value) => value + 1);

  return (
    <div className="flex flex-col gap-6" aria-busy={loading}>
      <header className="flex flex-col gap-4">
        <div>
          <h2 className="text-2xl font-bold text-foreground">Reportes</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Cómo te fue con la plata y cuánto debes hoy.
          </p>
        </div>
        <div role="group" aria-label="Período" className="flex flex-wrap gap-2">
          {PRESETS.map((item) => (
            <button
              key={item.id}
              type="button"
              aria-pressed={preset === item.id}
              onClick={() => setPreset(item.id)}
              className={`min-h-9 rounded-full border px-4 text-sm transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                preset === item.id
                  ? 'border-primary bg-primary text-primary-foreground'
                  : 'border-border bg-card text-muted-foreground hover:text-foreground'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
      </header>

      {loading ? (
        <Card className="p-6 text-center text-sm text-muted-foreground" role="status">
          Cargando reporte…
        </Card>
      ) : !report ? (
        <Card className="flex flex-col items-center gap-3 p-6 text-center" role="alert">
          <p className="text-sm font-semibold text-foreground">{state?.error}</p>
          <button
            type="button"
            onClick={retry}
            className="rounded-lg border px-3 py-1.5 text-sm font-semibold text-foreground hover:bg-muted focus:outline-none focus:ring-2 focus:ring-ring"
          >
            Reintentar
          </button>
        </Card>
      ) : (
        <>
          <OverviewPanel
            report={report}
            currencies={currencies}
            categories={categories}
            retry={retry}
          />
          <section aria-labelledby="debts-title" className="flex flex-col gap-3">
            <h3 id="debts-title" className="text-lg font-bold text-foreground">
              Tu plata hoy
            </h3>
            <ObligationsPanel report={report} currencies={currencies} retry={retry} />
          </section>
        </>
      )}

      <details
        className="rounded-xl border border-border bg-card p-4 sm:p-5"
        onToggle={(event) => setShowProjections(event.currentTarget.open)}
      >
        <summary className="cursor-pointer text-base font-bold text-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          Cómo vienen los próximos meses
        </summary>
        {showProjections && token && (
          <div className="mt-4">
            <ProjectionsPanel token={token} currency="all" onUnauthorized={logout} />
          </div>
        )}
      </details>
    </div>
  );
}

function BlockGuard({
  error,
  retry,
  children,
}: {
  error: string | undefined;
  retry: () => void;
  children: ReactNode;
}) {
  if (!error) return <>{children}</>;
  return (
    <Card className="flex flex-wrap items-center justify-between gap-3 p-4" role="alert">
      <p className="text-sm text-foreground">{error}</p>
      <button
        type="button"
        onClick={retry}
        className="rounded-lg border px-3 py-1.5 text-sm font-semibold text-foreground hover:bg-muted focus:outline-none focus:ring-2 focus:ring-ring"
      >
        Reintentar
      </button>
    </Card>
  );
}

function OverviewPanel({
  report,
  currencies,
  categories,
  retry,
}: {
  report: ObservedReport;
  currencies: CurrencyCode[];
  categories: FinancialCategory[];
  retry: () => void;
}) {
  const groups = (report.activity?.groups ?? []).filter((item) =>
    currencies.includes(item.currency),
  );
  return (
    <div className="flex flex-col gap-4">
      <BlockGuard error={report.errors.activity} retry={retry}>
        {groups.length === 0 ? (
          <EmptyCard>
            No hay movimientos ni cuentas registradas para este período. Cuando registres ingresos o
            gastos en Movimientos aparecerán aquí.
          </EmptyCard>
        ) : (
          <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
            {groups.map((group) => (
              <PeriodCard
                key={group.currency}
                group={group}
                previous={report.comparison?.groups.find(
                  (item) => item.currency === group.currency,
                )}
                comparisonError={report.errors.comparison}
              />
            ))}
          </div>
        )}
        {groups.length > 0 && (
          <ExpenseCategories
            items={(report.activity?.expenses_by_category ?? []).filter((item) =>
              currencies.includes(item.currency),
            )}
            categories={categories}
          />
        )}
      </BlockGuard>
    </div>
  );
}

const isNegative = (value: string) => value.trim().startsWith('-');
const isZero = (value: string) => !/[1-9]/.test(value);
const absolute = (value: string) => value.replace(/^\s*-/, '');

function PeriodCard({
  group,
  previous,
  comparisonError,
}: {
  group: FinancialSummaryGroup;
  previous: FinancialSummaryGroup | undefined;
  comparisonError: string | undefined;
}) {
  const currency = group.currency;
  const money = (value: string) => formatMoney(value, currency);
  const before = !comparisonError && previous && previous.event_count > 0 ? previous : null;
  // Bar widths only: every amount on screen is the backend's string.
  const scale = Math.max(
    ...[group.income, group.expense, before?.income ?? '0', before?.expense ?? '0'].map(Number),
    1,
  );
  const width = (value: string) => `${Math.max(1, Math.round((Number(value) / scale) * 100))}%`;
  const headline = isZero(group.result_net)
    ? `Gastaste lo mismo que entró`
    : isNegative(group.result_net)
      ? `Gastaste ${money(absolute(group.result_net))} más de lo que entró`
      : `Te quedaron ${money(group.result_net)} de lo que entró`;
  const rows: Array<{ label: string; field: 'income' | 'expense'; color: string }> = [
    { label: 'Entró', field: 'income', color: 'bg-primary' },
    { label: 'Gastaste', field: 'expense', color: 'bg-slate-600 dark:bg-slate-400' },
  ];

  return (
    <Card className="p-5">
      <h3 className="text-sm text-muted-foreground">En {currency}</h3>
      {group.event_count === 0 ? (
        <p className="mt-2 text-sm text-muted-foreground">
          No registraste ingresos ni gastos en este período.
        </p>
      ) : (
        <>
          <p className="mt-1 text-xl font-bold leading-snug text-foreground sm:text-2xl">
            {headline}
          </p>
          <dl className="mt-4 flex flex-col gap-3 text-sm">
            {rows.map((row) => (
              <div key={row.field}>
                <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                  <dt className="font-semibold text-foreground">{row.label}</dt>
                  <dd className="tabular-nums">
                    <span className="font-semibold text-foreground">{money(group[row.field])}</span>
                    <span className="ml-2 text-xs text-muted-foreground">
                      {before && !comparisonError ? `antes ${money(before[row.field])}` : ''}
                    </span>
                  </dd>
                </div>
                <div aria-hidden="true" className="mt-1.5 flex flex-col gap-1">
                  <div
                    className={`h-2.5 rounded-full ${row.color}`}
                    style={{ width: width(group[row.field]) }}
                  />
                  {before && (
                    <div
                      className="h-1.5 rounded-full bg-muted"
                      style={{ width: width(before[row.field]) }}
                    />
                  )}
                </div>
              </div>
            ))}
          </dl>
        </>
      )}
    </Card>
  );
}

function ObligationsPanel({
  report,
  currencies,
  retry,
}: {
  report: ObservedReport;
  currencies: CurrencyCode[];
  retry: () => void;
}) {
  const nonZero = (value: string) => /[1-9]/.test(value);
  const failed = [
    report.errors.positions,
    report.errors.cards,
    report.errors.loans,
    report.errors.installments,
  ].find(Boolean);
  const lines: Array<{ key: string; label: string; value: string; note?: string; warn?: boolean }> =
    [];
  for (const currency of currencies) {
    const money = (value: string) => formatMoney(value, currency);
    // Label the other currencies so two "Tienes en tus cuentas" lines don't look duplicated.
    const tag = currency === 'CLP' ? '' : ` en ${currency === 'USD' ? 'dólares' : currency}`;
    const position = report.positions?.find((item) => item.currency === currency);
    if (position)
      lines.push({
        key: `p${currency}`,
        label: `Tienes en tus cuentas${tag}`,
        value: money(position.position),
      });
    const card = report.cards?.find((item) => item.currency === currency);
    if (card && nonZero(card.obligation))
      lines.push({
        key: `c${currency}`,
        label: `Debes en tarjetas${tag}`,
        value: money(card.obligation),
        note:
          card.next_due_on && card.next_due_obligation
            ? `Próximo pago el ${formatDay(card.next_due_on)}: ${money(card.next_due_obligation)}`
            : undefined,
      });
    const loan = report.loans?.find((item) => item.currency === currency);
    if (loan && nonZero(loan.payable_principal))
      lines.push({
        key: `l${currency}`,
        label: `Debes en préstamos${tag}`,
        value: money(loan.payable_principal),
      });
    if (loan && nonZero(loan.receivable_principal))
      lines.push({
        key: `r${currency}`,
        label: `Te deben por préstamos${tag}`,
        value: money(loan.receivable_principal),
      });
    const late = (report.installments ?? []).find(
      (item) =>
        item.currency === currency && item.direction === 'borrowed' && item.overdue_count > 0,
    );
    if (late)
      lines.push({
        key: `o${currency}`,
        label:
          late.overdue_count === 1 ? '1 cuota atrasada' : `${late.overdue_count} cuotas atrasadas`,
        value: money(late.overdue_amount),
        warn: true,
      });
  }
  return (
    <Card className="p-4 sm:p-5">
      {lines.length === 0 && !failed ? (
        <EmptyLine>No tienes cuentas, tarjetas ni préstamos registrados.</EmptyLine>
      ) : (
        <ul className="divide-y divide-border">
          {lines.map((line) => (
            <li key={line.key} className="py-3 first:pt-0 last:pb-0">
              <Line
                label={line.label}
                value={line.value}
                tone={line.warn ? 'text-amber-700 dark:text-amber-400' : undefined}
              />
              {line.note && <p className="mt-0.5 text-xs text-muted-foreground">{line.note}</p>}
            </li>
          ))}
        </ul>
      )}
      {failed && (
        <div role="alert" className="mt-3 flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-foreground">{failed}</p>
          <button
            type="button"
            onClick={retry}
            className="rounded-lg border px-3 py-1.5 text-sm font-semibold text-foreground hover:bg-muted focus:outline-none focus:ring-2 focus:ring-ring"
          >
            Reintentar
          </button>
        </div>
      )}
    </Card>
  );
}

function Line({ label, value, tone }: { label: string; value: string; tone?: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3 text-sm">
      <span className={tone ?? 'text-foreground'}>{label}</span>
      <span className={`whitespace-nowrap font-semibold tabular-nums ${tone ?? 'text-foreground'}`}>
        {value}
      </span>
    </div>
  );
}

function EmptyLine({ children }: { children: ReactNode }) {
  return <p className="rounded-lg bg-muted/40 p-3 text-sm text-muted-foreground">{children}</p>;
}

function EmptyCard({ children }: { children: ReactNode }) {
  return <Card className="p-6 text-center text-sm text-muted-foreground">{children}</Card>;
}
