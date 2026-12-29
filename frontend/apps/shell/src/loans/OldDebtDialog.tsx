import { useEffect, useRef, useState } from 'react';
import type {
  CurrencyCode,
  FinancialCounterparty,
  FinancialInstitution,
  LoanDirection,
  LoanObligation,
} from '@finance-ready/shared-types';
import { createInstitution, restoreInstitution } from '../banks/banksApi';
import { COMMON_BANKS, OTHER_BANKS, findInstitution, normalizeBankName } from '../banks/bankBrands';
import { isPositiveAmount, subtractAmounts, sumAmounts } from '../cards/cardReadings';
import { ChoicePills } from '../shell/ChoicePills';
import { BUTTON_PRIMARY, BUTTON_TEXT, INPUT } from '../shell/classes';
import { DialogActions, DialogShell } from '../shell/DialogShell';
import { FormField } from '../shell/FormField';
import { Mascot } from '../shell/Mascot';
import { clearDraft, readDraft, saveDraft } from '../transactions/drafts';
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
type Draft = {
  direction: LoanDirection;
  plan: 'installments' | 'open';
  who: string;
  name: string;
  currency: CurrencyCode;
  amount: string;
  count: string;
  paid: string;
  nextDueOn: string;
  interest: string;
  insurance: string;
  fee: string;
};

const KNOWN_BANKS = [...COMMON_BANKS, ...OTHER_BANKS];

const sameText = (left: string, right: string) =>
  normalizeBankName(left) === normalizeBankName(right);

const wholeNumber = (value: string) => (/^\d{1,3}$/.test(value) ? Number(value) : null);

/**
 * A debt, new or already being paid. Only what is left to pay is recorded: it does not move any
 * account and does not count as income or expense.
 */
