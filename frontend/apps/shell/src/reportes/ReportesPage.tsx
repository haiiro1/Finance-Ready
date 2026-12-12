import { useEffect, useRef, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent, ReactNode } from 'react';
import type {
  CurrencyCode,
  FinancialCategory,
  FinancialSummaryGroup,
  ObservedReport,
  ReportInstallmentStatus,
} from '@finance-ready/shared-types';
import { Card } from '@finance-ready/ui-kit';
import { useAuth } from '../auth/useAuth';
import { ExpenseCategories, MonthlyEvolution } from '../finanzas/AnalysisCards';
import { listAllCategories } from '../transactions/categoriesApi';
import { formatMoney } from '../transactions/money';
import type { TransactionsApiError } from '../transactions/transactionsApi';
import { ProjectionsPanel } from './ProjectionsPanel';
import { getObservedReport } from './reportsApi';
import { formatDay, localToday, presetPeriod } from './reportPeriods';
import type { Period, PeriodPreset } from './reportPeriods';

type TabId = 'overview' | 'flow' | 'obligations' | 'projections';

const TABS: Array<{ id: TabId; label: string }> = [
  { id: 'overview', label: 'Resumen' },
  { id: 'flow', label: 'Flujo mensual' },
  { id: 'obligations', label: 'Obligaciones' },
  { id: 'projections', label: 'Proyecciones' },
];

