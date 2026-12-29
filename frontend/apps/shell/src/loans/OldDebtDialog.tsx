import { useRef, useState } from 'react';
import type {
  CurrencyCode,
  FinancialCounterparty,
  FinancialInstitution,
  LoanDirection,
  LoanObligation,
} from '@finance-ready/shared-types';
import { createInstitution, restoreInstitution } from '../banks/banksApi';
import { COMMON_BANKS, OTHER_BANKS, findInstitution, normalizeBankName } from '../banks/bankBrands';
import { DialogShell } from '../shell/DialogShell';
import { Field, Pills } from '../shell/FormControls';
import { inputClass, primaryClass } from '../shell/formClasses';
import {
  canonicalMoney,
  formatMoney,
  formatMoneyInput,
  normalizeMoneyInput,
  reformatMoneyInput,
} from '../transactions/money';
import {
  activateLoan,
  createCounterparty,
  createLoan,
  disburseLoan,
  type LoansApiError,
} from './loansApi';
import { shiftMonths, timesAmount } from './oldDebt';

const DIRECTIONS: { value: LoanDirection; label: string }[] = [
  { value: 'borrowed', label: 'Yo debo' },
  { value: 'lent', label: 'Me deben' },
];
const PLANS: { value: 'installments' | 'open'; label: string }[] = [
  { value: 'installments', label: 'En cuotas' },
  { value: 'open', label: 'Sin cuotas fijas' },
];
const KNOWN_BANKS = [...COMMON_BANKS, ...OTHER_BANKS];

const sameText = (left: string, right: string) =>
  normalizeBankName(left) === normalizeBankName(right);

const wholeNumber = (value: string) => (/^\d{1,3}$/.test(value) ? Number(value) : null);

/**
 * A debt that existed before the app. Only what is left to pay is recorded: it does not move any
 * account and does not count as income or expense.
 */
