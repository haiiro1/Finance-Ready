import { useState } from 'react';
import type { CardCurrencyBook, FinancialCard } from '@finance-ready/shared-types';
import { BUTTON_PRIMARY, INPUT_AMOUNT } from '../shell/classes';
import { DialogActions, DialogShell } from '../shell/DialogShell';
import { FormField } from '../shell/FormField';
import { canonicalMoney, formatMoneyInput, normalizeMoneyInput } from '../transactions/money';
import { createCardOpeningDebt, type CardsApiError } from './cardsApi';

/** What a card already owed before its purchases were recorded here. */
export function OpeningDebtDialog({
  token,
  card,
  book,
  onClose,
  onSaved,
  onUnauthorized,
}: {
  token: string;
  card: FinancialCard;
  book: CardCurrencyBook;
  onClose: () => void;
  onSaved: () => void;
  onUnauthorized: () => void;
}) {
  const [amount, setAmount] = useState('');
  const [idempotencyKey, setIdempotencyKey] = useState(() => crypto.randomUUID());
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (submitting) return;
    const parsed = canonicalMoney(amount, book.currency);
    if (!parsed.value) {
      setError(amount.trim() ? parsed.error : 'Escribe cuánto debías.');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await createCardOpeningDebt(token, card.id, {
        card_currency_book_id: book.id,
        amount: parsed.value,
        idempotency_key: idempotencyKey,
      });
      onSaved();
    } catch (caught) {
      const apiError = caught as CardsApiError;
      if (apiError.status === 401) return onUnauthorized();
      setError(
        apiError.code === 'opening_debt_exists'
          ? 'Esta tarjeta ya tiene una deuda anterior anotada. Para cambiarla, anúlala en Movimientos.'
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
        <FormField
          label="¿Cuánto debías?"
          htmlFor="opening-debt"
          hint="No incluyas las compras que ya anotaste."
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
        {error && (
          <p role="alert" className="font-medium text-rose-700 dark:text-rose-300">
            {error}
          </p>
        )}
        <DialogActions>
          <button type="submit" disabled={submitting} className={BUTTON_PRIMARY}>
            {submitting ? 'Guardando…' : 'Guardar deuda'}
          </button>
        </DialogActions>
      </form>
    </DialogShell>
  );
}
