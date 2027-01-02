import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import type {
  CardBillingCycle,
  CardCurrencyBook,
  CurrencyCode,
  FinancialAccount,
  FinancialCard,
} from '@finance-ready/shared-types';
import { BUTTON_PRIMARY, BUTTON_SECONDARY, INPUT } from '../shell/classes';
import { DialogActions, DialogShell } from '../shell/DialogShell';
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
  currency_mismatch: 'Anota cuánto se descontó de la cuenta, en la moneda de la cuenta.',
  insufficient_funds:
    'La cuenta no tiene plata suficiente. Paga menos, usa otra cuenta o, si tiene línea de crédito, anótala en Cuentas y tarjetas.',
  invalid_currency_scale: 'Revisa los decimales del monto para esta moneda.',
  billing_cycle_not_found: 'Este período ya no está disponible. Cierra y vuelve a intentarlo.',
  idempotency_conflict: 'Este pago ya se estaba procesando. Revisa la deuda antes de reintentar.',
};
const AMOUNT_ERRORS = new Set(['payment_exceeds_outstanding', 'invalid_currency_scale']);

/** "$ 1.043,49 por USD": the rate behind both amounts, to compare with the bank receipt. */
function rateLabel(
  paid: string,
  currency: CurrencyCode,
  charged: string,
  chargedCurrency: CurrencyCode,
): string {
  const rate = Number(charged) / Number(paid);
  return rate >= 1
    ? `${formatMoney(rate.toFixed(2), chargedCurrency)} por ${currency}`
    : `${formatMoney((1 / rate).toFixed(2), currency)} por ${chargedCurrency}`;
}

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
  // Accounts in the card's currency first; the others pay with a currency exchange.
  const active = accounts.filter((item) => item.archived_at === null);
  const payAccounts = [
    ...active.filter((item) => item.currency === currency),
    ...active.filter((item) => item.currency !== currency),
  ];
  const [options, setOptions] = useState<Option[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [cycleId, setCycleId] = useState<number | null>(null);
  const [accountId, setAccountId] = useState(payAccounts[0]?.id ?? 0);
  const [amount, setAmount] = useState('');
  const [charged, setCharged] = useState('');
  const [chargedError, setChargedError] = useState<string | null>(null);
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

  const account = payAccounts.find((item) => item.id === accountId);
  // Set only when the account uses another currency than the card.
  const chargedCurrency = account && account.currency !== currency ? account.currency : null;
  const paidValue = canonicalMoney(amount, currency).value;
  const chargedValue = chargedCurrency ? canonicalMoney(charged, chargedCurrency).value : null;

  const selected = options?.find((item) => item.cycle.id === cycleId) ?? null;

  const chooseCycle = (option: Option) => {
    setCycleId(option.cycle.id);
    setAmount(formatCanonicalMoneyInput(option.pending, currency));
    setCharged('');
    setError(null);
    setAmountError(null);
    setChargedError(null);
  };

  const chooseAccount = (id: number) => {
    setAccountId(id);
    setCharged('');
    setChargedError(null);
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!selected) return;
    if (!accountId) {
      setError('Necesitas una cuenta activa para pagar.');
      return;
    }
    const parsed = canonicalMoney(amount, currency);
    if (!parsed.value) {
      setAmountError(parsed.error);
      return;
    }
    if (chargedCurrency && !chargedValue) {
      setChargedError(
        charged.trim()
          ? canonicalMoney(charged, chargedCurrency).error
          : 'Escribe cuánto se descontó de tu cuenta.',
      );
      return;
    }
    if (!occurredOn || !description.trim()) {
      setError('La fecha y la descripción son obligatorias.');
      return;
    }
    const body = {
      account_id: accountId,
      amount: parsed.value,
      ...(chargedValue && { account_amount: chargedValue }),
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
    setChargedError(null);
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
      if (apiError.field === 'account_amount') setChargedError(message);
      else if (AMOUNT_ERRORS.has(apiError.code)) setAmountError(message);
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
        <form onSubmit={(event) => void submit(event)} className="flex flex-col gap-6">
          <fieldset>
            <legend className="mb-2 font-semibold text-foreground">¿Qué pagas?</legend>
            <div className="grid gap-2 sm:grid-cols-2">
              {options.map((option, index) => {
                const active = option.cycle.id === cycleId;
                const billed = option.cycle.status === 'closed';
                // Oldest first, so the first one is what corresponds now.
                const next = index === 0;
                const late = billed && option.cycle.due_on < today;
                return (
                  <button
                    key={option.cycle.id}
                    type="button"
                    aria-pressed={active}
                    disabled={submitting}
                    onClick={() => chooseCycle(option)}
                    className={`rounded-[10px] border-2 px-4 py-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                      next ? 'sm:col-span-2' : ''
                    } ${active ? 'border-primary bg-primary/10' : 'border-border bg-card hover:border-input'}`}
                  >
                    <span className="block font-semibold text-foreground">
                      {!billed
                        ? next
                          ? 'Lo próximo, todavía no se factura'
                          : 'Adelantar'
                        : next
                          ? 'Te toca pagar'
                          : 'También facturado'}
                    </span>
                    <span className="block text-sm text-muted-foreground">
                      {formatMoney(option.pending, currency)},{' '}
                      {billed
                        ? `${late ? 'venció' : 'paga hasta'} el ${formatShortDate(option.cycle.due_on)}`
                        : `cierra el ${formatShortDate(option.cycle.closing_on)}`}
                    </span>
                  </button>
                );
              })}
            </div>
          </fieldset>

          <div className="flex min-w-0 flex-col gap-2">
            <label htmlFor="pay-account" className="font-semibold text-foreground">
              ¿Desde qué cuenta pagas?
            </label>
            <select
              id="pay-account"
              value={accountId}
              disabled={submitting || payAccounts.length === 0}
              onChange={(event) => chooseAccount(Number(event.target.value))}
              className={INPUT}
            >
              {payAccounts.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.currency === currency ? item.name : `${item.name} (${item.currency})`}
                </option>
              ))}
            </select>
            <p className="text-sm text-muted-foreground">
              {payAccounts.length === 0
                ? 'No tienes cuentas activas. Agrega una para pagar esta tarjeta.'
                : chargedCurrency
                  ? `Esta cuenta está en ${chargedCurrency} y la deuda en ${currency}: anota los dos montos del comprobante.`
                  : 'Puedes usar una cuenta en otra moneda.'}
            </p>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="flex min-w-0 flex-col gap-2">
              <label htmlFor="pay-amount" className="font-semibold text-foreground">
                {chargedCurrency ? `Monto pagado en ${currency}` : 'Monto'}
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
                className={INPUT}
              />
              {amountError && (
                <p
                  id="pay-amount-error"
                  role="alert"
                  className="text-sm font-medium text-rose-700 dark:text-rose-300"
                >
                  {amountError}
                </p>
              )}
              <p id="pay-amount-hint" className="text-sm text-muted-foreground">
                {selected
                  ? `Pendiente: ${formatMoney(selected.pending, currency)}. Puedes pagar menos.`
                  : ''}
              </p>
            </div>
            {chargedCurrency && (
              <div className="flex min-w-0 flex-col gap-2">
                <label htmlFor="pay-charged" className="font-semibold text-foreground">
                  Se descontó en {chargedCurrency}
                </label>
                <input
                  id="pay-charged"
                  value={charged}
                  inputMode="decimal"
                  autoComplete="off"
                  disabled={submitting}
                  aria-invalid={chargedError !== null}
                  aria-describedby={
                    chargedError ? 'pay-charged-error pay-charged-hint' : 'pay-charged-hint'
                  }
                  onChange={(event) => {
                    setCharged(formatMoneyInput(event.target.value, chargedCurrency));
                    setChargedError(null);
                  }}
                  onBlur={() => setCharged(normalizeMoneyInput(charged, chargedCurrency))}
                  className={INPUT}
                />
                {chargedError && (
                  <p
                    id="pay-charged-error"
                    role="alert"
                    className="text-sm font-medium text-rose-700 dark:text-rose-300"
                  >
                    {chargedError}
                  </p>
                )}
                <p id="pay-charged-hint" className="text-sm text-muted-foreground">
                  {paidValue && chargedValue
                    ? `Tipo de cambio: ${rateLabel(paidValue, currency, chargedValue, chargedCurrency)}.`
                    : 'Lo que el banco cobró de verdad en tu cuenta.'}
                </p>
              </div>
            )}
            <div className="flex min-w-0 flex-col gap-2">
              <label htmlFor="pay-date" className="font-semibold text-foreground">
                Fecha del pago
              </label>
              <input
                id="pay-date"
                type="date"
                value={occurredOn}
                disabled={submitting}
                onChange={(event) => setOccurredOn(event.target.value)}
                className={INPUT}
              />
            </div>
          </div>

          <div className="flex min-w-0 flex-col gap-2">
            <label htmlFor="pay-description" className="font-semibold text-foreground">
              Descripción
            </label>
            <input
              id="pay-description"
              value={description}
              maxLength={200}
              disabled={submitting}
              onChange={(event) => setDescription(event.target.value)}
              className={INPUT}
            />
          </div>

          {error && (
            <p role="alert" className="font-medium text-rose-700 dark:text-rose-300">
              {error}
            </p>
          )}

          <DialogActions>
            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              className={`max-sm:hidden ${BUTTON_SECONDARY}`}
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={submitting || payAccounts.length === 0}
              className={BUTTON_PRIMARY}
            >
              {submitting ? 'Pagando…' : 'Registrar pago'}
            </button>
          </DialogActions>
        </form>
      )}
    </DialogShell>
  );
}
