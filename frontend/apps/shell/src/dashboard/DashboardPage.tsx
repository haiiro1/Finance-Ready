import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import type { FinancialDashboard, Goal, ProjectionReport } from '@finance-ready/shared-types';
import { useAuth } from '../auth/useAuth';
import { formatShortDate } from '../cards/cardReadings';
import { goalNews } from '../goals/goalText';
import { listGoals } from '../goals/goalsApi';
import { PaceBar } from '../goals/PaceBar';
import { getProjections } from '../reportes/reportsApi';
import { usePageTitle } from '../seo/usePageTitle';
import { BUTTON_PRIMARY, BUTTON_SECONDARY, BUTTON_TEXT, PAGE } from '../shell/classes';
import { Mascot } from '../shell/Mascot';
import { formatMoney } from '../transactions/money';
import { DashboardApiError, getDashboard } from './dashboardApi';
import {
  balances,
  dayLabel,
  debtLine,
  isNewUser,
  mascotLine,
  upcomingRows,
  type UpcomingRow,
} from './summary';

const VISIBLE_ROWS = 6;
const VISIBLE_GOALS = 3;
const SOURCE_NAMES: Record<string, string> = {
  loans: 'las deudas',
  cards: 'las tarjetas',
  subscriptions: 'las suscripciones',
};

export function DashboardPage() {
  usePageTitle('Inicio', { noindex: true });
  const { user, token } = useAuth();
  if (!user || !token) return <p role="alert">Inicia sesión para consultar tu resumen.</p>;
  return <DashboardWorkspace key={user.id} token={token} />;
}

function DashboardWorkspace({ token }: { token: string }) {
  const { logout } = useAuth();
  const [data, setData] = useState<FinancialDashboard | null>(null);
  const [error, setError] = useState<DashboardApiError | null>(null);
  const [attempt, setAttempt] = useState(0);
  // One month of projections already has every debt, card and subscription in a single request.
  const [report, setReport] = useState<ProjectionReport | null>(null);
  const [reportFailed, setReportFailed] = useState(false);
  const [reportAttempt, setReportAttempt] = useState(0);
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
      });
    return () => controller.abort();
  }, [attempt]);

  useEffect(() => {
    let active = true;
    getProjections(tokenRef.current, 1)
      .then((response) => {
        if (active) setReport(response);
      })
      .catch(() => {
        if (active) setReportFailed(true);
      });
    return () => {
      active = false;
    };
  }, [reportAttempt]);

  const retryReport = () => {
    setReport(null);
    setReportFailed(false);
    setReportAttempt((value) => value + 1);
  };
  const retry = () => {
    setData(null);
    setError(null);
    setAttempt((value) => value + 1);
    if (reportFailed) retryReport();
  };

  const newUser = data !== null && isNewUser(data, report);
  return (
    <div className={PAGE}>
      {data ? (
        <Summary data={data} report={report} newUser={newUser} onRetry={retry} />
      ) : error ? (
        <section className="flex flex-col items-start gap-3">
          <h1 className="text-3xl font-semibold tracking-tight lg:text-4xl">
            No pudimos cargar tu saldo
          </h1>
          <p role="alert" className="text-[17px] text-muted-foreground">
            {error.message}
          </p>
          {error.status === 401 ? (
            <button type="button" onClick={logout} className={BUTTON_PRIMARY}>
              Iniciar sesión
            </button>
          ) : (
            <button type="button" onClick={retry} className={BUTTON_SECONDARY}>
              Reintentar
            </button>
          )}
        </section>
      ) : (
        <div role="status" aria-label="Cargando tu saldo" className="flex flex-col gap-3">
          <div className="h-6 w-52 animate-pulse rounded-md bg-muted" />
          <div className="h-14 w-72 max-w-full animate-pulse rounded-md bg-muted lg:h-17" />
          <div className="h-6 w-80 max-w-full animate-pulse rounded-md bg-muted" />
        </div>
      )}

      {/* On phones the menu at the bottom already has "Anotar". */}
      <nav
        aria-label="Anotar"
        className={newUser ? 'flex flex-col gap-3 lg:flex-row' : 'hidden gap-3 lg:flex'}
      >
        {newUser ? (
          <Link to="/bancos-tarjetas?agregar=1" className={BUTTON_PRIMARY}>
            Agregar cuenta o tarjeta
          </Link>
        ) : null}
        <Link
          to="/finanzas?registrar=gasto"
          className={`max-lg:hidden ${newUser ? BUTTON_SECONDARY : BUTTON_PRIMARY}`}
        >
          Anotar un gasto
        </Link>
        <Link to="/finanzas?registrar=ingreso" className={`max-lg:hidden ${BUTTON_SECONDARY}`}>
          Anotar un ingreso
        </Link>
        {newUser ? null : (
          <Link to="/bancos-tarjetas?agregar=1" className={BUTTON_SECONDARY}>
            Agregar cuenta o tarjeta
          </Link>
        )}
      </nav>

      <Upcoming report={report} failed={reportFailed} onRetry={retryReport} />
      <NextGoals token={token} />
    </div>
  );
}

