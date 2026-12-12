import { useEffect, useState } from 'react';
import type {
  CurrencyCode,
  ProjectedCommitment,
  ProjectionReport,
} from '@finance-ready/shared-types';
import { Card } from '@finance-ready/ui-kit';
import { formatMonth } from '../finanzas/analysisMath';
import { formatMoney } from '../transactions/money';
import type { TransactionsApiError } from '../transactions/transactionsApi';
import { getProjections } from './reportsApi';
import { formatDay } from './reportPeriods';

const HORIZONS = [1, 3, 6, 12];
const SOURCE_NAMES: Record<string, string> = {
  loans: 'Préstamos',
  cards: 'Tarjetas',
  subscriptions: 'Suscripciones',
};
const ITEM_KIND: Record<ProjectedCommitment['source'], string> = {
  loan_installment: 'Cuota de préstamo',
  card_cycle: 'Tarjeta',
  subscription_renewal: 'Suscripción',
};

type State = { key: string; report: ProjectionReport | null; error: string | null };

/** Known future commitments from the backend; nothing here is estimated or computed. */
export function ProjectionsPanel({
  token,
  currency,
  onUnauthorized,
}: {
  token: string;
  currency: CurrencyCode | 'all';
  onUnauthorized: () => void;
}) {
  const [horizon, setHorizon] = useState(3);
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<State | null>(null);
  const key = `${horizon}:${attempt}`;
  const loading = state?.key !== key;

  useEffect(() => {
    let active = true;
    getProjections(token, horizon)
      .then((report) => {
        if (active) setState({ key, report, error: null });
      })
      .catch((caught: unknown) => {
        if (!active) return;
        const error = caught as TransactionsApiError;
        if (error?.status === 401) return onUnauthorized();
        setState({
          key,
          report: null,
          error:
            error?.code === 'network_error'
              ? error.message
              : 'No se pudieron cargar los compromisos.',
        });
      });
    return () => {
      active = false;
    };
  }, [token, horizon, key, onUnauthorized]);

  const retry = () => setAttempt((value) => value + 1);
  const report = loading ? null : (state?.report ?? null);
  const currencies = report
    ? [
        ...new Set([
          ...report.items.map((item) => item.currency),
          ...report.months.map((item) => item.currency),
        ]),
      ]
        .filter((code) => currency === 'all' || code === currency)
        .sort()
    : [];
  const failed = report ? Object.keys(report.errors) : [];

  return (
    <div className="flex flex-col gap-4" aria-busy={loading}>
      <Card className="border-indigo-200 bg-indigo-50/40 p-4 dark:border-indigo-800/50 dark:bg-indigo-950/20">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="max-w-prose">
            <h3 className="text-sm font-bold text-indigo-800 dark:text-indigo-300">
              Compromisos conocidos, no gastos ocurridos
            </h3>
            <p className="mt-1 text-sm text-indigo-900/80 dark:text-indigo-200/80">
              Lo que ya tienes registrado por pagar o por cobrar. No es una estimación ni tu saldo
              futuro.
              {report &&
                ` Desde hoy, ${formatDay(report.cutoff_on)}, hasta el ${formatDay(report.horizon_end)}.`}
            </p>
          </div>
          <label className="flex flex-col gap-1 text-xs font-bold text-foreground">
            Horizonte
            <select
              value={horizon}
              onChange={(event) => setHorizon(Number(event.target.value))}
              className="h-9 rounded-lg border bg-background px-2.5 text-sm font-normal text-foreground focus:outline-none focus:ring-2 focus:ring-ring"
            >
              {HORIZONS.map((months) => (
                <option key={months} value={months}>
                  {months === 1 ? 'Próximo mes' : `Próximos ${months} meses`}
                </option>
              ))}
            </select>
          </label>
        </div>
        {report && (
          <p className="mt-3 text-xs text-indigo-900/70 dark:text-indigo-200/70">
            Incluye:{' '}
            {report.sources.length
              ? report.sources.map((source) => SOURCE_NAMES[source]).join(', ')
              : 'ninguna fuente'}
            .
          </p>
        )}
      </Card>

      {loading ? (
        <Card className="p-6 text-center text-sm text-muted-foreground" role="status">
          Cargando compromisos…
        </Card>
      ) : !report ? (
        <ErrorCard message={state?.error ?? ''} onRetry={retry} />
      ) : (
        <>
          {failed.length > 0 && (
            <ErrorCard
              message={`No se pudo cargar: ${failed
                .map((source) => SOURCE_NAMES[source] ?? source)
                .join(', ')}. Lo que ves está incompleto.`}
              onRetry={retry}
            />
          )}
          {currencies.length === 0 ? (
            <Card className="p-6 text-center text-sm text-muted-foreground">
              {failed.length
                ? 'No hay compromisos en las fuentes que sí cargaron.'
                : 'No tienes cuotas, tarjetas por pagar ni suscripciones activas en este horizonte.'}
            </Card>
          ) : (
            currencies.map((code) => <CurrencyBlock key={code} report={report} currency={code} />)
          )}
          <Card className="p-4">
            <h3 className="text-sm font-bold text-foreground">Qué no incluye</h3>
            <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-muted-foreground">
              {report.limitations.map((text) => (
                <li key={text}>{text}</li>
              ))}
            </ul>
          </Card>
        </>
      )}
    </div>
  );
}

