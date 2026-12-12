import type {
  CurrencyCode,
  FinancialCategory,
  FinancialCategorySummary,
  FinancialMonthlySummary,
} from '@finance-ready/shared-types';
import { Card } from '@finance-ready/ui-kit';
import { formatMoney } from '../transactions/money';
import { compareMagnitude, formatMonth, maxMagnitude, visualPercentage } from './analysisMath';

export function MonthlyEvolution({ items }: { items: FinancialMonthlySummary[] }) {
  const currencies = [...new Set(items.map((item) => item.currency))].sort();

  return (
    <Card className="p-4 sm:p-5">
      <h3 className="text-sm font-bold text-foreground">Evolución mensual</h3>
      <p className="mt-1 text-xs text-muted-foreground">Ingresos y gastos por mes.</p>
      {currencies.length === 0 ? (
        <p className="mt-5 rounded-lg bg-muted/40 p-4 text-center text-sm text-muted-foreground">
          No hay datos mensuales para esta selección.
        </p>
      ) : (
        currencies.map((currency) => {
          const rows = items.filter((item) => item.currency === currency);
          const maximum = maxMagnitude(rows.flatMap((item) => [item.income, item.expense]));
          return (
            <section key={currency} className="mt-5" aria-labelledby={`monthly-${currency}`}>
              <h4 id={`monthly-${currency}`} className="text-xs font-bold text-foreground">
                {currency}
              </h4>
              <ul className="mt-3 space-y-4" aria-label={`Datos mensuales exactos en ${currency}`}>
                {rows.map((item) => (
                  <li
                    key={`${item.month}-${currency}`}
                    className="rounded-lg border border-border p-3"
                  >
                    <p className="mb-3 text-xs font-bold text-foreground">
                      {formatMonth(item.month)}
                    </p>
                    <div className="space-y-2.5">
                      <AnalyticsBar
                        label="Ingresos"
                        value={item.income}
                        currency={currency}
                        maximum={maximum}
                        tone="bg-emerald-600"
                      />
                      <AnalyticsBar
                        label="Gastos adquiridos"
                        value={item.expense}
                        currency={currency}
                        maximum={maximum}
                        tone="bg-slate-500"
                      />
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          );
        })
      )}
    </Card>
  );
}

export function ExpenseCategories({
  items,
  categories,
}: {
  items: FinancialCategorySummary[];
  categories: FinancialCategory[];
}) {
  const currencies = [...new Set(items.map((item) => item.currency))].sort();
  const names = new Map(categories.map((category) => [category.id, category.name]));

  return (
    <Card className="p-4 sm:p-5">
      <h3 className="text-sm font-bold text-foreground">Gastos por categoría</h3>
      <p className="mt-1 text-xs text-muted-foreground">
        Gasto adquirido neto, separado por moneda.
      </p>
      {currencies.length === 0 ? (
        <p className="mt-5 rounded-lg bg-muted/40 p-4 text-center text-sm text-muted-foreground">
          No hay gastos por categoría para esta selección.
        </p>
      ) : (
        currencies.map((currency) => {
          const rows = items
            .filter((item) => item.currency === currency)
            .sort((left, right) => compareMagnitude(right.amount, left.amount));
          const maximum = maxMagnitude(rows.map((item) => item.amount));
          return (
            <section key={currency} className="mt-5" aria-labelledby={`categories-${currency}`}>
              <h4 id={`categories-${currency}`} className="text-xs font-bold text-foreground">
                {currency}
              </h4>
              <ul
                className="mt-3 space-y-3"
                aria-label={`Gastos exactos por categoría en ${currency}`}
              >
                {rows.map((item) => (
                  <li key={`${item.category_id}-${currency}`}>
                    <AnalyticsBar
                      label={names.get(item.category_id) ?? `Categoría #${item.category_id}`}
                      value={item.amount}
                      currency={currency}
                      maximum={maximum}
                      tone="bg-slate-500"
                    />
                  </li>
                ))}
              </ul>
            </section>
          );
        })
      )}
    </Card>
  );
}

function AnalyticsBar({
  label,
  value,
  currency,
  maximum,
  tone,
}: {
  label: string;
  value: string;
  currency: CurrencyCode;
  maximum: bigint;
  tone: string;
}) {
  return (
    <div>
      <div className="flex items-baseline justify-between gap-3 text-xs">
        <span className="font-medium text-foreground">{label}</span>
        <span className="whitespace-nowrap font-semibold tabular-nums text-foreground">
          {formatMoney(value, currency)}
        </span>
      </div>
      <div className="mt-1 h-2 overflow-hidden rounded-full bg-muted" aria-hidden="true">
        <div
          className={`h-full rounded-full ${tone}`}
          style={{ width: visualPercentage(value, maximum) }}
        />
      </div>
    </div>
  );
}