const PRESETS: Array<{ id: PeriodPreset; label: string }> = [
  { id: 'month', label: 'Este mes' },
  { id: 'previous', label: 'Mes anterior' },
  { id: 'quarter', label: 'Últimos 3 meses' },
  { id: 'year', label: 'Este año' },
  { id: 'custom', label: 'Personalizado' },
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
  const { token, logout } = useAuth();
  const [today] = useState(localToday);
  const [preset, setPreset] = useState<PeriodPreset>('month');
  const [period, setPeriod] = useState<Period>(() => presetPeriod('month', localToday()));
  const [draft, setDraft] = useState<Period>(period);
  const [currency, setCurrency] = useState<CurrencyCode | 'all'>('all');
  const [tab, setTab] = useState<TabId>('overview');
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<ReportState | null>(null);
  const [categories, setCategories] = useState<FinancialCategory[]>([]);
  const requestKey = `${period.from}:${period.to}:${attempt}`;
  const loading = state?.key !== requestKey;

  useEffect(() => {
    if (!token) return;
    let active = true;
    const key = `${period.from}:${period.to}:${attempt}`;
    getObservedReport(token, period)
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
  }, [token, period, attempt, logout]);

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
  const visible = currency === 'all' ? currencies : currencies.filter((code) => code === currency);
  const retry = () => setAttempt((value) => value + 1);

  const choosePreset = (value: PeriodPreset) => {
    setPreset(value);
    if (value === 'custom') return;
    const next = presetPeriod(value, today);
    setDraft(next);
    setPeriod(next);
  };

  return (
    <div className="flex flex-col gap-6" aria-busy={loading}>
      <header className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div className="max-w-xl">
          <h2 className="text-2xl font-bold text-foreground">Reportes</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Cuánto entró, cuánto gastaste y lo que tienes comprometido.
          </p>
        </div>
        <div className="flex flex-wrap items-end gap-2">
          <label className="flex flex-col gap-1 text-xs font-bold text-foreground">
            Período
            <select
              value={preset}
              onChange={(event) => choosePreset(event.target.value as PeriodPreset)}
              className="h-9 rounded-lg border bg-secondary px-2.5 text-sm font-normal text-foreground focus:outline-none focus:ring-2 focus:ring-ring"
            >
              {PRESETS.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.label}
                </option>
              ))}
            </select>
          </label>
          {preset === 'custom' && (
            <form
              className="flex items-end gap-1.5"
              onSubmit={(event) => {
                event.preventDefault();
                setPeriod(draft);
              }}
            >
              <label className="flex flex-col gap-1 text-xs font-bold text-foreground">
                Desde
                <input
                  type="date"
                  required
                  value={draft.from}
                  max={today}
                  onChange={(event) => setDraft({ ...draft, from: event.target.value })}
                  className="h-9 rounded-lg border bg-secondary px-2.5 text-sm font-normal text-foreground focus:outline-none focus:ring-2 focus:ring-ring"
                />
              </label>
              <label className="flex flex-col gap-1 text-xs font-bold text-foreground">
                Hasta
                <input
                  type="date"
                  required
                  value={draft.to}
                  min={draft.from}
                  onChange={(event) => setDraft({ ...draft, to: event.target.value })}
                  className="h-9 rounded-lg border bg-secondary px-2.5 text-sm font-normal text-foreground focus:outline-none focus:ring-2 focus:ring-ring"
                />
              </label>
              <button
                type="submit"
                className="h-9 rounded-lg bg-primary px-3 text-sm font-semibold text-primary-foreground focus:outline-none focus:ring-2 focus:ring-ring"
              >
                Ver
              </button>
            </form>
          )}
          {currencies.length > 1 && (
            <label className="flex flex-col gap-1 text-xs font-bold text-foreground">
              Moneda
              <select
                value={currency}
                onChange={(event) => setCurrency(event.target.value as CurrencyCode | 'all')}
                className="h-9 rounded-lg border bg-secondary px-2.5 text-sm font-normal text-foreground focus:outline-none focus:ring-2 focus:ring-ring"
              >
                <option value="all">Todas, por separado</option>
                {currencies.map((code) => (
                  <option key={code} value={code}>
                    {code}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
      </header>

      {report && <PeriodNote report={report} />}

      <TabList active={tab} onChange={setTab} />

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
          <TabPanel id="overview" active={tab}>
            <OverviewPanel
              report={report}
              currencies={visible}
              categories={categories}
              retry={retry}
            />
          </TabPanel>
          <TabPanel id="flow" active={tab}>
            <BlockGuard error={report.errors.activity} retry={retry}>
              <MonthlyEvolution
                items={(report.activity?.monthly ?? []).filter((item) =>
                  visible.includes(item.currency),
                )}
              />
            </BlockGuard>
          </TabPanel>
          <TabPanel id="obligations" active={tab}>
            <ObligationsPanel report={report} currencies={visible} retry={retry} />
          </TabPanel>
        </>
      )}
      <TabPanel id="projections" active={tab}>
        {tab === 'projections' && token && (
          <ProjectionsPanel token={token} currency={currency} onUnauthorized={logout} />
        )}
      </TabPanel>
    </div>
  );
}

function PeriodNote({ report }: { report: ObservedReport }) {
  return (
    <p className="text-sm text-muted-foreground">
      Del {formatDay(report.from_date)} al {formatDay(report.to_date)}.{' '}
      {report.is_partial
        ? `El período sigue en curso: los datos llegan hasta el ${formatDay(report.cutoff_on)} y se comparan con el mismo tramo del período anterior, del ${formatDay(report.comparison_from)} al ${formatDay(report.comparison_to)}.`
        : `Se compara con el período anterior, del ${formatDay(report.comparison_from)} al ${formatDay(report.comparison_to)}.`}{' '}
      Cada moneda va por separado, sin conversión.
    </p>
  );
}

function TabList({ active, onChange }: { active: TabId; onChange: (id: TabId) => void }) {
  const refs = useRef<Array<HTMLButtonElement | null>>([]);
  const onKeyDown = (event: ReactKeyboardEvent, index: number) => {
    const offset = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
    if (!offset) return;
    event.preventDefault();
    const next = (index + offset + TABS.length) % TABS.length;
    onChange(TABS[next].id);
    refs.current[next]?.focus();
  };
  return (
    <div
      role="tablist"
      aria-label="Secciones del reporte"
      className="flex gap-1 overflow-x-auto overflow-y-hidden border-b"
    >
      {TABS.map((item, index) => (
        <button
          key={item.id}
          ref={(element) => {
            refs.current[index] = element;
          }}
          id={`tab-${item.id}`}
          type="button"
          role="tab"
          aria-selected={active === item.id}
          aria-controls={`panel-${item.id}`}
          tabIndex={active === item.id ? 0 : -1}
          onClick={() => onChange(item.id)}
          onKeyDown={(event) => onKeyDown(event, index)}
          className={`-mb-px whitespace-nowrap border-b-2 px-3 py-2 text-sm font-semibold focus:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
            active === item.id
              ? 'border-primary text-foreground'
              : 'border-transparent text-muted-foreground hover:text-foreground'
          }`}
        >
          {item.label}
        </button>
      ))}
    </div>
  );
}

function TabPanel({ id, active, children }: { id: TabId; active: TabId; children: ReactNode }) {
  return (
    <div id={`panel-${id}`} role="tabpanel" aria-labelledby={`tab-${id}`} hidden={active !== id}>
      {children}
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
            gastos en Finanzas aparecerán aquí.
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
      <div className="flex items-baseline justify-between gap-3">
        <h3 className="text-sm text-muted-foreground">En {currency}</h3>
        <span className="text-xs text-muted-foreground">
          {group.event_count === 1 ? '1 movimiento' : `${group.event_count} movimientos`}
        </span>
      </div>
      {group.event_count === 0 ? (
        <p className="mt-2 text-sm text-muted-foreground">
          Sin movimientos registrados en este período. Que no haya registros no significa que no
          hubo actividad.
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
                      {comparisonError
                        ? 'antes: no disponible'
                        : before
                          ? `antes: ${money(before[row.field])}`
                          : 'antes: sin registros'}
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
          <details className="mt-4 border-t border-border pt-3 text-sm">
            <summary className="cursor-pointer font-semibold text-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-ring">
              Movimiento en tus cuentas
            </summary>
            <dl className="mt-2 flex flex-col gap-1.5">
              <div className="flex justify-between gap-3">
                <dt className="text-muted-foreground">Entró a tus cuentas</dt>
                <dd className="font-semibold tabular-nums text-foreground">
                  {money(group.cash_inflow)}
                </dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-muted-foreground">Salió de tus cuentas</dt>
                <dd className="font-semibold tabular-nums text-foreground">
                  {money(group.cash_outflow)}
                </dd>
              </div>
            </dl>
            <p className="mt-2 text-xs text-muted-foreground">
              No siempre coincide con lo gastado: una compra con tarjeta es gasto el día que la
              haces, pero sale de tu cuenta cuando pagas la tarjeta.
            </p>
          </details>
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
  const positions = (report.positions ?? []).filter((item) => currencies.includes(item.currency));
  const cards = (report.cards ?? []).filter((item) => currencies.includes(item.currency));
  const loans = (report.loans ?? []).filter((item) => currencies.includes(item.currency));
  const installments = (report.installments ?? []).filter((item) =>
    currencies.includes(item.currency),
  );
  const cutoff = formatDay(report.cutoff_on);
  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
      <BlockGuard error={report.errors.positions} retry={retry}>
        <ListCard title="Saldo en cuentas" subtitle={`Posición al ${cutoff}.`}>
          {positions.length === 0 ? (
            <EmptyLine>No tienes cuentas activas.</EmptyLine>
          ) : (
            positions.map((item) => (
              <Line
                key={item.currency}
                label={`${item.currency}, ${item.account_count === 1 ? '1 cuenta' : `${item.account_count} cuentas`}`}
                value={formatMoney(item.position, item.currency)}
              />
            ))
          )}
        </ListCard>
      </BlockGuard>
      <BlockGuard error={report.errors.cards} retry={retry}>
        <ListCard title="Deuda de tarjetas" subtitle={`Lo que debes al ${cutoff}.`}>
          {cards.length === 0 ? (
            <EmptyLine>No tienes tarjetas de crédito activas.</EmptyLine>
          ) : (
            cards.map((item) => (
              <div key={item.currency}>
                <Line
                  label={`${item.currency}, ${item.book_count === 1 ? '1 tarjeta' : `${item.book_count} tarjetas`}`}
                  value={formatMoney(item.obligation, item.currency)}
                />
                {item.next_due_on && item.next_due_obligation && (
                  <p className="text-xs text-muted-foreground">
                    Próximo vencimiento el {formatDay(item.next_due_on)}:{' '}
                    {formatMoney(item.next_due_obligation, item.currency)}
                  </p>
                )}
                {/[1-9]/.test(item.credit_balance) && (
                  <p className="text-xs text-muted-foreground">
                    Saldo a favor: {formatMoney(item.credit_balance, item.currency)}
                  </p>
                )}
              </div>
            ))
          )}
        </ListCard>
      </BlockGuard>
      <BlockGuard error={report.errors.loans} retry={retry}>
        <ListCard title="Capital de préstamos" subtitle={`Capital pendiente al ${cutoff}.`}>
          {loans.length === 0 ? (
            <EmptyLine>No tienes préstamos activos.</EmptyLine>
          ) : (
            loans.map((item) => (
              <div key={item.currency} className="space-y-1">
                <Line
                  label={`Debes en ${item.currency}`}
                  value={formatMoney(item.payable_principal, item.currency)}
                />
                <Line
                  label={`Te deben en ${item.currency}`}
                  value={formatMoney(item.receivable_principal, item.currency)}
                />
              </div>
            ))
          )}
        </ListCard>
      </BlockGuard>
      <BlockGuard error={report.errors.installments} retry={retry}>
        <ListCard
          title="Cuotas de préstamos"
          subtitle={`Vencidas al ${cutoff} y las de los 30 días siguientes.`}
        >
          {installments.length === 0 ? (
            <EmptyLine>No hay cuotas vencidas ni por vencer en los próximos 30 días.</EmptyLine>
          ) : (
            installments.map((item) => (
              <InstallmentLines key={`${item.currency}-${item.direction}`} item={item} />
            ))
          )}
        </ListCard>
      </BlockGuard>
    </div>
  );
}

function InstallmentLines({ item }: { item: ReportInstallmentStatus }) {
  const who = item.direction === 'borrowed' ? 'Que debes pagar' : 'Que te deben pagar';
  return (
    <div className="space-y-1">
      <p className="text-xs font-bold text-foreground">
        {who}, {item.currency}
      </p>
      {item.overdue_count > 0 && (
        <Line
          label={`${item.overdue_count === 1 ? '1 vencida' : `${item.overdue_count} vencidas`}`}
          value={formatMoney(item.overdue_amount, item.currency)}
          tone="text-amber-700 dark:text-amber-400"
        />
      )}
      {item.upcoming_count > 0 && (
        <Line
          label={`${item.upcoming_count === 1 ? '1 por vencer' : `${item.upcoming_count} por vencer`}`}
          value={formatMoney(item.upcoming_amount, item.currency)}
        />
      )}
    </div>
  );
}

function ListCard({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle: string;
  children: ReactNode;
}) {
  return (
    <Card className="p-4 sm:p-5">
      <h3 className="text-sm font-bold text-foreground">{title}</h3>
      <p className="mt-1 text-xs text-muted-foreground">{subtitle}</p>
      <div className="mt-4 space-y-3">{children}</div>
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