function CurrencyBlock({ report, currency }: { report: ProjectionReport; currency: CurrencyCode }) {
  const months = report.months.filter((item) => item.currency === currency);
  const overdue = report.overdue.find((item) => item.currency === currency);
  const items = report.items.filter((item) => item.currency === currency);
  const hasReceivable = months.some((item) => /[1-9]/.test(item.receivable));

  return (
    <Card className="p-4 sm:p-5">
      <h3 className="text-sm font-bold text-foreground">Compromisos en {currency}</h3>
      {overdue && (
        <p className="mt-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-200">
          Vencido sin pagar:{' '}
          {/[1-9]/.test(overdue.payable) && `debes ${formatMoney(overdue.payable, currency)}`}
          {/[1-9]/.test(overdue.payable) && /[1-9]/.test(overdue.receivable) && ' y '}
          {/[1-9]/.test(overdue.receivable) &&
            `te deben ${formatMoney(overdue.receivable, currency)}`}
          .
        </p>
      )}
      {months.length > 0 && <MonthChart months={months} currency={currency} />}
      {months.length > 0 && (
        <details className="mt-3">
          <summary className="cursor-pointer text-sm font-semibold text-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            Ver en tabla
          </summary>
          <table className="mt-2 w-full text-sm">
            <caption className="sr-only">Compromisos por mes en {currency}</caption>
            <thead>
              <tr className="text-left text-xs text-muted-foreground">
                <th scope="col" className="pb-2 font-medium">
                  Mes
                </th>
                <th scope="col" className="pb-2 pl-3 text-right font-medium">
                  Por pagar
                </th>
                {hasReceivable && (
                  <th scope="col" className="pb-2 pl-3 text-right font-medium">
                    Por cobrar
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {months.map((item) => (
                <tr key={item.month} className="border-t border-border">
                  <th scope="row" className="py-2 text-left font-medium capitalize text-foreground">
                    {formatMonth(item.month)}
                  </th>
                  <td className="whitespace-nowrap py-2 pl-3 text-right font-semibold tabular-nums text-foreground">
                    {formatMoney(item.payable, currency)}
                  </td>
                  {hasReceivable && (
                    <td className="whitespace-nowrap py-2 pl-3 text-right tabular-nums text-emerald-700 dark:text-emerald-400">
                      {formatMoney(item.receivable, currency)}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      )}
      <details className="mt-4 group">
        <summary className="cursor-pointer text-sm font-semibold text-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          Ver el detalle ({items.length === 1 ? '1 compromiso' : `${items.length} compromisos`})
        </summary>
        <ul className="mt-3 divide-y divide-border rounded-lg border border-border">
          {items.map((item) => (
            <li
              key={`${item.source}-${item.source_id}-${item.due_on}`}
              className="flex flex-wrap items-baseline justify-between gap-2 p-3 text-sm"
            >
              <span className="min-w-0">
                <span className="block font-medium text-foreground">{item.label}</span>
                <span className="block text-xs text-muted-foreground">
                  {ITEM_KIND[item.source]}, {item.overdue ? 'venció el' : 'vence el'}{' '}
                  {formatDay(item.due_on)}
                  {item.direction === 'receivable' && ', te lo deben a ti'}
                </span>
              </span>
              <span
                className={`whitespace-nowrap font-semibold tabular-nums ${
                  item.overdue
                    ? 'text-amber-700 dark:text-amber-400'
                    : item.direction === 'receivable'
                      ? 'text-emerald-700 dark:text-emerald-400'
                      : 'text-foreground'
                }`}
              >
                {formatMoney(item.amount, currency)}
              </span>
            </li>
          ))}
        </ul>
      </details>
    </Card>
  );
}

const SOURCE_STYLE: Array<{ source: ProjectedCommitment['source']; name: string; color: string }> =
  [
    { source: 'loan_installment', name: 'Préstamos', color: 'bg-slate-700 dark:bg-slate-300' },
    { source: 'card_cycle', name: 'Tarjetas', color: 'bg-teal-700 dark:bg-teal-500' },
    {
      source: 'subscription_renewal',
      name: 'Suscripciones',
      color: 'bg-teal-300 dark:bg-teal-800',
    },
  ];

/** Payable per month, stacked by source; amounts are the backend's, bars only scale them. */
function MonthChart({
  months,
  currency,
}: {
  months: ProjectionReport['months'];
  currency: CurrencyCode;
}) {
  const scale = Math.max(...months.map((item) => Number(item.payable)), 1);
  const used = SOURCE_STYLE.filter((style) =>
    months.some((item) => item.payable_by_source[style.source]),
  );
  return (
    <div className="mt-4">
      <ul
        className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground"
        aria-hidden="true"
      >
        {used.map((style) => (
          <li key={style.source} className="flex items-center gap-1.5">
            <span className={`h-2.5 w-2.5 rounded-sm ${style.color}`} />
            {style.name}
          </li>
        ))}
      </ul>
      <ol
        className="mt-3 grid auto-cols-fr grid-flow-col items-end gap-3 sm:gap-6"
        aria-label={`Por pagar cada mes en ${currency}`}
      >
        {months.map((item) => (
          <li key={item.month} className="flex min-w-0 flex-col items-stretch gap-1.5">
            <span className="text-center text-xs font-bold tabular-nums text-foreground sm:text-sm">
              {formatMoney(item.payable, currency)}
            </span>
            <div className="flex h-40 flex-col justify-end">
              <div
                className="flex flex-col overflow-hidden rounded-md"
                style={{ height: `${Math.max(2, (Number(item.payable) / scale) * 100)}%` }}
                aria-hidden="true"
              >
                {[...SOURCE_STYLE]
                  .reverse()
                  .map((style) =>
                    item.payable_by_source[style.source] ? (
                      <div
                        key={style.source}
                        className={style.color}
                        style={{ flexGrow: Number(item.payable_by_source[style.source]) }}
                      />
                    ) : null,
                  )}
              </div>
            </div>
            <span className="text-center text-xs capitalize text-muted-foreground">
              {formatMonth(item.month)}
            </span>
            <span className="sr-only">
              {SOURCE_STYLE.filter((style) => item.payable_by_source[style.source])
                .map(
                  (style) =>
                    `${style.name}: ${formatMoney(item.payable_by_source[style.source]!, currency)}`,
                )
                .join(', ')}
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}

function ErrorCard({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <Card className="flex flex-wrap items-center justify-between gap-3 p-4" role="alert">
      <p className="text-sm text-foreground">{message}</p>
      <button
        type="button"
        onClick={onRetry}
        className="rounded-lg border px-3 py-1.5 text-sm font-semibold text-foreground hover:bg-muted focus:outline-none focus:ring-2 focus:ring-ring"
      >
        Reintentar
      </button>
    </Card>
  );
}
