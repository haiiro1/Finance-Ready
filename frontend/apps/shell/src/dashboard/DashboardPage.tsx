import { useEffect, useRef, useState, type ReactNode } from 'react';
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
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold">Hola, {name}</h2>
          <p className="mt-1 text-sm text-muted-foreground">Resumen de tus datos financieros registrados.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link className="rounded-lg border px-3 py-2 text-sm font-semibold" to="/finanzas">Registrar ingreso o gasto</Link>
          <Link className="rounded-lg border px-3 py-2 text-sm font-semibold" to="/bancos-tarjetas">Administrar productos</Link>
          <Link className="rounded-lg bg-primary px-3 py-2 text-sm font-semibold text-primary-foreground" to="/prestamos-deudas">Crear obligación</Link>
          <button type="button" disabled={loading} onClick={retry} className="rounded-lg border px-3 py-2 text-sm disabled:opacity-50">Actualizar resumen</button>
        </div>
      </header>
      {loading ? <p role="status">Cargando datos confirmados...</p> : null}
      {error ? (
        <Card className="p-4">
          <p role="alert">{error.message}</p>
          <button type="button" onClick={retry} className="mt-3 rounded-lg border px-3 py-2 text-sm">Reintentar</button>
          {error.status === 401 ? <button type="button" onClick={logout} className="ml-3 rounded-lg border px-3 py-2 text-sm">Iniciar sesión</button> : null}
        </Card>
      ) : null}
      {data ? (
        <>
          <div className="rounded-lg border bg-muted/30 p-3 text-sm">
            <p>Período: <time dateTime={data.from_date}>{data.from_date}</time> a <time dateTime={data.to_date}>{data.to_date}</time> · Zona: {data.timezone}</p>
            <p>Corte de posiciones: {data.cutoff_on}. Generado: {data.generated_at}.</p>
            <p className="text-xs text-muted-foreground">Posiciones y obligaciones de productos no archivados. El resultado y flujo incluyen el libro del período. Las monedas se mantienen separadas, sin conversión.</p>
          </div>
          {Object.keys(data.errors).length > 0 ? (
            <p role="alert" className="rounded-lg border border-amber-500/40 p-3 text-sm">
              Resumen parcial: los bloques con error no tienen datos confirmados. Reintentar reemplaza todo el resumen para mantener el mismo corte.
            </p>
          ) : null}
          <div className="grid gap-4 lg:grid-cols-2">
            <Block title="Posición de cuentas" error={data.errors.accounts} onRetry={retry}>
              {data.accounts?.length ? data.accounts.map((row) => (
                <div key={row.currency} className="border-b py-3 last:border-0">
                  <p className="font-semibold">{row.currency}: {formatMoney(row.position, row.currency, data.locale)}</p>
                  <p className="text-xs text-muted-foreground">{row.account_count} cuentas · apertura más movimientos hasta el corte</p>
                </div>
              )) : <Empty to="/bancos-tarjetas">No hay cuentas activas al corte. Administrar cuentas.</Empty>}
            </Block>
            <Block title="Resultado y flujo del período" error={data.errors.activity} onRetry={retry}>
              {data.activity?.groups.some((row) => row.event_count > 0) ? data.activity.groups.map((row) => (
                <div key={row.currency} className="border-b py-3 last:border-0">
                  <h4 className="font-semibold">{row.currency}</h4>
                  <dl className="mt-2 grid gap-1 text-sm">
                    <Amount label="Ingresos adquiridos" amount={row.income} currency={row.currency} locale={data.locale} />
                    <Amount label="Gastos adquiridos" amount={row.expense} currency={row.currency} locale={data.locale} />
                    <Amount label="Resultado neto" amount={row.result_net} currency={row.currency} locale={data.locale} />
                    <Amount label="Entradas de caja" amount={row.cash_inflow} currency={row.currency} locale={data.locale} />
                    <Amount label="Salidas de caja" amount={row.cash_outflow} currency={row.currency} locale={data.locale} />
                    <Amount label="Variación de caja" amount={row.cash_variation} currency={row.currency} locale={data.locale} />
                  </dl>
                </div>
              )) : <Empty to="/finanzas">No hay movimientos registrados en este período. Ir a Finanzas.</Empty>}
            </Block>
            <Block title="Obligaciones de tarjetas de crédito" error={data.errors.cards} onRetry={retry}>
              {data.cards?.length ? data.cards.map((row) => (
                <div key={row.currency} className="border-b py-3 last:border-0">
                  <p className="font-semibold">{row.currency}: {formatMoney(row.obligation, row.currency, data.locale)}</p>
                  <p className="text-xs text-muted-foreground">{row.book_count} libros · obligaciones positivas registradas, sin compensar otras tarjetas</p>
                  <p className="text-sm">Saldos a favor separados: {formatMoney(row.credit_balance, row.currency, data.locale)}</p>
                  {row.next_due_on && row.next_due_obligation !== null ? (
                    <p className="mt-2 text-sm">{row.next_due_on < data.cutoff_on ? 'Vencimiento pendiente atrasado' : 'Próximo vencimiento pendiente'}: {row.next_due_on} · {formatMoney(row.next_due_obligation, row.currency, data.locale)}</p>
                  ) : <p className="mt-2 text-sm">Sin ciclos con obligación positiva pendiente.</p>}
                </div>
              )) : <Empty to="/bancos-tarjetas">No hay libros de crédito activos. Administrar tarjetas.</Empty>}
              <p className="mt-3 text-xs text-muted-foreground">Incluye el total registrado de compras en cuotas, también en ciclos futuros. No estima cupo disponible ni pago mínimo.</p>
            </Block>
            <Block title="Préstamos: capital y próximas cuotas" error={data.errors.loans} onRetry={retry}>
              {data.loans?.length ? data.loans.map((row) => (
                <div key={row.currency} className="border-b py-3 last:border-0">
                  <h4 className="font-semibold">{row.currency}</h4>
                  <dl className="mt-2 grid gap-1 text-sm">
                    <Amount label="Capital por pagar" amount={row.payable_principal} currency={row.currency} locale={data.locale} />
                    <Amount label="Capital por cobrar" amount={row.receivable_principal} currency={row.currency} locale={data.locale} />
                  </dl>
                  <NextInstallment title="Próxima cuota por pagar" item={row.next_payable} currency={row.currency} locale={data.locale} />
                  <NextInstallment title="Próxima cuota por cobrar" item={row.next_receivable} currency={row.currency} locale={data.locale} />
                </div>
              )) : <Empty to="/prestamos-deudas">No hay préstamos activos o pagados. Crear una obligación.</Empty>}
              <p className="mt-3 text-xs text-muted-foreground">Cuotas según los calendarios actuales persistidos. La cuota puede incluir costos; no equivale al capital pendiente.</p>
            </Block>
          </div>
        </>
      ) : null}
    </div>
  );
}

