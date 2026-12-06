import { useEffect, useRef, useState, type ReactNode, type SVGProps } from 'react';
import { Link } from 'react-router-dom';
import type { CurrencyCode, DashboardNextInstallment, FinancialDashboard } from '@finance-ready/shared-types';
import { Card } from '@finance-ready/ui-kit';
import { useAuth } from '../auth/useAuth';
import { usePageTitle } from '../landing/usePageTitle';
import { formatMoney } from '../transactions/money';
import { DashboardApiError, getDashboard } from './dashboardApi';

export function DashboardPage() {
  const { user, token } = useAuth();
  usePageTitle('Dashboard • Finance Ready');
  if (!user || !token) return <p role="alert">Inicia sesión para consultar tu resumen.</p>;
  return <DashboardWorkspace key={user.id} token={token}
    name={user.full_name ?? user.email.split('@')[0] ?? 'usuario'} />;
}

function DashboardWorkspace({ token, name }: { token: string; name: string }) {
  const { logout } = useAuth();
  const [data, setData] = useState<FinancialDashboard | null>(null);
  const [error, setError] = useState<DashboardApiError | null>(null);
  const [loading, setLoading] = useState(true);
  const [attempt, setAttempt] = useState(0);
  const tokenRef = useRef(token);
  useEffect(() => { tokenRef.current = token; }, [token]);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setData(null);
    setError(null);
    getDashboard(tokenRef.current, controller.signal)
      .then((response) => { if (!controller.signal.aborted) setData(response); })
      .catch((failure: unknown) => {
        if (!controller.signal.aborted) setError(failure instanceof DashboardApiError
          ? failure : new DashboardApiError('No se pudo cargar el resumen.', null));
      })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [attempt]);

  const retry = () => setAttempt((value) => value + 1);
  return (
    <div className="flex flex-col gap-6" aria-busy={loading}>
      <header className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <h2 className="text-2xl font-bold text-foreground">Hola, {name}</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            {data
              ? <>Período <time dateTime={data.from_date}>{formatDate(data.from_date)}</time> – <time dateTime={data.to_date}>{formatDate(data.to_date)}</time> · corte <time dateTime={data.cutoff_on}>{formatDate(data.cutoff_on)}</time></>
              : 'Resumen de tus datos financieros registrados.'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <ActionLink to="/bancos-tarjetas">Productos</ActionLink>
          <ActionLink to="/prestamos-deudas">Crear obligación</ActionLink>
          <ActionLink to="/finanzas" primary>Registrar movimiento</ActionLink>
          <button type="button" disabled={loading} onClick={retry} aria-label="Actualizar resumen" title="Actualizar resumen"
            className="flex h-9 w-9 items-center justify-center rounded-lg border text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50">
            <RefreshIcon className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </header>

      {loading ? <DashboardSkeleton /> : null}

      {error ? (
        <Card className="flex flex-col gap-3 p-5 sm:flex-row sm:items-center sm:justify-between">
          <p role="alert" className="text-sm">{error.message}</p>
          <div className="flex gap-2">
            <button type="button" onClick={retry} className="h-9 rounded-lg border px-3 text-sm font-semibold hover:bg-muted">Reintentar</button>
            {error.status === 401 ? <button type="button" onClick={logout} className="h-9 rounded-lg bg-primary px-3 text-sm font-semibold text-primary-foreground">Iniciar sesión</button> : null}
          </div>
        </Card>
      ) : null}

      {data ? <DashboardContent data={data} onRetry={retry} /> : null}
    </div>
  );
}


