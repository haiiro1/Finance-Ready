import { useEffect, useState } from 'react';
import type {
  CardBillingCycle,
  CardCurrencyBook,
  FinancialCard,
} from '@finance-ready/shared-types';
import { ChoicePills } from '../shell/ChoicePills';
import { BUTTON_PRIMARY, INPUT, INPUT_AMOUNT } from '../shell/classes';
import { DialogActions, DialogShell } from '../shell/DialogShell';
import { FormField } from '../shell/FormField';
import { canonicalMoney, formatMoneyInput, normalizeMoneyInput } from '../transactions/money';
import {
  createCardOpeningDebt,
  listAllBillingCycles,
  updateBillingCycle,
  type CardsApiError,
} from './cardsApi';
import { formatShortDate } from './cardReadings';
import { unpaidStatement } from './creditBooks';

/** What a card already owed before its purchases were recorded here. */
export function OpeningDebtDialog({
  token,
  card,
  book,
  today,
  onClose,
  onSaved,
  onUnauthorized,
}: {
  token: string;
  card: FinancialCard;
  book: CardCurrencyBook;
  today: string;
  onClose: () => void;
  onSaved: () => void;
  onUnauthorized: () => void;
}) {
  const [amount, setAmount] = useState('');
  const [idempotencyKey, setIdempotencyKey] = useState(() => crypto.randomUUID());
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // undefined while loading, null when the last statement is already paid.
  const [statement, setStatement] = useState<CardBillingCycle | null | undefined>(undefined);
  const [chosen, setChosen] = useState<'billed' | 'unbilled' | null>(null);
  const [dueOn, setDueOn] = useState('');
  const billed =
    statement != null && (chosen === 'billed' || (chosen === null && statement.due_on >= today));

  useEffect(() => {
    let cancelled = false;
    listAllBillingCycles(token, card.id, book.id)
      .then((cycles) => {
        if (cancelled) return;
        const last = unpaidStatement(cycles);
        setStatement(last);
        setDueOn(last?.due_on ?? '');
      })
      .catch((caught: CardsApiError) => {
        if (cancelled) return;
        if (caught.status === 401) return onUnauthorized();
        setError(caught.message);
      });
    return () => {
      cancelled = true;
    };
  }, [token, card.id, book.id, onUnauthorized]);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (submitting || statement === undefined) return;
    const parsed = canonicalMoney(amount, book.currency);
    if (!parsed.value) {
      setError(amount.trim() ? parsed.error : 'Escribe cuánto debías.');
      return;
    }
    if (billed && !(dueOn > statement.closing_on)) {
      setError(
        `Elige una fecha de pago posterior al cierre (${formatShortDate(statement.closing_on)}).`,
      );
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      if (billed && dueOn !== statement.due_on) {
        setStatement(
          await updateBillingCycle(token, card.id, book.id, statement.id, { due_on: dueOn }),
        );
      }
      await createCardOpeningDebt(token, card.id, {
        card_currency_book_id: book.id,
        ...(billed && { billing_cycle_id: statement.id }),
        amount: parsed.value,
        idempotency_key: idempotencyKey,
      });
      onSaved();
    } catch (caught) {
      const apiError = caught as CardsApiError;
      if (apiError.status === 401) return onUnauthorized();
      setError(
        apiError.code === 'opening_debt_exists'
          ? 'Ya anotaste lo que debías en ese período. Para cambiarlo, anúlalo en Movimientos.'
          : apiError.message,
      );
      setSubmitting(false);
    }
  }

  return (
    <DialogShell
      title={`Lo que ya debías en ${card.alias}`}
      description="Suma a la deuda de la tarjeta, pero no cuenta como gasto de este mes."
      onClose={onClose}
      closeDisabled={submitting}
    >
      <form onSubmit={submit} noValidate className="flex flex-col gap-6">
        {statement && (
          <div className="flex flex-col gap-2">
            <p className="font-semibold text-foreground">¿Ya te lo facturaron?</p>
            <ChoicePills
              label="¿Ya te lo facturaron?"
              options={[
                { value: 'billed', label: 'Sí, está en mi estado de cuenta' },
                { value: 'unbilled', label: 'Todavía no' },
              ]}
              value={billed ? 'billed' : 'unbilled'}
              disabled={submitting}
              onChange={(value) => {
                setChosen(value);
                setIdempotencyKey(crypto.randomUUID());
                setError(null);
              }}
            />
          </div>
        )}
        <FormField
          label="¿Cuánto debías?"
          htmlFor="opening-debt"
          hint="No incluyas las compras que ya anotaste, tampoco las que marcaste con “Crédito” en una cuenta: ya se descontaron de ahí."
        >
          <input
            id="opening-debt"
            inputMode="decimal"
            autoComplete="off"
            autoFocus
            value={amount}
            disabled={submitting}
            onChange={(event) => {
              setAmount(formatMoneyInput(event.target.value, book.currency));
              setIdempotencyKey(crypto.randomUUID());
              setError(null);
            }}
            onBlur={() => setAmount((value) => normalizeMoneyInput(value, book.currency))}
            className={INPUT_AMOUNT}
            placeholder={book.currency === 'CLP' ? '240.000' : '250,00'}
          />
        </FormField>
        {billed && (
          <FormField
            label="¿Hasta cuándo puedes pagarlo?"
            htmlFor="opening-debt-due"
            hint={`Es el estado que cerró el ${formatShortDate(statement.closing_on)}.`}
          >
            <input
              id="opening-debt-due"
              type="date"
              value={dueOn}
              disabled={submitting}
              onChange={(event) => {
                setDueOn(event.target.value);
                setError(null);
              }}
              className={INPUT}
            />
          </FormField>
        )}
        {error && (
          <p role="alert" className="font-medium text-rose-700 dark:text-rose-300">
            {error}
          </p>
        )}
        <DialogActions>
          <button
            type="submit"
            disabled={submitting || statement === undefined}
            className={BUTTON_PRIMARY}
          >
            {submitting ? 'Guardando…' : 'Guardar deuda'}
          </button>
        </DialogActions>
      </form>
    </DialogShell>
  );
}
