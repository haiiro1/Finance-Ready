import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import type {
  CardBillingCycle,
  CardCurrencyBook,
  FinancialAccount,
  FinancialCard,
} from '@finance-ready/shared-types';
import { DialogShell } from '../shell/DialogShell';
import {
  canonicalMoney,
  formatCanonicalMoneyInput,
  formatMoney,
  formatMoneyInput,
  normalizeMoneyInput,
} from '../transactions/money';
import { getCardObligation, payBillingCycle, type CardsApiError } from './cardsApi';
import { formatShortDate, isPositiveAmount, payableCycles } from './cardReadings';

type Option = { cycle: CardBillingCycle; pending: string };

const PAYMENT_ERRORS: Record<string, string> = {
  payment_exceeds_outstanding: 'El monto supera lo pendiente de este período.',
  currency_mismatch: 'La cuenta debe estar en la misma moneda que la tarjeta.',
  invalid_currency_scale: 'Revisa los decimales del monto para esta moneda.',
  billing_cycle_not_found: 'Este período ya no está disponible. Cierra y vuelve a intentarlo.',
  idempotency_conflict: 'Este pago ya se estaba procesando. Revisa la deuda antes de reintentar.',
};
const AMOUNT_ERRORS = new Set(['payment_exceeds_outstanding', 'invalid_currency_scale']);