function Summary({
  data,
  report,
  newUser,
  onRetry,
}: {
  data: FinancialDashboard;
  report: ProjectionReport | null;
  newUser: boolean;
  onRetry: () => void;
}) {
  const [main, ...others] = balances(data);
  const total = formatMoney(
    main?.position ?? '0',
    main?.currency ?? data.default_currency,
    data.locale,
  );
  const missing = [
    data.errors.cards ? 'las tarjetas' : null,
    data.errors.loans ? 'las deudas' : null,
    data.errors.shared ? 'las suscripciones compartidas' : null,
  ].filter((name) => name !== null);
  const debts = debtLine(data);

  return (
    <header className="flex flex-col gap-6 md:flex-row md:items-end md:justify-between md:gap-8">
      <div className="flex min-w-0 flex-col gap-3">
        {data.errors.accounts ? (
          <>
            <h1 className="text-3xl font-semibold tracking-tight lg:text-4xl">
              No pudimos cargar tu saldo
            </h1>
            <button type="button" onClick={onRetry} className={`${BUTTON_TEXT} self-start`}>
              Reintentar
            </button>
          </>
        ) : (
          <h1 className="flex flex-col gap-3">
            <span className="font-sans text-lg font-normal tracking-normal text-muted-foreground">
              Hoy tienes en tus cuentas
            </span>{' '}
            <span
              className={`font-semibold leading-none tracking-tight tabular-nums ${
                total.length > 12
                  ? 'text-[clamp(1.75rem,8.5vw,3.5rem)]'
                  : 'text-[clamp(2.75rem,13vw,4.25rem)]'
              }`}
            >
              {total}
            </span>
          </h1>
        )}
        {others.length > 0 && (
          <p className="text-lg font-semibold tabular-nums">
            y{' '}
            {others.map((row) => formatMoney(row.position, row.currency, data.locale)).join(' y ')}
          </p>
        )}
        {debts && <p className="max-w-prose text-[17px] lg:text-[19px]">{debts}</p>}
        {missing.length > 0 && (
          <p role="alert" className="text-muted-foreground">
            No pudimos cargar {missing.join(' ni ')}.{' '}
            <button type="button" onClick={onRetry} className={BUTTON_TEXT}>
              Reintentar
            </button>
          </p>
        )}
      </div>
      <Mascot
        large
        text={
          newUser
            ? 'Agrega tu primera cuenta y te digo para qué te alcanza.'
            : mascotLine(data, report)
        }
      />
    </header>
  );
}

function Upcoming({
  report,
  failed,
  onRetry,
}: {
  report: ProjectionReport | null;
  failed: boolean;
  onRetry: () => void;
}) {
  const [showAll, setShowAll] = useState(false);
  const rows = report ? upcomingRows(report) : [];
  const hidden = showAll ? 0 : Math.max(0, rows.length - VISIBLE_ROWS);
  const visible = hidden ? rows.slice(0, VISIBLE_ROWS) : rows;
  const missing = Object.keys(report?.errors ?? {}).map((source) => SOURCE_NAMES[source] ?? source);

  return (
    <section
      aria-labelledby="inicio-viene"
      className="rounded-2xl bg-card px-5 pb-2 pt-5 sm:px-8 sm:pt-6"
    >
      <h2 id="inicio-viene" className="pb-4 text-xl font-semibold sm:text-2xl">
        Lo que viene
      </h2>
      {failed ? (
        <p role="alert" className="border-t py-4">
          No pudimos cargar tus próximos pagos.{' '}
          <button type="button" onClick={onRetry} className={BUTTON_TEXT}>
            Reintentar
          </button>
        </p>
      ) : !report ? (
        <div role="status" aria-label="Cargando tus próximos pagos" className="divide-y border-t">
          {[0, 1, 2].map((row) => (
            <div key={row} className="py-4">
              <div className="h-11 animate-pulse rounded-md bg-muted" />
            </div>
          ))}
        </div>
      ) : (
        <>
          {missing.length > 0 && (
            <p role="alert" className="border-t py-4">
              No pudimos cargar {missing.join(' ni ')}, así que aquí puede faltar algo.{' '}
              <button type="button" onClick={onRetry} className={BUTTON_TEXT}>
                Reintentar
              </button>
            </p>
          )}
          {rows.length > 0 ? (
            <ul className="divide-y border-t">
              {visible.map((row) => (
                <UpcomingItem key={row.key} row={row} today={report.cutoff_on} />
              ))}
            </ul>
          ) : missing.length === 0 ? (
            <div className="border-t py-5 text-muted-foreground">
              <p className="max-w-prose">
                No hay nada con fecha hasta el {formatShortDate(report.horizon_end)}. Cuando anotes
                una deuda, una suscripción o una compra con tarjeta, verás aquí cuándo te toca
                pagar.
              </p>
            </div>
          ) : null}
          {hidden > 0 && (
            <div className="border-t py-2">
              <button type="button" onClick={() => setShowAll(true)} className={BUTTON_TEXT}>
                Ver {hidden} más
              </button>
            </div>
          )}
        </>
      )}
    </section>
  );
}