function DashboardContent({ data, onRetry }: { data: FinancialDashboard; onRetry: () => void }) {
  const money = (amount: string, currency: CurrencyCode) => formatMoney(amount, currency, data.locale);
  const accounts = [...(data.accounts ?? [])].sort((a, b) =>
    Number(b.currency === data.default_currency) - Number(a.currency === data.default_currency));
  const [mainAccount, ...otherAccounts] = accounts;
  const activityGroups = data.activity?.groups.filter((row) => row.event_count > 0) ?? [];
  const dues = collectDues(data);
  const overdueCount = dues.filter((due) => due.overdue).length;

  return (
    <>
      {Object.keys(data.errors).length > 0 ? (
        <p role="alert" className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs font-semibold text-amber-800 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-300">
          Resumen parcial: los bloques con error no tienen datos confirmados. Reintentar reemplaza todo el resumen para mantener el mismo corte.
        </p>
      ) : null}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card className="flex flex-col gap-4 p-5 lg:p-6">
          <PanelHeader title="Posición en cuentas" to="/bancos-tarjetas" link="Ver cuentas" />
          {data.errors.accounts ? <BlockError message={data.errors.accounts} onRetry={onRetry} />
            : mainAccount ? (
              <>
                <div>
                  <p className={`text-4xl font-bold tabular-nums tracking-tight ${toneClass(signTone(mainAccount.position)) || 'text-foreground'}`}>
                    {money(mainAccount.position, mainAccount.currency)}
                  </p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {mainAccount.account_count} {mainAccount.account_count === 1 ? 'cuenta' : 'cuentas'} {mainAccount.currency} · al corte {formatDate(data.cutoff_on)}
                  </p>
                </div>
                {otherAccounts.length ? (
                  <div className="flex flex-wrap gap-2">
                    {otherAccounts.map((row) => (
                      <span key={row.currency} className="rounded-full bg-muted/60 px-2.5 py-1 text-xs font-semibold tabular-nums text-foreground">
                        {money(row.position, row.currency)} · {row.account_count} {row.account_count === 1 ? 'cuenta' : 'cuentas'}
                      </span>
                    ))}
                  </div>
                ) : null}
              </>
            ) : <EmptyLink to="/bancos-tarjetas">No hay cuentas activas al corte. Administrar cuentas.</EmptyLink>}
        </Card>

        <Card className="flex flex-col gap-4 p-5 lg:p-6">
          <PanelHeader title="Resultado del período" to="/finanzas" link="Ver movimientos" />
          {data.errors.activity ? <BlockError message={data.errors.activity} onRetry={onRetry} />
            : activityGroups.length ? activityGroups.map((row) => {
              const scale = Math.max(Math.abs(Number(row.income)), Math.abs(Number(row.expense))) || 1;
              return (
                <div key={row.currency} className="flex flex-col gap-3">
                  <div className="flex items-baseline justify-between gap-3">
                    <span className="text-xs font-semibold text-muted-foreground">Resultado neto{activityGroups.length > 1 ? ` · ${row.currency}` : ''}</span>
                    <span className={`text-2xl font-bold tabular-nums ${toneClass(signTone(row.result_net)) || 'text-emerald-700 dark:text-emerald-400'}`}>
                      {money(row.result_net, row.currency)}
                    </span>
                  </div>
                  <Bar label="Ingresos" value={money(row.income, row.currency)} percent={Math.abs(Number(row.income)) / scale * 100} className="bg-primary" />
                  <Bar label="Gastos" value={money(row.expense, row.currency)} percent={Math.abs(Number(row.expense)) / scale * 100} className="bg-slate-400 dark:bg-slate-500" />
                  <dl className="grid grid-cols-3 gap-2 border-t pt-3 text-xs">
                    <Stat label="Entradas de caja" value={money(row.cash_inflow, row.currency)} />
                    <Stat label="Salidas de caja" value={money(row.cash_outflow, row.currency)} />
                    <Stat label="Variación de caja" value={money(row.cash_variation, row.currency)} className={toneClass(signTone(row.cash_variation))} />
                  </dl>
                </div>
              );
            }) : <EmptyLink to="/finanzas">No hay movimientos registrados en este período. Ir a Finanzas.</EmptyLink>}
        </Card>
      </div>

      <Card className="p-4 lg:p-5">
        <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
          <SectionTitle>Próximos vencimientos</SectionTitle>
          {dues.length ? (
            <span className="text-xs text-muted-foreground">
              {dues.length} {dues.length === 1 ? 'pago' : 'pagos'}{overdueCount ? ` · ${overdueCount} ${overdueCount === 1 ? 'vencido' : 'vencidos'}` : ''}
            </span>
          ) : null}
        </div>
        {data.errors.cards || data.errors.loans ? (
          <p className="mb-3 text-xs text-muted-foreground">Faltan datos de {[data.errors.cards && 'tarjetas', data.errors.loans && 'préstamos'].filter(Boolean).join(' y ')}.</p>
        ) : null}
        {dues.length ? (
          <ul className="flex gap-2.5 overflow-x-auto pb-1" aria-label="Próximos vencimientos ordenados por fecha">
            {dues.map((due) => {
              const tone = dueTone(due, data.cutoff_on);
              return (
                <li key={due.key} className="flex-none">
                  <Link to={due.to} className={`flex w-52 flex-col gap-1.5 rounded-lg border p-3.5 no-underline transition-colors hover:border-primary/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${dueStyles[tone].card}`}>
                    <span className={`text-[11px] font-bold uppercase tracking-[.04em] ${dueStyles[tone].label}`}>
                      {dueLabel(tone, due, data.cutoff_on)} · <time dateTime={due.on}>{formatDate(due.on)}</time>
                    </span>
                    <span className="truncate text-sm font-semibold text-foreground">{due.title}</span>
                    <span className="text-xs text-muted-foreground">{due.context}</span>
                    <span className={`text-base font-bold tabular-nums ${tone === 'overdue' ? dueStyles.overdue.label : 'text-foreground'}`}>
                      {money(due.amount, due.currency)}
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        ) : <p className="text-sm text-muted-foreground">No hay cuotas ni ciclos de tarjeta pendientes.</p>}
      </Card>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card className="flex flex-col gap-3 p-4 lg:p-5">
          <PanelHeader title="Tarjetas de crédito" to="/bancos-tarjetas" link="Administrar" />
          {data.errors.cards ? <BlockError message={data.errors.cards} onRetry={onRetry} />
            : data.cards?.length ? (
              <dl className="flex flex-col gap-2.5 text-sm">
                {data.cards.map((row) => (
                  <div key={row.currency} className="flex flex-col gap-2.5">
                    <Row label={`Deuda registrada ${row.currency}`} value={money(row.obligation, row.currency)} strong />
                    {isZero(row.credit_balance) ? null
                      : <Row label={`Saldo a favor ${row.currency}`} value={money(row.credit_balance, row.currency)} className="text-emerald-700 dark:text-emerald-400" />}
                  </div>
                ))}
              </dl>
            ) : <EmptyLink to="/bancos-tarjetas">No hay libros de crédito activos. Administrar tarjetas.</EmptyLink>}
          <p className="text-xs text-muted-foreground">Incluye compras en cuotas de ciclos futuros. No estima cupo disponible ni pago mínimo.</p>
        </Card>

        <Card className="flex flex-col gap-3 p-4 lg:p-5">
          <PanelHeader title="Préstamos" to="/prestamos-deudas" link="Administrar" />
          {data.errors.loans ? <BlockError message={data.errors.loans} onRetry={onRetry} />
            : data.loans?.length ? (
              <dl className="flex flex-col gap-2.5 text-sm">
                {data.loans.map((row) => (
                  <div key={row.currency} className="flex flex-col gap-2.5">
                    <Row label={`Capital por pagar ${row.currency}`} value={money(row.payable_principal, row.currency)} strong />
                    <Row label={`Capital por cobrar ${row.currency}`} value={money(row.receivable_principal, row.currency)} strong />
                  </div>
                ))}
              </dl>
            ) : <EmptyLink to="/prestamos-deudas">No hay préstamos activos o pagados. Crear una obligación.</EmptyLink>}
          <p className="text-xs text-muted-foreground">La cuota puede incluir costos; no equivale al capital pendiente.</p>
        </Card>
      </div>

      <details className="rounded-lg border bg-card px-4 py-3 text-xs text-muted-foreground">
        <summary className="cursor-pointer select-none font-semibold text-foreground/80">Cómo se calcula este resumen</summary>
        <ul className="mt-2 flex list-disc flex-col gap-1 pl-4">
          <li>Posiciones y obligaciones de productos no archivados al corte {data.cutoff_on} ({data.timezone}). Generado {data.generated_at}.</li>
          <li>Resultado y flujo incluyen el libro del período. Las monedas se mantienen separadas, sin conversión.</li>
          <li>Deuda en tarjetas: obligaciones positivas registradas, sin compensar otras tarjetas.</li>
          <li>Cuotas según los calendarios actuales persistidos.</li>
        </ul>
      </details>
    </>
  );
}

type DueKind = 'card' | 'payable' | 'receivable';
type Due = { key: string; kind: DueKind; title: string; context: string; on: string; overdue: boolean; amount: string; currency: CurrencyCode; to: string };
type DueTone = 'overdue' | 'soon' | 'receivable' | 'neutral';

const dueStyles: Record<DueTone, { card: string; label: string }> = {
  overdue: { card: 'border-rose-200 bg-rose-50 dark:border-rose-900 dark:bg-rose-950/30', label: 'text-rose-700 dark:text-rose-300' },
  soon: { card: 'border-amber-200 bg-amber-50 dark:border-amber-900 dark:bg-amber-950/30', label: 'text-amber-800 dark:text-amber-300' },
  receivable: { card: 'bg-card', label: 'text-emerald-700 dark:text-emerald-400' },
  neutral: { card: 'bg-card', label: 'text-muted-foreground' },
};

function collectDues(data: FinancialDashboard): Due[] {
  const dues: Due[] = [];
  for (const row of data.cards ?? []) {
    if (row.next_due_on && row.next_due_obligation !== null) {
      dues.push({ key: `card-${row.currency}`, kind: 'card', title: 'Tarjetas de crédito', context: `Pago de ciclo · ${row.currency}`,
        on: row.next_due_on, overdue: row.next_due_on < data.cutoff_on, amount: row.next_due_obligation, currency: row.currency, to: '/bancos-tarjetas' });
    }
  }
  const pushLoan = (item: DashboardNextInstallment | null, currency: CurrencyCode, kind: DueKind, context: string) => {
    if (item) dues.push({ key: `loan-${item.installment_id}`, kind, title: item.loan_name, context: `${context} · ${currency}`,
      on: item.due_on, overdue: item.overdue, amount: item.remaining_amount, currency, to: '/prestamos-deudas' });
  };
  for (const row of data.loans ?? []) {
    pushLoan(row.next_payable, row.currency, 'payable', 'Cuota por pagar');
    pushLoan(row.next_receivable, row.currency, 'receivable', 'Cuota por cobrar');
  }
  return dues.sort((a, b) => a.on.localeCompare(b.on));
}

function dueTone(due: Due, cutoff: string): DueTone {
  if (due.overdue) return 'overdue';
  if (due.kind === 'receivable') return 'receivable';
  return daysBetween(cutoff, due.on) <= 7 ? 'soon' : 'neutral';
}

function dueLabel(tone: DueTone, due: Due, cutoff: string): string {
  if (tone === 'overdue') return 'Vencida';
  if (tone === 'receivable') return 'Por cobrar';
  const days = daysBetween(cutoff, due.on);
  return days === 0 ? 'Hoy' : days === 1 ? 'Mañana' : `En ${days} días`;
}

function daysBetween(from: string, to: string): number {
  const toUtc = (value: string) => { const [y, m, d] = value.split('-').map(Number); return Date.UTC(y ?? 0, (m ?? 1) - 1, d ?? 1); };
  return Math.round((toUtc(to) - toUtc(from)) / 86_400_000);
}

function PanelHeader({ title, to, link }: { title: string; to: string; link: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <SectionTitle>{title}</SectionTitle>
      <Link to={to} className="text-xs font-semibold text-primary hover:underline">{link}</Link>
    </div>
  );
}

function Bar({ label, value, percent, className }: { label: string; value: string; percent: number; className: string }) {
  const width = Math.min(100, Math.max(0, Number.isFinite(percent) ? percent : 0));
  return (
    <div className="text-sm">
      <div className="mb-1 flex justify-between gap-2">
        <span className="text-muted-foreground">{label}</span>
        <span className="font-semibold tabular-nums text-foreground">{value}</span>
      </div>
      <div className="h-2 overflow-hidden rounded-full bg-muted/60" aria-hidden="true">
        <div className={`h-full rounded-full ${className}`} style={{ width: `${width}%` }} />
      </div>
    </div>
  );
}

function Stat({ label, value, className = '' }: { label: string; value: string; className?: string }) {
  return (
    <div className="min-w-0">
      <dt className="truncate text-muted-foreground">{label}</dt>
      <dd className={`truncate font-semibold tabular-nums ${className || 'text-foreground'}`} title={value}>{value}</dd>
    </div>
  );
}

type Tone = 'neutral' | 'negative';

function Row({ label, value, strong, className = '' }: { label: string; value: string; strong?: boolean; className?: string }) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-2">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className={`tabular-nums ${strong ? 'font-bold' : 'font-semibold'} ${className || 'text-foreground'}`}>{value}</dd>
    </div>
  );
}

function SectionTitle({ children }: { children: ReactNode }) {
  return <h3 className="text-xs font-extrabold uppercase tracking-[.04em] text-muted-foreground">{children}</h3>;
}

function BlockError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div className="text-sm">
      <p role="alert" className="text-rose-600 dark:text-rose-400">{message}</p>
      <button type="button" onClick={onRetry} className="mt-1 text-xs font-semibold text-primary hover:underline">Reintentar resumen</button>
    </div>
  );
}