function Block({ title, error, onRetry, children }: {
  title: string; error?: string; onRetry: () => void; children: ReactNode;
}) {
  return (
    <Card className="p-4 lg:p-5">
      <h3 className="text-base font-bold">{title}</h3>
      {error ? <div className="mt-3"><p role="alert">{error}</p><button type="button" onClick={onRetry} className="mt-2 rounded-lg border px-3 py-2 text-sm">Reintentar resumen</button></div> : children}
    </Card>
  );
}

function Amount({ label, amount, currency, locale }: { label: string; amount: string; currency: CurrencyCode; locale: string }) {
  return <div className="flex flex-wrap justify-between gap-2"><dt>{label}</dt><dd className="font-semibold">{formatMoney(amount, currency, locale)}</dd></div>;
}

function Empty({ to, children }: { to: string; children: ReactNode }) {
  return <p className="mt-3 text-sm text-muted-foreground"><Link to={to} className="underline">{children}</Link></p>;
}

function NextInstallment({ title, item, currency, locale }: {
  title: string; item: DashboardNextInstallment | null; currency: CurrencyCode; locale: string;
}) {
  return item ? <p className="mt-2 text-sm">{title}: <Link to="/prestamos-deudas" className="underline">{item.loan_name}</Link> · {item.due_on} · {formatMoney(item.remaining_amount, currency, locale)}{item.overdue ? ' · Vencida' : ''}</p>
    : <p className="mt-2 text-sm">{title}: sin cuota pendiente conocida.</p>;
}
