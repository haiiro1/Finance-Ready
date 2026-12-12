import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import type {
  CurrencyCode,
  DashboardNextInstallment,
  FinancialDashboard,
} from '@finance-ready/shared-types';
import { Card } from '@finance-ready/ui-kit';
import { useAuth } from '../auth/useAuth';
import { usePageTitle } from '../landing/usePageTitle';
import { listAllCategories } from '../transactions/categoriesApi';
import { formatMoney } from '../transactions/money';
import { DashboardApiError, getDashboard } from './dashboardApi';

export function DashboardPage() {
  const { user, token } = useAuth();
  usePageTitle('Dashboard • Finance Ready');
  if (!user || !token) return <p role="alert">Inicia sesión para consultar tu resumen.</p>;
  return (
    <DashboardWorkspace
      key={user.id}
      token={token}
      name={user.full_name ?? user.email.split('@')[0] ?? 'usuario'}
    />
  );
}

// Reads as a label, not a value: colored marker (same tones as the due list) plus medium weight.
function BlockTitle({ id, dot, children }: { id: string; dot: string; children: string }) {
  return (
    <h3 id={id} className="flex items-center gap-2 text-sm font-medium text-muted-foreground">
      <span className={`h-2 w-2 shrink-0 rounded-full ${dot}`} aria-hidden="true" />
      {children}
    </h3>
  );
}