export function CardPaymentDialog({
  token,
  card,
  book,
  cycles,
  accounts,
  today,
  onClose,
  onPaid,
  onUnauthorized,
}: {
  token: string;
  card: FinancialCard;
  book: CardCurrencyBook;
  cycles: CardBillingCycle[];
  accounts: FinancialAccount[];
  /** Default payment date: today in the financial timezone. */
  today: string;
  onClose: () => void;
  onPaid: (message: string) => void;
  onUnauthorized: () => void;
}) {
  const currency = book.currency;
  const payAccounts = accounts.filter(
    (item) => item.archived_at === null && item.currency === currency,
  );
  const [options, setOptions] = useState<Option[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [cycleId, setCycleId] = useState<number | null>(null);
  const [accountId, setAccountId] = useState(payAccounts[0]?.id ?? 0);
  const [amount, setAmount] = useState('');
  const [occurredOn, setOccurredOn] = useState(today);
  const [description, setDescription] = useState(`Pago ${card.alias}`);
  const [error, setError] = useState<string | null>(null);
  const [amountError, setAmountError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  // One key per distinct payload: a retry of the same payment is idempotent, a changed one is new.
  const attempt = useRef<{ payload: string; key: string } | null>(null);
  // The token rotates while the user types; a reload must not overwrite their choices.
  const prefilled = useRef(false);

  useEffect(() => {
    let active = true;
    Promise.all(
      payableCycles(cycles).map(async (cycle) => ({
        cycle,
        pending: (await getCardObligation(token, card.id, book.id, cycle.id)).obligation,
      })),
    )
      .then((loaded) => {
        if (!active) return;
        const withDebt = loaded.filter((item) => isPositiveAmount(item.pending));
        setOptions(withDebt);
        const first = withDebt[0];
        if (first && !prefilled.current) {
          prefilled.current = true;
          setCycleId(first.cycle.id);
          setAmount(formatCanonicalMoneyInput(first.pending, currency));
        }
      })
      .catch((caught: CardsApiError) => {
        if (!active) return;
        if (caught.status === 401) return onUnauthorized();
        setLoadError(caught.message);
      });
    return () => {
      active = false;
    };
  }, [token, card.id, book.id, cycles, currency, onUnauthorized]);

  const selected = options?.find((item) => item.cycle.id === cycleId) ?? null;

  const chooseCycle = (option: Option) => {
    setCycleId(option.cycle.id);
    setAmount(formatCanonicalMoneyInput(option.pending, currency));
    setError(null);
    setAmountError(null);
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!selected) return;
    if (!accountId) {
      setError(`Necesitas una cuenta activa en ${currency} para pagar.`);
      return;
    }
    const parsed = canonicalMoney(amount, currency);
    if (!parsed.value) {
      setAmountError(parsed.error);
      return;
    }
    if (!occurredOn || !description.trim()) {
      setError('La fecha y la descripción son obligatorias.');
      return;
    }
    const body = {
      account_id: accountId,
      amount: parsed.value,
      occurred_on: occurredOn,
      description: description.trim(),
    };
    const payload = JSON.stringify([selected.cycle.id, body]);
    if (attempt.current?.payload !== payload) {
      attempt.current = { payload, key: crypto.randomUUID() };
    }
    setSubmitting(true);
    setError(null);
    setAmountError(null);
    try {
      await payBillingCycle(token, card.id, selected.cycle.id, {
        ...body,
        idempotency_key: attempt.current.key,
      });
      onPaid(`Pago de ${formatMoney(parsed.value, currency)} registrado en ${card.alias}.`);
    } catch (caught) {
      const apiError = caught as CardsApiError;
      if (apiError.status === 401) return onUnauthorized();
      const message = PAYMENT_ERRORS[apiError.code] ?? apiError.message;
      if (AMOUNT_ERRORS.has(apiError.code)) setAmountError(message);
      else setError(message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <DialogShell
      title={`Pagar ${card.alias}`}
      description={`Pago en ${currency}. Baja tu deuda y el saldo de la cuenta; no cuenta como gasto.`}
      onClose={onClose}
      closeDisabled={submitting}
    >
      {loadError ? (
        <p role="alert" className="text-sm text-rose-700 dark:text-rose-300">
          {loadError}
        </p>
      ) : options === null ? (
        <p role="status" className="text-sm text-muted-foreground">
          Cargando lo pendiente…
        </p>
      ) : options.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          Esta tarjeta no tiene montos pendientes en {currency}.
        </p>
      ) : (
        <form onSubmit={(event) => void submit(event)} className="flex flex-col gap-5">
          <fieldset>
            <legend className="mb-2 text-xs font-bold text-foreground">¿Qué período pagas?</legend>
            <div className="grid gap-2 sm:grid-cols-2">
              {options.map((option) => {
                const active = option.cycle.id === cycleId;
                const billed = option.cycle.status === 'closed';
                return (
                  <button
                    key={option.cycle.id}
                    type="button"
                    aria-pressed={active}
                    disabled={submitting}
                    onClick={() => chooseCycle(option)}
                    className={`rounded-lg border px-3 py-2.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                      active ? 'border-primary bg-primary/10' : 'border-border hover:bg-muted'
                    }`}
                  >
                    <span className="block text-sm font-bold text-foreground">
                      {billed ? 'Facturado' : 'Por facturar'}
                    </span>
                    <span className="block text-xs text-muted-foreground">
                      {formatMoney(option.pending, currency)},{' '}
                      {billed
                        ? `paga hasta el ${formatShortDate(option.cycle.due_on)}`
                        : `cierra el ${formatShortDate(option.cycle.closing_on)}`}
                    </span>
                  </button>
                );
              })}
            </div>
          </fieldset>

          <div className="flex flex-col gap-1.5">
            <label htmlFor="pay-account" className="text-xs font-bold text-foreground">
              ¿Desde qué cuenta pagas?
            </label>
            <select
              id="pay-account"
              value={accountId}
              disabled={submitting || payAccounts.length === 0}
              onChange={(event) => setAccountId(Number(event.target.value))}
              className={FIELD}
            >
              {payAccounts.map((account) => (
                <option key={account.id} value={account.id}>
                  {account.name}
                </option>
              ))}
            </select>
            <p className="text-xs text-muted-foreground">
              {payAccounts.length === 0
                ? `No tienes cuentas activas en ${currency}. Agrega una para pagar esta tarjeta.`
                : `Solo cuentas en ${currency}, la moneda de esta tarjeta.`}
            </p>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <label htmlFor="pay-amount" className="text-xs font-bold text-foreground">
                Monto
              </label>
              <input
                id="pay-amount"
                value={amount}
                inputMode="decimal"
                autoComplete="off"
                disabled={submitting}
                aria-invalid={amountError !== null}
                aria-describedby={
                  amountError ? 'pay-amount-error pay-amount-hint' : 'pay-amount-hint'
                }
                onChange={(event) => {
                  setAmount(formatMoneyInput(event.target.value, currency));
                  setAmountError(null);
                }}
                onBlur={() => setAmount(normalizeMoneyInput(amount, currency))}
                className={`${FIELD} font-bold`}
              />
              {amountError && (
                <p
                  id="pay-amount-error"
                  role="alert"
                  className="text-xs font-semibold text-rose-700 dark:text-rose-300"
                >
                  {amountError}
                </p>
              )}
              <p id="pay-amount-hint" className="text-xs text-muted-foreground">
                {selected
                  ? `Pendiente: ${formatMoney(selected.pending, currency)}. Puedes pagar menos.`
                  : ''}
              </p>
            </div>
            <div className="flex flex-col gap-1.5">
              <label htmlFor="pay-date" className="text-xs font-bold text-foreground">
                Fecha del pago
              </label>
              <input
                id="pay-date"
                type="date"
                value={occurredOn}
                disabled={submitting}
                onChange={(event) => setOccurredOn(event.target.value)}
                className={FIELD}
              />
            </div>
          </div>

          <div className="flex flex-col gap-1.5">
            <label htmlFor="pay-description" className="text-xs font-bold text-foreground">
              Descripción
            </label>
            <input
              id="pay-description"
              value={description}
              maxLength={200}
              disabled={submitting}
              onChange={(event) => setDescription(event.target.value)}
              className={FIELD}
            />
          </div>

          {error && (
            <p
              role="alert"
              className="rounded-lg border border-rose-300 bg-rose-50 px-3 py-2 text-sm text-rose-800 dark:border-rose-800 dark:bg-rose-950/30 dark:text-rose-300"
            >
              {error}
            </p>
          )}

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              className="h-10 rounded-lg border border-input bg-background px-4 text-sm font-semibold text-foreground hover:bg-muted disabled:opacity-50"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={submitting || payAccounts.length === 0}
              className="h-10 rounded-lg bg-primary px-4 text-sm font-bold text-primary-foreground hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {submitting ? 'Pagando…' : 'Registrar pago'}
            </button>
          </div>
        </form>
      )}
    </DialogShell>
  );
}

const FIELD =
  'h-10 w-full rounded-lg border border-input bg-background px-3 text-sm text-foreground shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-60';
