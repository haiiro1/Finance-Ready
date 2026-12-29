import { useEffect, useId, useState } from 'react';
import type { CurrencyCode } from '@finance-ready/shared-types';
import { subtractAmounts } from '../cards/cardReadings';
import { listAllCounterparties } from '../loans/loansApi';
import { canonicalMoney, formatMoney, formatMoneyInput, normalizeMoneyInput } from './money';
import { parseSharedPart, type SharedPartDraft } from './sharedPart';

const fieldClass =
  'h-10 w-full rounded-lg border border-input bg-background px-3 text-sm text-foreground shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-60';

/** "Una parte es de otra persona": the expense keeps your part and the rest becomes a debt to you. */
export function SharedPartFields({
  token,
  draft,
  total,
  currency,
  disabled,
  onChange,
}: {
  token: string | null;
  draft: SharedPartDraft;
  /** The amount as typed in the expense form. */
  total: string;
  currency: CurrencyCode;
  disabled: boolean;
  onChange: (draft: SharedPartDraft) => void;
}) {
  const id = useId();
  const [people, setPeople] = useState<string[]>([]);
  useEffect(() => {
    if (!token || !draft.on) return;
    let active = true;
    listAllCounterparties(token)
      .then((items) => {
        if (active) {
          setPeople(items.filter((item) => item.archived_at === null).map((item) => item.alias));
        }
      })
      // Only suggestions: the name can always be typed.
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [token, draft.on]);

  const totalValue = canonicalMoney(total, currency).value;
  const shared = totalValue ? parseSharedPart(draft, totalValue, currency).shared : undefined;
  return (
    <div className="rounded-lg border border-border px-3 py-1">
      <label className="flex min-h-11 cursor-pointer items-center gap-3 text-sm font-semibold text-foreground">
        <input
          type="checkbox"
          checked={draft.on}
          disabled={disabled}
          onChange={(event) => onChange({ ...draft, on: event.target.checked })}
          className="h-5 w-5 shrink-0 accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        />
        Una parte es de otra persona
      </label>
      {draft.on && (
        <div className="grid gap-3 pb-3 pt-1 sm:grid-cols-2">
          <div className="flex flex-col gap-1.5">
            <label htmlFor={`${id}-person`} className="text-xs font-bold text-foreground">
              ¿De quién?
            </label>
            <input
              id={`${id}-person`}
              list={`${id}-people`}
              autoComplete="off"
              maxLength={120}
              value={draft.person}
              disabled={disabled}
              onChange={(event) => onChange({ ...draft, person: event.target.value })}
              placeholder="Ej: Cami"
              className={fieldClass}
            />
            <datalist id={`${id}-people`}>
              {people.map((name) => (
                <option key={name} value={name} />
              ))}
            </datalist>
          </div>
          <div className="flex flex-col gap-1.5">
            <label htmlFor={`${id}-amount`} className="text-xs font-bold text-foreground">
              ¿Cuánto te debe?
            </label>
            <div className="flex gap-2">
              <input
                id={`${id}-amount`}
                inputMode="decimal"
                autoComplete="off"
                value={draft.amount}
                disabled={disabled}
                onChange={(event) =>
                  onChange({ ...draft, amount: formatMoneyInput(event.target.value, currency) })
                }
                onBlur={() =>
                  onChange({ ...draft, amount: normalizeMoneyInput(draft.amount, currency) })
                }
                className={fieldClass}
              />
              <button
                type="button"
                disabled={disabled || !totalValue}
                onClick={() => onChange({ ...draft, amount: normalizeMoneyInput(total, currency) })}
                className="h-10 shrink-0 rounded-lg border border-input bg-background px-3 text-sm font-semibold text-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
              >
                Todo
              </button>
            </div>
          </div>
          <p role="status" className="text-xs text-muted-foreground sm:col-span-2">
            {shared && totalValue
              ? `${shared.person} te debe ${formatMoney(shared.amount, currency)} y queda en Deudas. Tu gasto es de ${formatMoney(subtractAmounts(totalValue, shared.amount), currency)}.`
              : 'Lo que te deben queda en Deudas y no cuenta como gasto tuyo.'}
          </p>
        </div>
      )}
    </div>
  );
}