function DashboardWorkspace({ token, name }: { token: string; name: string }) {
  const { logout } = useAuth();
  const [data, setData] = useState<FinancialDashboard | null>(null);
  const [error, setError] = useState<DashboardApiError | null>(null);
  const [loading, setLoading] = useState(true);
  const [attempt, setAttempt] = useState(0);
  const tokenRef = useRef(token);
  useEffect(() => {
    tokenRef.current = token;
  }, [token]);

  useEffect(() => {
    const controller = new AbortController();
    getDashboard(tokenRef.current, controller.signal)
      .then((response) => {
        if (!controller.signal.aborted) setData(response);
      })
      .catch((failure: unknown) => {
        if (!controller.signal.aborted)
          setError(
            failure instanceof DashboardApiError
              ? failure
              : new DashboardApiError('No se pudo cargar el resumen.', null),
          );
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [attempt]);

  const retry = () => {
    setLoading(true);
    setData(null);
    setError(null);
    setAttempt((value) => value + 1);
  };
  return (
    <div className="flex flex-col gap-6" aria-busy={loading}>
      <header className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <h2 className="text-2xl font-bold text-foreground">Hola, {name}</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            {data ? (
              <>
                Datos al <time dateTime={data.cutoff_on}>{formatDate(data.cutoff_on)}</time>
              </>
            ) : (
              'Resumen de tus datos financieros.'
            )}
          </p>
        </div>
        <Link
          to="/finanzas"
          className="flex h-11 items-center justify-center rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:h-10"
        >
          Registrar movimiento
        </Link>
      </header>

      {loading ? <DashboardSkeleton /> : null}

      {error ? (
        <Card className="flex flex-col gap-3 p-5 sm:flex-row sm:items-center sm:justify-between">
          <p role="alert" className="text-sm">
            {error.message}
          </p>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={retry}
              className="h-11 rounded-lg border px-3 text-sm font-semibold hover:bg-muted sm:h-9"
            >
              Reintentar
            </button>
            {error.status === 401 ? (
              <button
                type="button"
                onClick={logout}
                className="h-11 rounded-lg sm:h-9 bg-primary px-3 text-sm font-semibold text-primary-foreground"
              >
                Iniciar sesión
              </button>
            ) : null}
          </div>
        </Card>
      ) : null}

      {data ? <DashboardContent data={data} token={token} onRetry={retry} /> : null}
    </div>
  );
}

function DashboardContent({
  data,
  token,
  onRetry,
}: {
  data: FinancialDashboard;
  token: string;
  onRetry: () => void;
}) {
  const money = (amount: string, currency: CurrencyCode) =>
    formatMoney(amount, currency, data.locale);
  const accounts = [...(data.accounts ?? [])].sort(
    (a, b) =>
      Number(b.currency === data.default_currency) - Number(a.currency === data.default_currency),
  );
  const [mainAccount, ...otherAccounts] = accounts;
  const activityGroups = data.activity?.groups.filter((row) => row.event_count > 0) ?? [];
  const dues = collectDues(data).slice(0, 4);
  const currencyLabel = (currency: CurrencyCode) =>
    currency === data.default_currency ? '' : ` ${currency}`;
  const debts = [
    ...(data.cards ?? []).map((row) => ({
      key: `card-${row.currency}`,
      label: `Tarjetas${currencyLabel(row.currency)}`,
      amount: row.obligation,
      currency: row.currency,
    })),
    ...(data.loans ?? []).map((row) => ({
      key: `loan-${row.currency}`,
      label: `Préstamos${currencyLabel(row.currency)}`,
      amount: row.payable_principal,
      currency: row.currency,
    })),
  ].filter((row) => !isZero(row.amount));
  const receivables = (data.loans ?? []).filter((row) => !isZero(row.receivable_principal));
  const debtError = data.errors.cards || data.errors.loans;

  return (
    <>
      {Object.keys(data.errors).length > 0 ? (
        <p
          role="alert"
          className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-2.5 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-200"
        >
          Algunos datos no se pudieron cargar. El resto del resumen está completo.
        </p>
      ) : null}

      <Card className="grid grid-cols-1 divide-y sm:grid-cols-3 sm:divide-x sm:divide-y-0">
        <section aria-labelledby="dash-have" className="flex flex-col gap-1 p-5 lg:p-6">
          <BlockTitle id="dash-have" dot="bg-emerald-600">
            Tienes en tus cuentas
          </BlockTitle>
          {data.errors.accounts ? (
            <BlockError message={data.errors.accounts} onRetry={onRetry} />
          ) : mainAccount ? (
            <>
              <p className="text-3xl font-bold tabular-nums tracking-tight text-foreground lg:text-4xl">
                {money(mainAccount.position, mainAccount.currency)}
              </p>
              {otherAccounts.length ? (
                <p className="text-sm tabular-nums text-muted-foreground">
                  y {otherAccounts.map((row) => money(row.position, row.currency)).join(' y ')}
                </p>
              ) : null}
            </>
          ) : (
            <EmptyLink to="/bancos-tarjetas">Agrega una cuenta para ver tu saldo.</EmptyLink>
          )}
        </section>

        <section aria-labelledby="dash-owe" className="flex flex-col gap-2 p-5 lg:p-6">
          <BlockTitle id="dash-owe" dot="bg-amber-500">
            Lo que debes
          </BlockTitle>
          {debtError ? (
            <BlockError message={debtError} onRetry={onRetry} />
          ) : debts.length ? (
            <dl className="flex flex-col gap-1.5 text-sm">
              {debts.map((row) => (
                <Row key={row.key} label={row.label} value={money(row.amount, row.currency)} />
              ))}
            </dl>
          ) : (
            <EmptyLink to="/prestamos-deudas">No tienes deudas registradas. Agrega una.</EmptyLink>
          )}
        </section>

        <section aria-labelledby="dash-owed" className="flex flex-col gap-2 p-5 lg:p-6">
          <BlockTitle id="dash-owed" dot="bg-teal-600">
            Lo que te deben
          </BlockTitle>
          {data.errors.loans ? (
            <BlockError message={data.errors.loans} onRetry={onRetry} />
          ) : receivables.length ? (
            receivables.map((row) => (
              <p key={row.currency} className="text-xl font-bold tabular-nums text-foreground">
                {money(row.receivable_principal, row.currency)}
              </p>
            ))
          ) : (
            <EmptyLink to="/prestamos-deudas">
              Nadie te debe dinero. Registra un préstamo que hiciste.
            </EmptyLink>
          )}
        </section>
      </Card>

      <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-2">
        <Card className="flex flex-col px-5 pb-2 pt-4 lg:px-6">
          <PanelHeader
            id="dash-dues"
            title="Próximos pagos"
            to="/prestamos-deudas"
            link="Ver deudas"
          />
          {dues.length ? (
            <ul aria-labelledby="dash-dues" className="mt-2">
              {dues.map((due) => {
                const tone = dueTone(due, data.cutoff_on);
                return (
                  <li key={due.key} className="border-t">
                    <Link
                      to={due.to}
                      className="flex items-center justify-between gap-3 rounded-sm py-3.5 text-foreground no-underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <span className="flex min-w-0 flex-col gap-0.5">
                        <span className="truncate text-[15px] font-semibold">{due.title}</span>
                        <span className={`text-[13px] ${dueLabelClass[tone]}`}>
                          {dueLabel(tone, due, data.cutoff_on)}
                        </span>
                      </span>
                      <span
                        className={`shrink-0 text-[15px] font-bold tabular-nums ${tone === 'receivable' ? 'text-teal-700 dark:text-teal-400' : ''}`}
                      >
                        {tone === 'receivable' ? '+ ' : ''}
                        {money(due.amount, due.currency)}
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          ) : (
            <div className="py-2">
              <EmptyLink to="/prestamos-deudas">
                No tienes pagos próximos con fecha. Revisa tus deudas.
              </EmptyLink>
            </div>
          )}
          {debtError ? (
            <p className="pb-2 text-xs text-muted-foreground">
              Puede haber pagos que no se cargaron.
            </p>
          ) : null}
        </Card>

        <div className="flex flex-col gap-5">
          <Card className="flex flex-col gap-4 p-5 lg:p-6">
            <PanelHeader
              title={capitalize(formatMonth(data.from_date))}
              to="/finanzas"
              link="Ver movimientos"
            />
            {data.errors.activity ? (
              <BlockError message={data.errors.activity} onRetry={onRetry} />
            ) : activityGroups.length ? (
              activityGroups.map((row) => {
                const scale =
                  Math.max(Math.abs(Number(row.income)), Math.abs(Number(row.expense))) || 1;
                const negative = row.result_net.trim().startsWith('-');
                const result = money(row.result_net.replace(/^[-+]/, ''), row.currency);
                return (
                  <div key={row.currency} className="flex flex-col gap-3">
                    <p className="text-lg font-semibold text-foreground">
                      {negative
                        ? `Gastaste ${result} más de lo que entró.`
                        : `Te quedan ${result} después de tus gastos.`}
                    </p>
                    <div className="grid grid-cols-[4.5rem_1fr_auto] items-center gap-x-3 gap-y-2.5 text-sm">
                      <Bar
                        label="Entró"
                        value={money(row.income, row.currency)}
                        percent={(Math.abs(Number(row.income)) / scale) * 100}
                        className="bg-emerald-600"
                      />
                      <Bar
                        label="Gastaste"
                        value={money(row.expense, row.currency)}
                        percent={(Math.abs(Number(row.expense)) / scale) * 100}
                        className="bg-slate-500"
                      />
                    </div>
                  </div>
                );
              })
            ) : (
              <EmptyLink to="/finanzas">
                Aún no hay movimientos este mes. Registra el primero.
              </EmptyLink>
            )}
          </Card>

          {data.errors.activity ? null : <SpendingCard data={data} token={token} money={money} />}
        </div>
      </div>
    </>
  );
}

function SpendingCard({
  data,
  token,
  money,
}: {
  data: FinancialDashboard;
  token: string;
  money: (amount: string, currency: CurrencyCode) => string;
}) {
  const [names, setNames] = useState<Map<number, string> | null>(null);
  useEffect(() => {
    let active = true;
    listAllCategories(token)
      .then((items) => {
        if (active) setNames(new Map(items.map((item) => [item.id, item.name])));
      })
      .catch(() => {
        if (active) setNames(new Map());
      });
    return () => {
      active = false;
    };
  }, [token]);

  // Number() only orders and sizes the bars; the amount text always comes from the decimal string.
  const top = (data.activity?.expenses_by_category ?? [])
    .filter((row) => row.currency === data.default_currency && !isZero(row.amount))
    .sort((a, b) => Math.abs(Number(b.amount)) - Math.abs(Number(a.amount)))
    .slice(0, 4);
  const scale = Math.abs(Number(top[0]?.amount ?? 0)) || 1;

  return (
    <Card className="flex flex-col gap-4 p-5 lg:p-6">
      <PanelHeader title="En qué gastaste" to="/finanzas" link="Ver categorías" />
      {top.length ? (
        <ul className="flex flex-col gap-3.5 text-sm">
          {top.map((row) => (
            <li key={row.category_id} className="flex flex-col gap-1.5">
              <div className="flex justify-between gap-3">
                <span className="truncate font-semibold text-foreground">
                  {names ? (names.get(row.category_id) ?? 'Sin categoría') : 'Cargando…'}
                </span>
                <span className="shrink-0 font-bold tabular-nums text-foreground">
                  {money(row.amount.replace(/^-/, ''), row.currency)}
                </span>
              </div>
              <div className="h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden="true">
                <div
                  className="h-full rounded-full bg-slate-500"
                  style={{
                    width: `${Math.min(100, (Math.abs(Number(row.amount)) / scale) * 100)}%`,
                  }}
                />
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <EmptyLink to="/finanzas">Aún no hay gastos este mes. Registra uno.</EmptyLink>
      )}
    </Card>
  );
}

type DueKind = 'card' | 'payable' | 'receivable';
type Due = {
  key: string;
  kind: DueKind;
  title: string;
  on: string;
  overdue: boolean;
  amount: string;
  currency: CurrencyCode;
  to: string;
};
type DueTone = 'overdue' | 'soon' | 'receivable' | 'neutral';

const dueLabelClass: Record<DueTone, string> = {
  overdue: 'font-semibold text-rose-700 dark:text-rose-400',
  soon: 'font-semibold text-amber-800 dark:text-amber-300',
  receivable: 'text-teal-700 dark:text-teal-400',
  neutral: 'text-muted-foreground',
};

function collectDues(data: FinancialDashboard): Due[] {
  const dues: Due[] = [];
  for (const row of data.cards ?? []) {
    if (row.next_due_on && row.next_due_obligation !== null) {
      dues.push({
        key: `card-${row.currency}`,
        kind: 'card',
        title: `Tarjeta de crédito${row.currency === data.default_currency ? '' : ` ${row.currency}`}`,
        on: row.next_due_on,
        overdue: row.next_due_on < data.cutoff_on,
        amount: row.next_due_obligation,
        currency: row.currency,
        to: `/bancos-tarjetas?pagar=${row.currency}`,
      });
    }
  }
  const pushLoan = (
    item: DashboardNextInstallment | null,
    currency: CurrencyCode,
    kind: DueKind,
  ) => {
    if (item)
      dues.push({
        key: `loan-${item.installment_id}`,
        kind,
        title: item.loan_name,
        on: item.due_on,
        overdue: item.overdue,
        amount: item.remaining_amount,
        currency,
        to: '/prestamos-deudas',
      });
  };
  for (const row of data.loans ?? []) {
    pushLoan(row.next_payable, row.currency, 'payable');
    pushLoan(row.next_receivable, row.currency, 'receivable');
  }
  // Overdue first, then by date.
  return dues.sort((a, b) => Number(b.overdue) - Number(a.overdue) || a.on.localeCompare(b.on));
}

function dueTone(due: Due, cutoff: string): DueTone {
  if (due.overdue) return 'overdue';
  if (due.kind === 'receivable') return 'receivable';
  return daysBetween(cutoff, due.on) <= 7 ? 'soon' : 'neutral';
}

function dueLabel(tone: DueTone, due: Due, cutoff: string): string {
  const date = formatShortDate(due.on);
  if (tone === 'overdue') return `Venció el ${date}`;
  if (tone === 'receivable') return `Te paga el ${date}`;
  const days = daysBetween(cutoff, due.on);
  if (days === 0) return 'Hoy';
  if (days === 1) return `Mañana, ${date}`;
  return tone === 'soon' ? `En ${days} días, ${date}` : date;
}

function daysBetween(from: string, to: string): number {
  const toUtc = (value: string) => {
    const [y, m, d] = value.split('-').map(Number);
    return Date.UTC(y ?? 0, (m ?? 1) - 1, d ?? 1);
  };
  return Math.round((toUtc(to) - toUtc(from)) / 86_400_000);
}

function PanelHeader({
  id,
  title,
  to,
  link,
}: {
  id?: string;
  title: string;
  to: string;
  link: string;
}) {
  return (
    <div className="flex items-center justify-between gap-3">
      <h3 id={id} className="text-base font-semibold text-foreground">
        {title}
      </h3>
      <Link
        to={to}
        className="inline-flex min-h-11 items-center text-sm font-semibold text-primary hover:underline"
      >
        {link}
      </Link>
    </div>
  );
}

function Bar({
  label,
  value,
  percent,
  className,
}: {
  label: string;
  value: string;
  percent: number;
  className: string;
}) {
  const width = Math.min(100, Math.max(0, Number.isFinite(percent) ? percent : 0));
  return (
    <>
      <span className="text-muted-foreground">{label}</span>
      <div className="h-2 overflow-hidden rounded-full bg-muted" aria-hidden="true">
        <div className={`h-full rounded-full ${className}`} style={{ width: `${width}%` }} />
      </div>
      <span className="text-right font-semibold tabular-nums text-foreground">{value}</span>
    </>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-2">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="font-bold tabular-nums text-foreground">{value}</dd>
    </div>
  );
}

function BlockError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div className="text-sm">
      <p role="alert" className="text-foreground">
        {message}
      </p>
      <button
        type="button"
        onClick={onRetry}
        className="min-h-11 text-sm font-semibold text-primary hover:underline"
      >
        Reintentar
      </button>
    </div>
  );
}

function EmptyLink({ to, children }: { to: string; children: ReactNode }) {
  return (
    <Link
      to={to}
      className="inline-flex min-h-11 items-center text-sm text-muted-foreground underline-offset-2 hover:text-primary hover:underline"
    >
      {children}
    </Link>
  );
}

function DashboardSkeleton() {
  return (
    <div role="status" aria-label="Cargando datos confirmados" className="flex flex-col gap-5">
      <div className="h-32 animate-pulse rounded-lg border bg-muted/40" />
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <div className="h-64 animate-pulse rounded-lg border bg-muted/40" />
        <div className="h-64 animate-pulse rounded-lg border bg-muted/40" />
      </div>
    </div>
  );
}

function isZero(amount: string): boolean {
  return !/[1-9]/.test(amount);
}

function capitalize(value: string): string {
  return value.charAt(0).toUpperCase() + value.slice(1);
}

function toUtcDate(value: string): Date | null {
  const [year, month, day] = value.split('-');
  if (!year || !month || !day) return null;
  return new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
}

function formatDate(value: string): string {
  const date = toUtcDate(value);
  return date
    ? new Intl.DateTimeFormat('es-CL', { day: 'numeric', month: 'long', timeZone: 'UTC' }).format(
        date,
      )
    : value;
}

function formatShortDate(value: string): string {
  const date = toUtcDate(value);
  return date
    ? new Intl.DateTimeFormat('es-CL', { day: 'numeric', month: 'short', timeZone: 'UTC' })
        .format(date)
        .replace('.', '')
    : value;
}

function formatMonth(value: string): string {
  const date = toUtcDate(value);
  return date
    ? new Intl.DateTimeFormat('es-CL', { month: 'long', timeZone: 'UTC' }).format(date)
    : value;
}
