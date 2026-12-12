import type {
  Subscription,
  SubscriptionCostSummary,
  SubscriptionSummary,
} from '@finance-ready/shared-types';
import { Card } from '@finance-ready/ui-kit';
import { formatMoney } from '../transactions/money';
import { daysBetween, formatDate, relativeDay } from './subscriptionUi';

const WINDOW_DAYS = 30;
const hasAmount = (value: string) => /[1-9]/.test(value);

/** Monthly cost and what others owe, as computed by the backend. */
export function CostOverview({
  items,
  inClp,
  onSeeShared,
}: {
  items: SubscriptionCostSummary[];
  inClp: SubscriptionSummary['in_clp'];
  onSeeShared: () => void;
}) {
  const costs = items
    .filter((item) => item.active_count > 0)
    .sort((a, b) => b.active_count - a.active_count);
  const owed = items.filter((item) => hasAmount(item.owed_to_me));
  if (!costs.length && !owed.length) return null;
  const [main, ...others] = costs;
  // With foreign currencies and a known rate, the headline is the total in pesos.
  const total = inClp
    ? { cost: inClp.monthly_cost, mine: inClp.my_monthly_part, currency: 'CLP' as const }
    : main && { cost: main.monthly_cost, mine: main.my_monthly_part, currency: main.currency };
  // Bar width only; the amounts shown are the backend's strings.
  const ratio = total && hasAmount(total.cost) ? Number(total.mine) / Number(total.cost) : 1;
  const shared = total && total.mine !== total.cost;

  return (
    <div className="grid gap-4 lg:grid-cols-[1.3fr_1fr]">
      {total && (
        <Card className="p-5">
          <h3 className="text-sm text-muted-foreground">Te cuestan al mes</h3>
          <p className="mt-1 flex flex-wrap items-baseline gap-x-3 text-3xl font-bold tabular-nums tracking-tight text-foreground">
            {(inClp || main.approximate) && <span className="sr-only">Aproximadamente</span>}
            {formatMoney(total.cost, total.currency)}
            {!inClp &&
              others.map((item) => (
                <span key={item.currency} className="text-base font-medium text-muted-foreground">
                  + {formatMoney(item.monthly_cost, item.currency)}
                </span>
              ))}
          </p>
          {inClp && (
            <p className="mt-1 text-xs text-muted-foreground">
              {costs.map((item) => formatMoney(item.monthly_cost, item.currency)).join(' + ')}, con{' '}
              {inClp.rates
                .map(
                  (rate) =>
                    `${rate.currency === 'USD' ? 'dólar' : 'euro'} a ${formatMoney(rate.rate, 'CLP')} (${formatDate(rate.as_of)})`,
                )
                .join(' y ')}
              .
            </p>
          )}
          {shared && (
            <>
              <div
                className="mt-4 h-2.5 overflow-hidden rounded-full bg-teal-100 dark:bg-teal-950"
                aria-hidden="true"
              >
                <div
                  className="h-full rounded-full bg-primary"
                  style={{ width: `${Math.round(ratio * 100)}%` }}
                />
              </div>
              <p className="mt-2 text-sm text-foreground">
                <span className="font-semibold">
                  Tu parte: {formatMoney(total.mine, total.currency)}
                </span>
                <span className="text-muted-foreground">
                  {' '}
                  al mes. El resto lo pagan quienes comparten contigo.
                </span>
              </p>
            </>
          )}
          <p className="mt-3 text-xs text-muted-foreground">
            Solo suscripciones activas.
            {costs.some((item) => item.approximate) &&
              ' Lo semanal o anual se lleva a su valor por mes, así que es aproximado.'}
            {inClp &&
              ' El dólar es el observado del Banco Central; tu banco puede cobrar un poco más.'}
          </p>
        </Card>
      )}
      <Card className="p-5">
        <h3 className="text-sm text-muted-foreground">Te deben por suscripciones</h3>
        {owed.length ? (
          <>
            <p className="mt-1 text-2xl font-bold tabular-nums text-foreground">
              {owed.map((item) => formatMoney(item.owed_to_me, item.currency)).join(' + ')}
            </p>
            <button
              type="button"
              onClick={onSeeShared}
              className="mt-3 text-sm font-semibold text-primary underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              Ver quién te debe
            </button>
          </>
        ) : (
          <p className="mt-2 text-sm text-foreground">
            Nadie te debe ahora. Si compartes una suscripción, ábrela y usa "Repartir".
          </p>
        )}
      </Card>
    </div>
  );
}