export function OldDebtDialog({
  token,
  today,
  draftKey,
  institutions,
  counterparties,
  errorMessage,
  onUnauthorized,
  onClose,
  onSaved,
  onFullForm,
}: {
  token: string;
  today: string;
  /** Where to keep what was typed if the dialog closes without saving. */
  draftKey: string;
  institutions: FinancialInstitution[];
  counterparties: FinancialCounterparty[];
  errorMessage: (error: LoansApiError) => string;
  onUnauthorized: () => void;
  /** `changed` is true when part of the debt was saved before the user gave up. */
  onClose: (changed: boolean) => void;
  onSaved: (message: string) => void;
  /** Loans with a rate, or whose money went through an account, need the complete form. */
  onFullForm: (direction: LoanDirection) => void;
}) {
  const [draft] = useState(() => readDraft<Draft>(draftKey));
  const [direction, setDirection] = useState<LoanDirection>(draft?.direction ?? 'borrowed');
  const [plan, setPlan] = useState<'installments' | 'open'>(draft?.plan ?? 'installments');
  const [who, setWho] = useState(draft?.who ?? '');
  const [name, setName] = useState(draft?.name ?? '');
  const [currency, setCurrency] = useState<CurrencyCode>(draft?.currency ?? 'CLP');
  const [amount, setAmount] = useState(draft?.amount ?? '');
  const [count, setCount] = useState(draft?.count ?? '');
  const [paid, setPaid] = useState(draft?.paid ?? '');
  const [nextDueOn, setNextDueOn] = useState(draft?.nextDueOn ?? '');
  const [interest, setInterest] = useState(draft?.interest ?? '');
  const [insurance, setInsurance] = useState(draft?.insurance ?? '');
  const [fee, setFee] = useState(draft?.fee ?? '');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // What a failed attempt already saved, so trying again does not repeat it.
  const [savedLoan, setSavedLoan] = useState<LoanObligation | null>(null);
  const savedOrigin = useRef<{ who: string; origin: Origin } | null>(null);
  const openingKey = useRef(crypto.randomUUID());

  useEffect(() => {
    saveDraft(draftKey, {
      direction,
      plan,
      who,
      name,
      currency,
      amount,
      count,
      paid,
      nextDueOn,
      interest,
      insurance,
      fee,
    } satisfies Draft);
  }, [
    draftKey,
    direction,
    plan,
    who,
    name,
    currency,
    amount,
    count,
    paid,
    nextDueOn,
    interest,
    insurance,
    fee,
  ]);

  const borrowed = direction === 'borrowed';
  const inInstallments = plan === 'installments';
  const total = inInstallments ? wholeNumber(count) : 1;
  const done = inInstallments ? wholeNumber(paid.trim() || '0') : 0;
  const quota = canonicalMoney(amount, currency).value;
  const remaining =
    quota && total && done !== null && done < total ? timesAmount(quota, total - done) : null;
  const locked = submitting || savedLoan !== null;

  // What each installment charges on top of the debt itself; it is inside the amount typed above.
  const cost = (value: string) =>
    (inInstallments && value.trim() && canonicalMoney(value, currency, true).value) || '0';
  const costs = { interest: cost(interest), insurance: cost(insurance), fee: cost(fee) };
  const principalPart = quota ? subtractAmounts(quota, sumAmounts(Object.values(costs))) : null;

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
    if (!nextDueOn) return 'Elige cuándo vence la próxima cuota.';
    for (const value of [interest, insurance, fee]) {
      const costError = value.trim() && canonicalMoney(value, currency, true).error;
      if (costError) return costError;
    }
    return isPositiveAmount(principalPart!)
      ? null
      : 'El interés, el seguro y la comisión no pueden sumar toda la cuota.';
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
          principal: timesAmount(principalPart!, total!),
          amortization_method: 'none',
          rate: '0',
          rate_period: null,
          cae: null,
          installment_count: total!,
          started_on: firstDueOn && firstDueOn < today ? firstDueOn : today,
          first_due_on: firstDueOn,
          insurance_amount: costs.insurance,
          fee_amount: costs.fee,
          // The schedule only computes interest from a rate, so a known amount goes as another cost.
          other_cost_amount: costs.interest,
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
      clearDraft(draftKey);
      // The list shows the debt without its costs: say how much of the total they are.
      const costsLeft = subtractAmounts(remaining!, timesAmount(principalPart!, total! - done!));
      onSaved(
        `${loan.name} quedó registrada. ${borrowed ? 'Te falta pagar' : 'Te falta cobrar'} ${formatMoney(remaining!, currency)}${isPositiveAmount(costsLeft) ? `, con ${formatMoney(costsLeft, currency)} de interés, seguro y comisión incluidos` : ''}.`,
      );
    } catch (caught) {
      const apiError = caught as LoansApiError;
      if (apiError.status === 401) return onUnauthorized();
      setError(errorMessage(apiError));
      setSubmitting(false);
    }
  }

  const left = remaining && total ? total - done! : 0;
  const summary =
    remaining &&
    (inInstallments
      ? `${borrowed ? 'Te' : 'Le'} ${left === 1 ? 'queda 1 cuota' : `quedan ${left} cuotas`}, ${formatMoney(remaining, currency)} en total.`
      : `${borrowed ? 'Debes' : 'Te deben'} ${formatMoney(remaining, currency)}.`);
  const costFields = [
    { id: 'old-interest', label: 'Interés', value: interest, set: setInterest },
    { id: 'old-insurance', label: 'Seguro', value: insurance, set: setInsurance },
    { id: 'old-fee', label: 'Comisión', value: fee, set: setFee },
  ];
  return (
    <DialogShell
      title="¿Qué deuda anotamos?"
      description="También sirve para las que ya empezaste a pagar."
      onClose={() => {
        // Part of it is already saved as a draft debt: typing it again would repeat it.
        if (savedLoan) clearDraft(draftKey);
        onClose(savedLoan !== null || savedOrigin.current !== null);
      }}
      closeDisabled={submitting}
      wide
    >
      <form onSubmit={submit} noValidate className="flex flex-col gap-6">
        <ChoicePills
          label="¿Quién debe?"
          options={DIRECTIONS}
          value={direction}
          disabled={locked}
          onChange={(value) => edit(() => setDirection(value))}
        />
        <div className="grid gap-x-4 gap-y-5 sm:grid-cols-2">
          <FormField label={borrowed ? '¿A quién le debes?' : '¿Quién te debe?'} htmlFor="old-who">
            <input
              id="old-who"
              list="old-who-options"
              autoComplete="off"
              maxLength={120}
              value={who}
              disabled={locked}
              onChange={(event) => edit(() => setWho(event.target.value))}
              className={INPUT}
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
          </FormField>
          <FormField label="¿Por qué?" htmlFor="old-name">
            <input
              id="old-name"
              autoComplete="off"
              maxLength={120}
              value={name}
              disabled={locked}
              onChange={(event) => edit(() => setName(event.target.value))}
              className={INPUT}
              placeholder="Ej: Notebook"
            />
          </FormField>
        </div>
        <ChoicePills
          label="¿Cómo se paga?"
          options={PLANS}
          value={plan}
          disabled={locked}
          onChange={(value) => edit(() => setPlan(value))}
        />
        <div className="grid grid-cols-2 items-end gap-x-4 gap-y-5">
          <div className={inInstallments ? 'max-sm:col-span-2' : 'col-span-2'}>
            <FormField
              label={inInstallments ? '¿De cuánto es la cuota?' : '¿Cuánto falta por pagar?'}
              htmlFor="old-amount"
            >
              <div className="flex gap-2">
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
                  className={INPUT}
                  placeholder={currency === 'CLP' ? '41.600' : '45,50'}
                />
                <select
                  aria-label="Moneda"
                  value={currency}
                  disabled={locked}
                  onChange={(event) => {
                    const next = event.target.value as CurrencyCode;
                    edit(() => {
                      setAmount((value) => reformatMoneyInput(value, currency, next));
                      for (const field of costFields) {
                        field.set((value) => reformatMoneyInput(value, currency, next, true));
                      }
                      setCurrency(next);
                    });
                  }}
                  className={`${INPUT} w-24! flex-none px-3!`}
                >
                  <option>CLP</option>
                  <option>USD</option>
                  <option>EUR</option>
                </select>
              </div>
            </FormField>
          </div>
          {inInstallments && (
            <>
              <div className="max-sm:col-span-2">
                <FormField label="¿Cuántas cuotas son?" htmlFor="old-count">
                  <input
                    id="old-count"
                    inputMode="numeric"
                    autoComplete="off"
                    maxLength={3}
                    value={count}
                    disabled={locked}
                    onChange={(event) =>
                      edit(() => setCount(event.target.value.replace(/\D/g, '')))
                    }
                    className={INPUT}
                    placeholder="12"
                  />
                </FormField>
              </div>
              <FormField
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
                  className={INPUT}
                  placeholder="0"
                />
              </FormField>
              <FormField label="¿Cuándo vence la próxima?" htmlFor="old-next">
                <input
                  id="old-next"
                  type="date"
                  value={nextDueOn}
                  disabled={locked}
                  onChange={(event) => edit(() => setNextDueOn(event.target.value))}
                  className={`${INPUT} max-sm:px-3`}
                />
              </FormField>
            </>
          )}
        </div>
        <div role="status" className="empty:hidden">
          {summary && <Mascot text={summary} />}
        </div>
        <details
          open={[interest, insurance, fee].some((value) => value.trim()) || undefined}
          className="border-y py-1"
        >
          <summary className={`cursor-pointer py-2.5 ${BUTTON_TEXT}`}>
            Agregar interés, seguro o comisión
          </summary>
          <div className="flex flex-col gap-4 pb-4 pt-2">
            {inInstallments && (
              <>
                <p className="text-muted-foreground">
                  Si sabes qué parte de cada cuota es interés, seguro o comisión, anótala acá. Al
                  pagar, esa parte cuenta como gasto.
                </p>
                <div className="grid gap-4 sm:grid-cols-3">
                  {costFields.map((field) => (
                    <FormField key={field.id} label={field.label} htmlFor={field.id}>
                      <input
                        id={field.id}
                        inputMode="decimal"
                        autoComplete="off"
                        value={field.value}
                        disabled={locked}
                        onChange={(event) =>
                          edit(() => field.set(formatMoneyInput(event.target.value, currency)))
                        }
                        onBlur={() =>
                          field.set((value) => normalizeMoneyInput(value, currency, true))
                        }
                        className={INPUT}
                        placeholder="0"
                      />
                    </FormField>
                  ))}
                </div>
              </>
            )}
            <p className="text-muted-foreground">
              ¿Es un crédito con tasa, o la plata pasó por una de tus cuentas?{' '}
              <button
                type="button"
                disabled={locked}
                onClick={() => onFullForm(direction)}
                className={BUTTON_TEXT}
              >
                Usa el formulario completo
              </button>
            </p>
          </div>
        </details>
        {error && (
          <p role="alert" className="font-medium text-rose-700 dark:text-rose-300">
            {savedLoan
              ? `La deuda quedó como borrador porque algo falló. Intenta de nuevo. ${error}`
              : error}
          </p>
        )}
        <p className="text-sm text-muted-foreground">
          No mueve tus cuentas ni cuenta como gasto. Si cierras antes de guardar, dejamos el
          borrador.
        </p>
        <DialogActions>
          <button
            type="submit"
            disabled={submitting}
            className={`${BUTTON_PRIMARY} min-h-14 sm:flex-1`}
          >
            {submitting ? 'Guardando…' : 'Guardar deuda'}
          </button>
        </DialogActions>
      </form>
    </DialogShell>
  );
}

type Origin = { institution_id: number | null; counterparty_id: number | null };
