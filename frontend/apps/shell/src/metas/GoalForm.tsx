import { useState } from 'react';
import type { FormEvent } from 'react';
import type { CurrencyCode, FinancialAccount, Goal } from '@finance-ready/shared-types';
import { isPositiveAmount, subtractAmounts } from '../cards/cardReadings';
import { goalError, monthlyPreview } from '../goals/goalText';
import { createGoal, updateGoal } from '../goals/goalsApi';
import { ChoicePills } from '../shell/ChoicePills';
import { BUTTON_PRIMARY, INPUT, INPUT_AMOUNT } from '../shell/classes';
import { DialogActions } from '../shell/DialogShell';
import { FormField } from '../shell/FormField';
import { asApiError, formatDate } from '../suscripciones/subscriptionUi';
import {
  canonicalMoney,
  formatCanonicalMoneyInput,
  formatMoney,
  formatMoneyInput,
  reformatMoneyInput,
} from '../transactions/money';

const CURRENCIES = (['CLP', 'USD', 'EUR'] as const).map((value) => ({ value, label: value }));

export function GoalForm({
  token,
  goal,
  accounts,
  today,
  onSaved,
  onUnauthorized,
}: {
  token: string;
  goal?: Goal;
  accounts: FinancialAccount[];
  today: string;
  onSaved: (goal: Goal) => void;
  onUnauthorized: () => void;
}) {
  const [name, setName] = useState(goal?.name ?? '');
  const [currency, setCurrency] = useState<CurrencyCode>(goal?.currency ?? 'CLP');
  const [amount, setAmount] = useState(
    goal ? formatCanonicalMoneyInput(goal.target_amount, goal.currency) : '',
  );
  const [targetOn, setTargetOn] = useState(goal?.target_on ?? '');
  const [accountId, setAccountId] = useState(goal?.account_id ?? 0);
  const [amountError, setAmountError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const options = accounts.filter(
    (item) => item.currency === currency && (!item.archived_at || item.id === goal?.account_id),
  );
  const target = canonicalMoney(amount, currency).value;
  const missing = target && subtractAmounts(target, goal?.saved_amount ?? '0');
  const preview =
    missing && isPositiveAmount(missing) && targetOn > today
      ? `Para llegar el ${formatDate(targetOn)} tendrías que apartar ${formatMoney(
          monthlyPreview(missing, currency, today, targetOn),
          currency,
        )} al mes.`
      : null;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const parsed = canonicalMoney(amount, currency);
    if (!parsed.value) return setAmountError(parsed.error);
    if (!name.trim()) return setError('Ponle un nombre a la meta.');
    setSaving(true);
    setError(null);
    const body = {
      name: name.trim(),
      target_amount: parsed.value,
      currency,
      target_on: targetOn || null,
      account_id: accountId || null,
    };
    try {
      onSaved(await (goal ? updateGoal(token, goal.id, body) : createGoal(token, body)));
    } catch (caught) {
      const failure = asApiError(caught);
      if (failure.status === 401) return onUnauthorized();
      setError(goalError(failure));
      setSaving(false);
    }
  };

  return (
    <form onSubmit={(event) => void submit(event)} className="flex flex-col gap-6">
      <FormField label="¿Qué quieres lograr?" htmlFor="goal-name">
        <input
          id="goal-name"
          value={name}
          maxLength={120}
          required
          autoComplete="off"
          placeholder="Viaje a Japón"
          disabled={saving}
          onChange={(event) => setName(event.target.value)}
          className={INPUT}
        />
      </FormField>

      <FormField label="¿Cuánto necesitas juntar?" htmlFor="goal-amount" error={amountError}>
        <input
          id="goal-amount"
          value={amount}
          inputMode="decimal"
          autoComplete="off"
          placeholder="0"
          disabled={saving}
          aria-invalid={amountError !== null}
          aria-describedby={amountError ? 'goal-amount-error' : undefined}
          onChange={(event) => {
            setAmount(formatMoneyInput(event.target.value, currency));
            setAmountError(null);
          }}
          className={INPUT_AMOUNT}
        />
        {goal?.has_contributions ? (
          <p className="text-sm text-muted-foreground">
            En {currency}. La moneda no cambia cuando ya hay aportes.
          </p>
        ) : (
          <ChoicePills
            label="Moneda"
            options={CURRENCIES}
            value={currency}
            disabled={saving}
            onChange={(next) => {
              setAmount(reformatMoneyInput(amount, currency, next));
              setCurrency(next);
              setAccountId(0);
            }}
          />
        )}
      </FormField>

      <FormField
        label="¿Para cuándo? (opcional)"
        htmlFor="goal-date"
        hint={preview ?? 'Con una fecha te decimos cuánto apartar cada mes.'}
      >
        <input
          id="goal-date"
          type="date"
          value={targetOn}
          disabled={saving}
          onChange={(event) => setTargetOn(event.target.value)}
          className={INPUT}
        />
      </FormField>

      <FormField
        label="¿Dónde vas a guardar esta plata?"
        htmlFor="goal-account"
        hint={
          goal?.has_contributions && accountId !== (goal.account_id ?? 0)
            ? 'Cambiar la cuenta no mueve la plata que ya aportaste.'
            : accountId
              ? 'Si aportas desde otra cuenta, se anota la transferencia y se actualizan tus saldos.'
              : 'Sin una cuenta propia, los aportes solo se anotan y tus saldos no cambian.'
        }
      >
        <select
          id="goal-account"
          value={accountId}
          disabled={saving}
          onChange={(event) => setAccountId(Number(event.target.value))}
          className={INPUT}
        >
          <option value={0}>En ninguna cuenta en especial</option>
          {options.map((account) => (
            <option key={account.id} value={account.id}>
              {account.name}
              {account.archived_at ? ' (archivada)' : ''}
            </option>
          ))}
        </select>
      </FormField>

      {error && (
        <p role="alert" className="font-medium text-rose-700 dark:text-rose-300">
          {error}
        </p>
      )}
      <DialogActions>
        <button type="submit" disabled={saving} className={BUTTON_PRIMARY}>
          {saving ? 'Guardando…' : goal ? 'Guardar cambios' : 'Crear meta'}
        </button>
      </DialogActions>
    </form>
  );
}