export function OldDebtDialog({
  token,
  today,
  initialDirection,
  institutions,
  counterparties,
  errorMessage,
  onUnauthorized,
  onClose,
  onSaved,
}: {
  token: string;
  today: string;
  initialDirection: LoanDirection;
  institutions: FinancialInstitution[];
  counterparties: FinancialCounterparty[];
  errorMessage: (error: LoansApiError) => string;
  onUnauthorized: () => void;
  /** `changed` is true when part of the debt was saved before the user gave up. */
  onClose: (changed: boolean) => void;
  onSaved: (loan: LoanObligation, message: string) => void;
}) {
  const [direction, setDirection] = useState<LoanDirection>(initialDirection);
  const [plan, setPlan] = useState<'installments' | 'open'>('installments');
  const [who, setWho] = useState('');
  const [name, setName] = useState('');
  const [currency, setCurrency] = useState<CurrencyCode>('CLP');
  const [amount, setAmount] = useState('');
  const [count, setCount] = useState('');
  const [paid, setPaid] = useState('');
  const [nextDueOn, setNextDueOn] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // What a failed attempt already saved, so trying again does not repeat it.
  const [savedLoan, setSavedLoan] = useState<LoanObligation | null>(null);
  const savedOrigin = useRef<{ who: string; origin: Origin } | null>(null);
  const openingKey = useRef(crypto.randomUUID());

  const borrowed = direction === 'borrowed';
  const inInstallments = plan === 'installments';
  const total = inInstallments ? wholeNumber(count) : 1;
  const done = inInstallments ? wholeNumber(paid.trim() || '0') : 0;
  const quota = canonicalMoney(amount, currency).value;
  const remaining =
    quota && total && done !== null && done < total ? timesAmount(quota, total - done) : null;
  const locked = submitting || savedLoan !== null;

  function edit(update: () => void) {
    update();
    setError(null);
  }

  function validate(): string | null {
    if (!who.trim()) return borrowed ? 'Escribe a quién le debes.' : 'Escribe quién te debe.';
    if (!name.trim()) return 'Escribe por qué es la deuda.';
    if (!amount.trim()) {
      return inInstallments ? 'Escribe de cuánto es la cuota.' : 'Escribe cuánto falta por pagar.';
    }
    const amountError = canonicalMoney(amount, currency).error;
    if (amountError) return amountError;
    if (!inInstallments) return null;
    if (!total || total > 600) return 'Escribe cuántas cuotas son en total, entre 1 y 600.';
    if (done === null) return 'Escribe cuántas cuotas están pagadas. Si ninguna, pon 0.';
    if (done >= total) return 'Si ya se pagaron todas las cuotas, no queda deuda que registrar.';
    return nextDueOn ? null : 'Elige cuándo vence la próxima cuota.';
  }

  async function resolveOrigin(): Promise<Origin> {
    const typed = who.trim();
    if (savedOrigin.current?.who === `${direction}:${typed}`) return savedOrigin.current.origin;
    const person = counterparties.find(
      (item) => item.archived_at === null && sameText(item.alias, typed),
    );
    const bank = borrowed ? findInstitution(institutions, typed) : null;
    let origin: Origin;
    if (person) origin = { institution_id: null, counterparty_id: person.id };
    else if (bank) {
      if (bank.archived_at !== null) await restoreInstitution(token, bank.id);
      origin = { institution_id: bank.id, counterparty_id: null };
    } else if (borrowed && KNOWN_BANKS.some((item) => sameText(item, typed))) {
      const created = await createInstitution(token, { name: typed });
      origin = { institution_id: created.id, counterparty_id: null };
    } else {
      const created = await createCounterparty(token, typed);
      origin = { institution_id: null, counterparty_id: created.id };
    }
    savedOrigin.current = { who: `${direction}:${typed}`, origin };
    return origin;
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (submitting) return;
    const problem = validate();
    if (problem) {
      setError(problem);
      return;
    }
    setSubmitting(true);
    setError(null);
    const paidCount = done!;
    const firstDueOn = inInstallments ? shiftMonths(nextDueOn, -paidCount) : null;
    try {
      let loan = savedLoan;
      if (!loan) {
        loan = await createLoan(token, {
          direction,
          ...(await resolveOrigin()),
          name: name.trim(),
          currency,
          principal: timesAmount(quota!, total!),
          amortization_method: 'none',
          rate: '0',
          rate_period: null,
          cae: null,
          installment_count: total!,
          started_on: firstDueOn && firstDueOn < today ? firstDueOn : today,
          first_due_on: firstDueOn,
          insurance_amount: '0',
          fee_amount: '0',
          other_cost_amount: '0',
        });
        setSavedLoan(loan);
      }
      await activateLoan(token, loan.id);
      await disburseLoan(token, loan.id, {
        mode: 'opening',
        account_id: null,
        paid_installments: paidCount,
        next_due_on: inInstallments ? nextDueOn : null,
        occurred_on: today,
        description: loan.name,
        idempotency_key: openingKey.current,
      });
      onSaved(
        loan,
        `${loan.name} quedó registrada. ${borrowed ? 'Te falta pagar' : 'Te falta cobrar'} ${formatMoney(remaining!, currency)}.`,
      );
    } catch (caught) {
      const apiError = caught as LoansApiError;
      if (apiError.status === 401) return onUnauthorized();
      setError(errorMessage(apiError));
      setSubmitting(false);
    }
  }

  const left = remaining && total ? total - done! : 0;
  return (
    <DialogShell
      title="Una deuda que ya venías pagando"
      description="Anotamos solo lo que falta. No mueve tus cuentas ni cuenta como gasto de este mes."
      onClose={() => onClose(savedLoan !== null || savedOrigin.current !== null)}
      closeDisabled={submitting}
    >
      <form onSubmit={submit} noValidate className="flex flex-col gap-5">
        <fieldset className="min-w-0">
          <legend className="sr-only">¿Quién debe?</legend>
          <Pills
            options={DIRECTIONS}
            value={direction}
            disabled={locked}
            onChange={(value) => edit(() => setDirection(value))}
          />
        </fieldset>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={borrowed ? '¿A quién le debes?' : '¿Quién te debe?'} htmlFor="old-who">
            <input
              id="old-who"
              list="old-who-options"
              autoComplete="off"
              maxLength={120}
              value={who}
              disabled={locked}
              onChange={(event) => edit(() => setWho(event.target.value))}
              className={inputClass}
              placeholder={borrowed ? 'Ej: Falabella, mi tía' : 'Ej: Cami'}
            />
            <datalist id="old-who-options">
              {[
                ...new Set([
                  ...counterparties
                    .filter((item) => item.archived_at === null)
                    .map((item) => item.alias),
                  ...(borrowed ? [...institutions.map((item) => item.name), ...KNOWN_BANKS] : []),
                ]),
              ].map((option) => (
                <option key={option} value={option} />
              ))}
            </datalist>
          </Field>
          <Field label="¿Por qué?" htmlFor="old-name">
            <input
              id="old-name"
              autoComplete="off"
              maxLength={120}
              value={name}
              disabled={locked}
              onChange={(event) => edit(() => setName(event.target.value))}
              className={inputClass}
              placeholder="Ej: Notebook"
            />
          </Field>
        </div>
        <fieldset className="min-w-0">
          <legend className="mb-2 font-semibold text-foreground">¿Cómo se paga?</legend>
          <Pills
            options={PLANS}
            value={plan}
            disabled={locked}
            onChange={(value) => edit(() => setPlan(value))}
          />
        </fieldset>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label={inInstallments ? '¿De cuánto es la cuota?' : '¿Cuánto falta por pagar?'}
            htmlFor="old-amount"
          >
            <input
              id="old-amount"
              inputMode="decimal"
              autoComplete="off"
              value={amount}
              disabled={locked}
              onChange={(event) =>
                edit(() => setAmount(formatMoneyInput(event.target.value, currency)))
              }
              onBlur={() => setAmount((value) => normalizeMoneyInput(value, currency))}
              className={inputClass}
              placeholder={currency === 'CLP' ? '41.600' : '45,50'}
            />
          </Field>
          <Field label="Moneda" htmlFor="old-currency">
            <select
              id="old-currency"
              value={currency}
              disabled={locked}
              onChange={(event) => {
                const next = event.target.value as CurrencyCode;
                edit(() => {
                  setAmount((value) => reformatMoneyInput(value, currency, next));
                  setCurrency(next);
                });
              }}
              className={inputClass}
            >
              <option value="CLP">Pesos chilenos</option>
              <option value="USD">Dólares</option>
              <option value="EUR">Euros</option>
            </select>
          </Field>
          {inInstallments && (
            <>
              <Field label="¿Cuántas cuotas son?" htmlFor="old-count">
                <input
                  id="old-count"
                  inputMode="numeric"
                  autoComplete="off"
                  maxLength={3}
                  value={count}
                  disabled={locked}
                  onChange={(event) => edit(() => setCount(event.target.value.replace(/\D/g, '')))}
                  className={inputClass}
                  placeholder="12"
                />
              </Field>
              <Field
                label={borrowed ? '¿Cuántas ya pagaste?' : '¿Cuántas ya te pagó?'}
                htmlFor="old-paid"
              >
                <input
                  id="old-paid"
                  inputMode="numeric"
                  autoComplete="off"
                  maxLength={3}
                  value={paid}
                  disabled={locked}
                  onChange={(event) => edit(() => setPaid(event.target.value.replace(/\D/g, '')))}
                  className={inputClass}
                  placeholder="3"
                />
              </Field>
              <Field label="¿Cuándo vence la próxima?" htmlFor="old-next" className="sm:col-span-2">
                <input
                  id="old-next"
                  type="date"
                  value={nextDueOn}
                  disabled={locked}
                  onChange={(event) => edit(() => setNextDueOn(event.target.value))}
                  className={inputClass}
                />
              </Field>
            </>
          )}
        </div>
        {remaining && (
          <p
            role="status"
            className="rounded-xl bg-muted/60 px-4 py-3 font-semibold text-foreground"
          >
            {inInstallments
              ? `${borrowed ? 'Te' : 'Le'} ${left === 1 ? 'queda 1 cuota' : `quedan ${left} cuotas`}, ${formatMoney(remaining, currency)} en total`
              : `${borrowed ? 'Debes' : 'Te deben'} ${formatMoney(remaining, currency)}`}
          </p>
        )}
        {error && (
          <p role="alert" className="font-medium text-rose-700 dark:text-rose-300">
            {savedLoan
              ? `La deuda quedó como borrador porque algo falló. Intenta de nuevo. ${error}`
              : error}
          </p>
        )}
        <button type="submit" disabled={submitting} className={`${primaryClass} w-full`}>
          {submitting ? 'Guardando…' : 'Guardar deuda'}
        </button>
      </form>
    </DialogShell>
  );
}

type Origin = { institution_id: number | null; counterparty_id: number | null };