/** Next charge of each active subscription in the coming 30 days, on a line. */
export function UpcomingCharges({
  items,
  today,
  onOpen,
}: {
  items: Subscription[];
  today: string;
  onOpen: (subscription: Subscription) => void;
}) {
  const overdue = items.filter((item) => item.is_overdue);
  const upcoming = items
    .filter((item) => !item.is_overdue && item.next_renewal_on)
    .map((item) => ({ item, days: daysBetween(today, item.next_renewal_on!) }))
    .filter(({ days }) => days >= 0 && days <= WINDOW_DAYS)
    .sort((a, b) => a.days - b.days);
  if (!upcoming.length && !overdue.length) return null;
  const end = new Date(Date.parse(`${today}T00:00:00Z`) + WINDOW_DAYS * 86_400_000)
    .toISOString()
    .slice(0, 10);

  return (
    <Card className="overflow-hidden">
      <div className="p-4 sm:p-5">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h3 className="text-base font-semibold text-foreground">Próximos 30 días</h3>
          <span className="text-xs text-muted-foreground">Hasta el {formatDate(end)}</span>
        </div>
        {upcoming.length === 0 ? (
          <p className="mt-3 text-sm text-muted-foreground">
            No hay cobros en los próximos 30 días.
          </p>
        ) : (
          <ol className="mt-4 flex flex-col gap-1 sm:relative sm:mt-6 sm:block sm:h-28">
            <li
              aria-hidden="true"
              className="absolute inset-x-0 top-[9px] hidden h-0.5 bg-border sm:block"
            />
            {upcoming.map(({ item, days }, index) => (
              <li
                key={item.id}
                className="sm:absolute sm:top-0 sm:-translate-x-1/2"
                style={{ left: `${Math.min(94, Math.max(6, (days / WINDOW_DAYS) * 100))}%` }}
              >
                <button
                  type="button"
                  onClick={() => onOpen(item)}
                  className="flex w-full items-center gap-3 rounded-lg px-1 py-1.5 text-left hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:w-auto sm:flex-col sm:gap-1 sm:px-2 sm:py-0 sm:text-center"
                >
                  <span
                    aria-hidden="true"
                    className="h-4 w-4 shrink-0 rounded-full border-[3px] border-card bg-primary ring-1 ring-primary"
                  />
                  {/* Every other label sits lower so charges a few days apart don't overlap. */}
                  <span
                    className={`min-w-0 flex-1 text-sm font-semibold text-foreground sm:flex-none sm:text-xs ${
                      index % 2 ? 'sm:mt-10' : ''
                    }`}
                  >
                    {item.name}
                  </span>
                  <span className="whitespace-nowrap text-xs text-muted-foreground">
                    {relativeDay(days)}, {formatMoney(item.amount, item.currency)}
                  </span>
                </button>
              </li>
            ))}
          </ol>
        )}
      </div>
      {overdue.length > 0 && (
        <div className="border-t border-border bg-amber-50/60 px-4 py-3 text-sm text-amber-900 dark:bg-amber-950/20 dark:text-amber-200 sm:px-5">
          Ya pasó la fecha de cobro de{' '}
          {overdue.map((item, index) => (
            <span key={item.id}>
              {index > 0 && (index === overdue.length - 1 ? ' y ' : ', ')}
              <button
                type="button"
                onClick={() => onOpen(item)}
                className="font-semibold underline underline-offset-2"
              >
                {item.name}
              </button>
            </span>
          ))}
          . Registra el pago o márcalo como omitido.
        </div>
      )}
    </Card>
  );
}