function EmptyLink({ to, children }: { to: string; children: ReactNode }) {
  return <Link to={to} className="text-sm text-muted-foreground underline-offset-2 hover:text-primary hover:underline">{children}</Link>;
}

function ActionLink({ to, primary, children }: { to: string; primary?: boolean; children: ReactNode }) {
  return (
    <Link to={to} className={`flex h-9 items-center rounded-lg px-3 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${primary
      ? 'bg-primary text-primary-foreground hover:bg-primary/90' : 'border text-foreground hover:bg-muted'}`}>
      {children}
    </Link>
  );
}

function DashboardSkeleton() {
  return (
    <div role="status" aria-label="Cargando datos confirmados" className="flex flex-col gap-4">
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="h-44 animate-pulse rounded-lg border bg-muted/40" />
        <div className="h-44 animate-pulse rounded-lg border bg-muted/40" />
      </div>
      <div className="h-36 animate-pulse rounded-lg border bg-muted/40" />
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="h-32 animate-pulse rounded-lg border bg-muted/40" />
        <div className="h-32 animate-pulse rounded-lg border bg-muted/40" />
      </div>
    </div>
  );
}

function signTone(amount: string): Tone {
  return amount.trim().startsWith('-') ? 'negative' : 'neutral';
}

function toneClass(tone: Tone): string {
  return tone === 'negative' ? 'text-rose-600 dark:text-rose-400' : '';
}

function isZero(amount: string): boolean {
  return !/[1-9]/.test(amount);
}

function formatDate(value: string): string {
  const [year, month, day] = value.split('-');
  if (!year || !month || !day) return value;
  return new Intl.DateTimeFormat('es-CL', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
    .format(new Date(Date.UTC(Number(year), Number(month) - 1, Number(day))))
    .replace('.', '');
}

function RefreshIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...props}>
      <path d="M21 12a9 9 0 1 1-2.64-6.36" />
      <path d="M21 3v6h-6" />
    </svg>
  );
}
