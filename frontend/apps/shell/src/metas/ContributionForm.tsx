import { useState } from 'react';
import type { FormEvent } from 'react';
import type { FinancialAccount, Goal, GoalContributionKind } from '@finance-ready/shared-types';
import { goalError } from '../goals/goalText';
import { addContribution } from '../goals/goalsApi';
import { BUTTON_PRIMARY, INPUT, INPUT_AMOUNT } from '../shell/classes';
import { DialogActions } from '../shell/DialogShell';
import { FormField } from '../shell/FormField';
import { asApiError, useIdempotencyKey } from '../suscripciones/subscriptionUi';
import { canonicalMoney, formatMoney, formatMoneyInput } from '../transactions/money';

const STAYS = 'stays';

export function ContributionForm({
  token,
  goal,
  kind,
  accounts,
  today,
  onSaved,
  onUnauthorized,
}: {
  token: string;
  goal: Goal;
  kind: GoalContributionKind;
  accounts: FinancialAccount[];
  today: string;
  onSaved: (goal: Goal, message: string) => void;
  onUnauthorized: () => void;
}) {
  const deposit = kind === 'deposit';
  const own = accounts.find((item) => item.id === goal.account_id);
  const others =
    own && !own.archived_at
      ? accounts.filter(
          (item) => item.id !== own.id && item.currency === goal.currency && !item.archived_at,
        )
      : [];
  const [amount, setAmount] = useState('');
  const [amountError, setAmountError] = useState<string | null>(null);
  // Never preselected: guessing wrong would leave the balances wrong.
  const [source, setSource] = useState(others.length ? '' : STAYS);
  const [occurredOn, setOccurredOn] = useState(today);
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const keyFor = useIdempotencyKey();
  const other = others.find((item) => String(item.id) === source);

  const effect = other
    ? `Se anota una transferencia de ${deposit ? other.name : own?.name} a ${deposit ? own?.name : other.name}. No cuenta como ${deposit ? 'gasto' : 'ingreso'}.`
    : own?.archived_at
      ? `${own.name} está archivada, así que solo se anota en la meta. Tus saldos no cambian.`
      : source === STAYS
        ? 'Solo se anota en la meta. Tus saldos no cambian.'
        : null;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const parsed = canonicalMoney(amount, goal.currency);
    if (!parsed.value) return setAmountError(parsed.error);
    const body = {
      kind,
      amount: parsed.value,
      occurred_on: occurredOn,
      ...(note.trim() ? { note: note.trim() } : {}),
      ...(other ? { account_id: other.id } : {}),
    };
    setSaving(true);
    setError(null);
    try {
      const result = await addContribution(token, goal.id, {
        ...body,
        idempotency_key: keyFor(body),
      });
      const money = formatMoney(parsed.value, goal.currency);
      onSaved(
        result.goal,
        deposit ? `Aportaste ${money} a ${goal.name}.` : `Retiraste ${money} de ${goal.name}.`,
      );
    } catch (caught) {
      const failure = asApiError(caught);
      if (failure.status === 401) return onUnauthorized();
      if (failure.field === 'amount') setAmountError(goalError(failure));
      else setError(goalError(failure));
      setSaving(false);
    }
  };

  return (
    <form onSubmit={(event) => void submit(event)} className="flex flex-col gap-6">
      <FormField label="Monto" htmlFor="contribution-amount" error={amountError}>
        <input
          id="contribution-amount"
          value={amount}
          inputMode="decimal"
          autoComplete="off"
          placeholder="0"
          autoFocus
          disabled={saving}
          aria-invalid={amountError !== null}
          aria-describedby={amountError ? 'contribution-amount-error' : undefined}
          onChange={(event) => {
            setAmount(formatMoneyInput(event.target.value, goal.currency));
            setAmountError(null);
          }}
          className={INPUT_AMOUNT}
        />
      </FormField>

      {others.length > 0 && own ? (
        <FormField
          label={deposit ? '¿De dónde sale la plata?' : '¿A dónde va la plata?'}
          htmlFor="contribution-account"
          hint={effect}
        >
          <select
            id="contribution-account"
            value={source}
            required
            disabled={saving}
            onChange={(event) => setSource(event.target.value)}
            className={INPUT}
          >
            <option value="" disabled>
              Elige una opción
            </option>
            {others.map((account) => (
              <option key={account.id} value={account.id}>
                {deposit ? 'Desde' : 'A'} {account.name}
              </option>
            ))}
            <option value={STAYS}>
              {deposit ? `Ya está en ${own.name}` : `Se queda en ${own.name}`}
            </option>
          </select>
        </FormField>
      ) : (
        <p className="text-muted-foreground">{effect}</p>
      )}

      <div className="grid gap-6 sm:grid-cols-2 sm:gap-4">
        <FormField label="Fecha" htmlFor="contribution-date">
          <input
            id="contribution-date"
            type="date"
            value={occurredOn}
            max={today}
            required
            disabled={saving}
            onChange={(event) => setOccurredOn(event.target.value)}
            className={INPUT}
          />
        </FormField>
        <FormField label="Nota (opcional)" htmlFor="contribution-note">
          <input
            id="contribution-note"
            value={note}
            maxLength={200}
            autoComplete="off"
            disabled={saving}
            onChange={(event) => setNote(event.target.value)}
            className={INPUT}
          />
        </FormField>
      </div>

      {error && (
        <p role="alert" className="font-medium text-rose-700 dark:text-rose-300">
          {error}
        </p>
      )}
      <DialogActions>
        <button type="submit" disabled={saving} className={BUTTON_PRIMARY}>
          {saving ? 'Guardando…' : deposit ? 'Aportar' : 'Retirar'}
        </button>
      </DialogActions>
    </form>
  );
}