/** The goals closest to their date. Without goals, or if they fail, Inicio stays as it is. */
function NextGoals({ token }: { token: string }) {
  const [goals, setGoals] = useState<Goal[]>([]);
  const tokenRef = useRef(token);
  useEffect(() => {
    let active = true;
    listGoals(tokenRef.current)
      .then((response) => {
        if (active) setGoals(response.items.filter((goal) => goal.status === 'active'));
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);
  if (!goals.length) return null;
  return (
    <section
      aria-labelledby="inicio-metas"
      className="rounded-2xl bg-card px-5 pb-2 pt-5 sm:px-8 sm:pt-6"
    >
      <h2 id="inicio-metas" className="pb-4 text-xl font-semibold sm:text-2xl">
        Tus metas
      </h2>
      <ul className="divide-y border-t">
        {goals.slice(0, VISIBLE_GOALS).map((goal) => (
          <li key={goal.id}>
            <Link
              to={`/metas?meta=${goal.id}`}
              className="group flex flex-col gap-2.5 rounded-sm py-4 text-foreground no-underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <span className="flex flex-wrap items-baseline justify-between gap-x-4">
                <span className="font-semibold wrap-anywhere underline-offset-2 group-hover:underline sm:text-[17px]">
                  {goal.name}
                </span>
                <span className="whitespace-nowrap text-[15px] tabular-nums text-muted-foreground">
                  <strong className="font-semibold text-foreground">
                    {formatMoney(goal.saved_amount, goal.currency)}
                  </strong>{' '}
                  de {formatMoney(goal.target_amount, goal.currency)}
                </span>
              </span>
              <PaceBar goal={goal} />
              <span className="text-[15px] text-muted-foreground">{goalNews(goal).text}</span>
            </Link>
          </li>
        ))}
      </ul>
      {goals.length > VISIBLE_GOALS && (
        <div className="border-t py-3">
          <Link to="/metas" className={`${BUTTON_TEXT} inline-flex items-center`}>
            Ver todas las metas
          </Link>
        </div>
      )}
    </section>
  );
}

const DETAIL_TONE: Record<UpcomingRow['state'], string> = {
  ok: 'text-muted-foreground',
  late: 'font-semibold text-rose-700 dark:text-rose-300',
  unrecorded: 'font-semibold text-amber-800 dark:text-amber-300',
};

function UpcomingItem({ row, today }: { row: UpcomingRow; today: string }) {
  return (
    <li>
      <Link
        to={row.to}
        className="group flex items-center gap-3 rounded-sm py-4 text-foreground no-underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:gap-5"
      >
        <span className="w-14 flex-none text-[15px] font-semibold sm:w-18 sm:text-base">
          {dayLabel(row.dueOn, today)}
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="font-semibold wrap-anywhere underline-offset-2 group-hover:underline sm:text-[17px]">
            {row.title}
          </span>
          <span className={`text-[15px] wrap-anywhere ${DETAIL_TONE[row.state]}`}>
            {row.detail}
          </span>
        </span>
        <span
          className={`flex-none whitespace-nowrap font-semibold tabular-nums sm:text-lg ${
            row.receivable ? 'text-primary dark:text-teal-300' : ''
          }`}
        >
          {row.receivable ? '+ ' : ''}
          {formatMoney(row.amount, row.currency)}
        </span>
      </Link>
    </li>
  );
}
