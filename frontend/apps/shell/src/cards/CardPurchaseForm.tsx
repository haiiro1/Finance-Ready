import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import type {
  CardBillingCycle,
  CurrencyCode,
  FinancialCategory,
  FinancialEvent,
} from '@finance-ready/shared-types';
import { useAuth } from '../auth/useAuth';
import { NewCategoryInline } from '../transactions/NewCategoryInline';
import {
  canonicalMoney,
  formatMoney,
  formatMoneyInput,
  normalizeMoneyInput,
} from '../transactions/money';
import { shiftMonths } from '../loans/oldDebt';
import { SharedPartFields } from '../transactions/SharedPartFields';
import {
  EMPTY_SHARED_PART,
  parseSharedPart,
  type SharedPartDraft,
} from '../transactions/sharedPart';
import { ChoicePills } from '../shell/ChoicePills';
import { DialogActions } from '../shell/DialogShell';
import { BUTTON_PRIMARY, INPUT } from '../shell/classes';
import { createCardPurchase, listAllBillingCycles, type CardsApiError } from './cardsApi';
import { formatShortDate } from './cardReadings';
import {
  currentOpenCycle,
  installmentsBefore,
  unpaidStatement,
  type CreditBookOption,
} from './creditBooks';

/** What a card purchase shares with any other expense. */
export type PurchaseFields = {
  amount: string;
  categoryId: number;
  occurredOn: string;
  description: string;
  sharedPart: SharedPartDraft;
};

export type CardPurchaseDraft = {
  amount: string | null;
  installments: number;
  /** Installments paid before recording the purchase: they no longer use the credit limit. */
  paidInstallments: number;
  /** When the first installment is due. */
  dueOn: string | null;
};

type CardPurchaseBody = Parameters<typeof createCardPurchase>[2];

const ERROR_MESSAGES: Record<string, string> = {
  billing_cycle_locked:
    'Ese estado de cuenta ya está pagado. Elige el siguiente o revisa los períodos en Cuentas y tarjetas.',
  purchase_outside_cycle: 'La fecha de compra no puede ser posterior al cierre del ciclo actual.',
  credit_limit_exceeded: 'La compra supera el cupo disponible de la tarjeta.',
  installment_amount_too_small: 'El monto es muy chico para tantas cuotas.',
  credit_book_required: 'Solo se pueden registrar compras en cuotas en tarjetas de crédito.',
  category_not_found: 'La categoría seleccionada ya no está disponible.',
  invalid_currency_scale: 'Revisa los decimales permitidos para la moneda de la tarjeta.',
  idempotency_conflict: 'Esta compra ya se envió con otros datos. Vuelve a intentarlo.',
};

const fieldClass = INPUT;

function localToday(): string {
  const today = new Date();
  return `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
}

function formatDate(value: string): string {
  const [year, month, day] = value.split('-').map(Number);
  return new Intl.DateTimeFormat('es-CL', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  })
    .format(new Date(Date.UTC(year ?? 1970, (month ?? 1) - 1, day ?? 1)))
    .replace('.', '');
}

export function CardPurchaseForm({
  books,
  booksLoading = false,
  selectedKey,
  onSelectedKeyChange,
  hideBookSelect = false,
  categories,
  defaultDescription = '',
  submitLabel = 'Registrar compra',
  fixedDescription,
  descriptionLabel = 'Descripción',
  embedded = false,
  onDraftChange,
  onCategoryCreated,
  onSaved,
  onCancel,
  fields,
}: {
  /** Adds a category created inline to the caller's list; without it the "+ Nueva categoría" link is hidden. */
  onCategoryCreated?: (category: FinancialCategory) => void;
  books: CreditBookOption[];
  booksLoading?: boolean;
  selectedKey: string;
  onSelectedKeyChange?: (key: string) => void;
  hideBookSelect?: boolean;
  categories: FinancialCategory[];
  defaultDescription?: string;
  submitLabel?: string;
  /** When set, the description input is hidden and this text is sent instead. */
  fixedDescription?: string;
  /** Renders a <div> instead of a <form>, for use inside another form. */
  embedded?: boolean;
  descriptionLabel?: string;
  /** Receives the canonical amount and installments while typing, for a live summary. */
  onDraftChange?: (draft: CardPurchaseDraft) => void;
  onSaved: (event: FinancialEvent) => void;
  onCancel: () => void;
  /** The form around this one already asks for these: only what is particular to a card is shown. */
  fields?: PurchaseFields;
}) {
  const { token, logout } = useAuth();
  const id = useId();
  const selected = books.find((item) => item.key === selectedKey) ?? null;
  const currency = selected?.book.currency ?? 'CLP';
  const [cycleResult, setCycleResult] = useState<{
    key: string;
    current: CardBillingCycle | null;
    statement: CardBillingCycle | null;
  } | null>(null);
  const loadedCycles = selected && cycleResult?.key === selected.key ? cycleResult : null;
  const cycleLoading = Boolean(token && selected) && cycleResult?.key !== selected?.key;
  const [ownAmount, setAmount] = useState('');
  const amount = fields?.amount ?? ownAmount;
  const [installments, setInstallments] = useState('1');
  // Null until the person corrects the number worked out from the purchase date.
  const [typedPaid, setTypedPaid] = useState<string | null>(null);
  const [ownCategoryId, setCategoryId] = useState(0);
  const chosenCategoryId = fields?.categoryId ?? ownCategoryId;
  // Falls back to the first category until the person picks one that exists.
  const categoryId = categories.some((item) => item.id === chosenCategoryId)
    ? chosenCategoryId
    : (categories[0]?.id ?? 0);
  const [ownOccurredOn, setOccurredOn] = useState(localToday());
  const occurredOn = fields?.occurredOn ?? ownOccurredOn;
  // A statement already closed but not due yet still takes the purchases the bank put in it.
  const [chosenPeriod, setChosenPeriod] = useState<'statement' | 'current' | null>(null);
  const currentCycle = loadedCycles?.current ?? null;
  const statement =
    loadedCycles?.statement &&
    loadedCycles.statement.due_on >= localToday() &&
    occurredOn <= loadedCycles.statement.closing_on
      ? loadedCycles.statement
      : null;
  const period =
    chosenPeriod ??
    (statement && (occurredOn >= statement.period_start || Number(installments) > 1)
      ? 'statement'
      : 'current');
  const cycle = statement && period === 'statement' ? statement : currentCycle;
  const count = Number.parseInt(installments, 10);
  const paidInstallments =
    typedPaid ??
    String(
      cycle && count > 1
        ? Math.min(count, installmentsBefore(cycle, occurredOn, selected?.book.closing_day ?? null))
        : 0,
    );
  const paidCount = count > 1 ? Number(paidInstallments || '0') : 0;
  const firstDueOn =
    cycle && Number.isInteger(paidCount) && paidCount >= 0 && paidCount < count
      ? shiftMonths(cycle.due_on, -paidCount)
      : null;
  const periodQuestion =
    count > 1 ? '¿Cuándo pagas la próxima cuota?' : '¿Cuándo pagas esta compra?';
  const [ownDescription, setDescription] = useState(defaultDescription);
  const description = fields?.description ?? ownDescription;
  const [ownSharedPart, setSharedPart] = useState(EMPTY_SHARED_PART);
  const sharedPart = fields?.sharedPart ?? ownSharedPart;
  // Paying the bank says nothing about being paid back, so this one is always asked.
  const [theirPaid, setTheirPaid] = useState('');
  const theirPaidCount = Number(theirPaid);
  const asksTheirPaid = sharedPart.on && firstDueOn !== null && paidCount > 0;
  const sharedAmount = asksTheirPaid ? canonicalMoney(sharedPart.amount, currency).value : null;
  const sharedPerson = sharedPart.person.trim() || 'esa persona';
  const [interest, setInterest] = useState('');
  const [fee, setFee] = useState('');
  const [costCategoryId, setCostCategoryId] = useState(0);
  const [originalAmount, setOriginalAmount] = useState('');
  const [originalCurrency, setOriginalCurrency] = useState<CurrencyCode>('CLP');
  const [exchangeRate, setExchangeRate] = useState('');
  const [rateSource, setRateSource] = useState('');
  // One body per distinct purchase: retrying it reuses its key, a changed one is a new purchase.
  const attempt = useRef<{ payload: string; body: CardPurchaseBody } | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const cycleKey = selected?.key;
  const cycleCardId = selected?.card.id;
  const cycleBookId = selected?.book.id;
  useEffect(() => {
    if (!token || !cycleKey || cycleCardId === undefined || cycleBookId === undefined) return;
    let cancelled = false;
    listAllBillingCycles(token, cycleCardId, cycleBookId)
      .then((cycles) => {
        if (!cancelled)
          setCycleResult({
            key: cycleKey,
            current: currentOpenCycle(cycles),
            statement: unpaidStatement(cycles),
          });
      })
      .catch(() => {
        if (!cancelled) setCycleResult({ key: cycleKey, current: null, statement: null });
      });
    return () => {
      cancelled = true;
    };
  }, [token, cycleKey, cycleCardId, cycleBookId]);

  useEffect(() => {
    onDraftChange?.({
      amount: amount.trim() ? canonicalMoney(amount, currency).value : null,
      installments: count || 0,
      paidInstallments: firstDueOn ? paidCount : 0,
      dueOn: cycle?.due_on ?? null,
    });
    // onDraftChange is expected to be a stable state setter.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [amount, installments, paidInstallments, currency, cycle?.due_on]);

  const submit = async (formEvent?: FormEvent) => {
    formEvent?.preventDefault();
    const finalDescription = (fixedDescription ?? description).trim();
    setError(null);
    if (!token || !selected) return setError('Selecciona una tarjeta de crédito.');
    if (!cycle)
      return setError(
        'La tarjeta no tiene un ciclo abierto. Revisa sus ciclos en Cuentas y tarjetas.',
      );
    if (!categoryId) return setError('Selecciona la categoría del gasto.');
    const billed = canonicalMoney(amount, currency);
    if (!billed.value) return setError(billed.error);
    const { shared, error: sharedError } = parseSharedPart(sharedPart, billed.value, currency);
    if (sharedError) return setError(sharedError);
    if (!Number.isInteger(count) || count < 1 || count > 60)
      return setError('Las cuotas deben estar entre 1 y 60.');
    if (!Number.isInteger(paidCount) || paidCount < 0 || paidCount >= count)
      return setError(
        `Las cuotas ya pagadas deben estar entre 0 y ${count - 1}. Si pagaste todas, no queda deuda en la tarjeta.`,
      );
    if (!occurredOn || occurredOn > cycle.closing_on) {
      return setError(
        `La fecha de compra debe ser anterior o igual al cierre del ciclo (${formatDate(cycle.closing_on)}).`,
      );
    }
    if (!finalDescription)
      return setError(
        fixedDescription === undefined
          ? 'Escribe una descripción.'
          : 'Escribe un nombre para identificarla.',
      );
    if (
      asksTheirPaid &&
      (!theirPaid.trim() ||
        !Number.isInteger(theirPaidCount) ||
        theirPaidCount < 0 ||
        theirPaidCount >= count)
    )
      return setError(
        `Escribe cuántas cuotas ya te pagó ${sharedPerson}, entre 0 y ${count - 1}. Si ninguna, pon 0.`,
      );
    const interestValue = interest.trim() ? canonicalMoney(interest, currency) : null;
    const feeValue = fee.trim() ? canonicalMoney(fee, currency) : null;
    if (interestValue && !interestValue.value) return setError(interestValue.error);
    if (feeValue && !feeValue.value) return setError(feeValue.error);
    if ((interestValue || feeValue) && !costCategoryId) {
      return setError('Selecciona la categoría del costo financiero (interés o comisión).');
    }
    let conversion = {};
    if (originalAmount.trim() || exchangeRate.trim() || rateSource.trim()) {
      const original = canonicalMoney(originalAmount, originalCurrency);
      if (!original.value) return setError(original.error);
      if (!/^\d+(?:[.,]\d{1,8})?$/.test(exchangeRate.trim())) {
        return setError('Escribe el tipo de cambio con hasta 8 decimales.');
      }
      if (!rateSource.trim()) return setError('Indica la fuente del tipo de cambio.');
      conversion = {
        original_amount: original.value,
        original_currency: originalCurrency,
        exchange_rate: exchangeRate.trim().replace(',', '.'),
        rate_source: rateSource.trim(),
      };
    }
    const purchase = {
      card_currency_book_id: selected.book.id,
      billing_cycle_id: cycle.id,
      category_id: categoryId,
      financial_cost_category_id: interestValue || feeValue ? costCategoryId : null,
      billed_amount: billed.value,
      interest_amount: interestValue?.value ?? null,
      fee_amount: feeValue?.value ?? null,
      installments: count,
      paid_installments: paidCount,
      occurred_on: occurredOn,
      description: finalDescription,
      ...conversion,
      ...(shared && {
        shared: { ...shared, ...(asksTheirPaid && { paid_installments: theirPaidCount }) },
      }),
    };
    const payload = JSON.stringify(purchase);
    if (attempt.current?.payload !== payload) {
      const now = new Date().toISOString();
      attempt.current = {
        payload,
        body: {
          ...purchase,
          ...('original_amount' in conversion && { rate_observed_at: now, converted_at: now }),
          idempotency_key: crypto.randomUUID(),
        },
      };
    }
    setSubmitting(true);
    try {
      const saved = await createCardPurchase(token, selected.card.id, attempt.current.body);
      onSaved(saved);
    } catch (caught) {
      const apiError = caught as CardsApiError;
      if (apiError.status === 401) return logout();
      setError(
        ERROR_MESSAGES[apiError.code] ?? apiError.message ?? 'No se pudo registrar la compra.',
      );
    } finally {
      setSubmitting(false);
    }
  };

  const noBooks = !booksLoading && books.length === 0;

  const body = (
    <>
      {error && (
        <p
          role="alert"
          className="rounded-lg border border-rose-300 bg-rose-50 px-3 py-2 text-sm text-rose-800 dark:border-rose-800 dark:bg-rose-950/30 dark:text-rose-300"
        >
          {error}
        </p>
      )}
      {noBooks && (
        <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-300">
          No tienes tarjetas de crédito activas. Agrega una en Cuentas y tarjetas.
        </p>
      )}
      {!hideBookSelect && (
        <Labeled
          id={`${id}-book`}
          label="Tarjeta de crédito"
          help="Las compras con débito se registran como gasto desde su cuenta."
        >
          <select
            id={`${id}-book`}
            value={selectedKey}
            disabled={submitting || booksLoading}
            onChange={(event) => {
              onSelectedKeyChange?.(event.target.value);
              setChosenPeriod(null);
              setAmount('');
              setSharedPart((current) => ({ ...current, amount: '' }));
            }}
            className={fieldClass}
          >
            <option value="">
              {booksLoading ? 'Cargando tarjetas…' : 'Selecciona una tarjeta'}
            </option>
            {books.map((item) => (
              <option key={item.key} value={item.key}>
                {item.label}
                {item.book.credit_limit
                  ? ` · cupo ${formatMoney(item.book.credit_limit, item.book.currency)}`
                  : ''}
              </option>
            ))}
          </select>
        </Labeled>
      )}
      {statement && currentCycle && (
        <div className="flex flex-col gap-2">
          <p className="font-semibold text-foreground">{periodQuestion}</p>
          <ChoicePills
            label={periodQuestion}
            options={[
              { value: 'statement', label: `El ${formatShortDate(statement.due_on)}` },
              { value: 'current', label: `El ${formatShortDate(currentCycle.due_on)}` },
            ]}
            value={period}
            disabled={submitting}
            onChange={setChosenPeriod}
          />
        </div>
      )}
      {selected && (
        <p role="status" className="text-muted-foreground">
          {cycleLoading ? (
            'Buscando el ciclo de facturación actual…'
          ) : cycle && cycle === statement ? (
            <>
              Sale en el estado de cuenta que cerró el{' '}
              <strong>{formatDate(cycle.closing_on)}</strong>. Si ya anotaste el total de ese
              estado,{' '}
              {count > 1
                ? 'elige la otra fecha: así esta cuota no queda dos veces.'
                : 'no la agregues: quedaría dos veces.'}
            </>
          ) : cycle ? (
            <>
              Se factura en el ciclo actual: cierra el{' '}
              <strong>{formatDate(cycle.closing_on)}</strong> y se paga hasta el{' '}
              <strong>{formatDate(cycle.due_on)}</strong>.
            </>
          ) : (
            'Esta tarjeta no tiene un ciclo abierto. Revisa sus ciclos en Cuentas y tarjetas.'
          )}
        </p>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        {!fields && (
          <Labeled id={`${id}-amount`} label={`Monto de la compra (${currency})`}>
            <input
              id={`${id}-amount`}
              value={amount}
              inputMode="decimal"
              disabled={submitting}
              onChange={(event) => {
                setAmount(formatMoneyInput(event.target.value, currency));
              }}
              onBlur={() => setAmount(normalizeMoneyInput(amount, currency))}
              placeholder={currency === 'CLP' ? '100.000' : '100,00'}
              className={fieldClass}
            />
          </Labeled>
        )}
        <Labeled id={`${id}-installments`} label="Número de cuotas">
          <input
            id={`${id}-installments`}
            type="number"
            min={1}
            max={60}
            value={installments}
            disabled={submitting}
            onChange={(event) => {
              setInstallments(event.target.value);
            }}
            className={fieldClass}
          />
        </Labeled>
        {Number(installments) > 1 && (
          <Labeled
            id={`${id}-paid-installments`}
            label="¿Cuántas ya pagaste?"
            help={
              !cycle
                ? undefined
                : !firstDueOn
                  ? 'Según la fecha, ya la pagaste completa. Corrige el número si te quedan cuotas.'
                  : paidCount > 0
                    ? `Empezaste a pagarla el ${formatDate(firstDueOn)}. ${count - paidCount === 1 ? 'Queda 1 cuota' : `Quedan ${count - paidCount} cuotas`}: solo eso suma a tu deuda y ocupa cupo.`
                    : `La primera cuota se paga el ${formatDate(firstDueOn)}.`
            }
          >
            <input
              id={`${id}-paid-installments`}
              type="number"
              min={0}
              value={paidInstallments}
              disabled={submitting}
              onChange={(event) => setTypedPaid(event.target.value)}
              className={fieldClass}
            />
          </Labeled>
        )}
        {asksTheirPaid && (
          <Labeled
            id={`${id}-their-paid`}
            label={`¿Cuántas ya te pagó ${sharedPerson}?`}
            help={`Al banco ya le pagaste ${paidCount}. Si te las devolvió todas, pon ${paidCount}${sharedAmount ? `: de los ${formatMoney(sharedAmount, currency)} solo queda en Deudas lo que falta` : ''}.`}
          >
            <input
              id={`${id}-their-paid`}
              type="number"
              min={0}
              value={theirPaid}
              disabled={submitting}
              onChange={(event) => setTheirPaid(event.target.value)}
              className={fieldClass}
            />
          </Labeled>
        )}
        {!fields && (
          <>
            <Labeled id={`${id}-category`} label="Categoría del gasto">
              <select
                id={`${id}-category`}
                value={categoryId || ''}
                disabled={submitting}
                onChange={(event) => {
                  setCategoryId(Number(event.target.value));
                }}
                className={fieldClass}
              >
                {categories.length === 0 && <option value="">No hay categorías de gasto</option>}
                {categories.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
              </select>
              {onCategoryCreated && (
                <NewCategoryInline
                  token={token}
                  type="expense"
                  disabled={submitting}
                  onCreated={(category) => {
                    onCategoryCreated(category);
                    setCategoryId(category.id);
                  }}
                />
              )}
            </Labeled>
            <Labeled id={`${id}-date`} label="Fecha de compra">
              <input
                id={`${id}-date`}
                type="date"
                value={occurredOn}
                max={currentCycle?.closing_on}
                disabled={submitting}
                onChange={(event) => {
                  setOccurredOn(event.target.value);
                }}
                className={fieldClass}
              />
            </Labeled>
          </>
        )}
      </div>
      {!fields && fixedDescription === undefined && (
        <Labeled id={`${id}-description`} label={descriptionLabel}>
          <input
            id={`${id}-description`}
            value={description}
            maxLength={200}
            disabled={submitting}
            onChange={(event) => {
              setDescription(event.target.value);
            }}
            placeholder="Ej: Teléfono"
            className={fieldClass}
          />
        </Labeled>
      )}
      {!fields && (
        <SharedPartFields
          token={token}
          draft={sharedPart}
          total={amount}
          currency={currency}
          disabled={submitting}
          onChange={(next) => {
            setSharedPart(next);
          }}
        />
      )}
      <details
        className="rounded-lg border border-border px-3 py-2.5 text-sm"
        open={Boolean(interest || fee) || undefined}
      >
        <summary className="cursor-pointer font-semibold text-foreground">
          Interés y comisión <span className="font-normal text-muted-foreground">· opcional</span>
        </summary>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <Labeled id={`${id}-interest`} label={`Interés total (${currency})`}>
            <input
              id={`${id}-interest`}
              value={interest}
              inputMode="decimal"
              disabled={submitting}
              onChange={(event) => {
                setInterest(formatMoneyInput(event.target.value, currency));
              }}
              className={fieldClass}
            />
          </Labeled>
          <Labeled id={`${id}-fee`} label={`Comisión (${currency})`}>
            <input
              id={`${id}-fee`}
              value={fee}
              inputMode="decimal"
              disabled={submitting}
              onChange={(event) => {
                setFee(formatMoneyInput(event.target.value, currency));
              }}
              className={fieldClass}
            />
          </Labeled>
          <div className="sm:col-span-2">
            <Labeled id={`${id}-cost-category`} label="Categoría del costo financiero">
              <select
                id={`${id}-cost-category`}
                value={costCategoryId || ''}
                disabled={submitting}
                onChange={(event) => {
                  setCostCategoryId(Number(event.target.value));
                }}
                className={fieldClass}
              >
                <option value="">Selecciona una categoría</option>
                {categories.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
              </select>
              {onCategoryCreated && (
                <NewCategoryInline
                  token={token}
                  type="expense"
                  disabled={submitting}
                  onCreated={(category) => {
                    onCategoryCreated(category);
                    setCostCategoryId(category.id);
                  }}
                />
              )}
            </Labeled>
          </div>
        </div>
      </details>
      <details className="rounded-lg border border-border px-3 py-2.5 text-sm">
        <summary className="cursor-pointer font-semibold text-foreground">
          Compra en otra moneda{' '}
          <span className="font-normal text-muted-foreground">· opcional</span>
        </summary>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <Labeled id={`${id}-original`} label="Monto original">
            <input
              id={`${id}-original`}
              value={originalAmount}
              inputMode="decimal"
              disabled={submitting}
              onChange={(event) => {
                setOriginalAmount(formatMoneyInput(event.target.value, originalCurrency));
              }}
              className={fieldClass}
            />
          </Labeled>
          <Labeled id={`${id}-original-currency`} label="Moneda original">
            <select
              id={`${id}-original-currency`}
              value={originalCurrency}
              disabled={submitting}
              onChange={(event) => {
                setOriginalCurrency(event.target.value as CurrencyCode);
                setOriginalAmount('');
              }}
              className={fieldClass}
            >
              <option>CLP</option>
              <option>USD</option>
              <option>EUR</option>
            </select>
          </Labeled>
          <Labeled id={`${id}-rate`} label={`Tipo de cambio (${currency} por unidad original)`}>
            <input
              id={`${id}-rate`}
              value={exchangeRate}
              inputMode="decimal"
              disabled={submitting}
              onChange={(event) => {
                setExchangeRate(event.target.value);
              }}
              className={fieldClass}
            />
          </Labeled>
          <Labeled id={`${id}-rate-source`} label="Fuente del tipo de cambio">
            <input
              id={`${id}-rate-source`}
              value={rateSource}
              maxLength={120}
              disabled={submitting}
              onChange={(event) => {
                setRateSource(event.target.value);
              }}
              placeholder="Ej: estado de cuenta"
              className={fieldClass}
            />
          </Labeled>
        </div>
      </details>
      <p className="text-xs text-muted-foreground">
        Aumenta la deuda de la tarjeta y se registra como gasto. No mueve tus cuentas hasta que
        pagues la tarjeta en Cuentas y tarjetas.
      </p>
      {fields ? (
        <DialogActions>
          <button
            type={embedded ? 'button' : 'submit'}
            onClick={embedded ? () => void submit() : undefined}
            disabled={submitting || !selected || !cycle || categories.length === 0}
            className={`${BUTTON_PRIMARY} min-h-14 sm:flex-1`}
          >
            {submitting ? 'Guardando…' : submitLabel}
          </button>
        </DialogActions>
      ) : (
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            disabled={submitting}
            className="h-10 rounded-lg border border-input bg-background px-4 text-sm font-semibold text-foreground hover:bg-muted disabled:opacity-50"
          >
            Cancelar
          </button>
          <button
            type={embedded ? 'button' : 'submit'}
            onClick={embedded ? () => void submit() : undefined}
            disabled={submitting || !selected || !cycle || categories.length === 0}
            className="h-10 rounded-lg bg-primary px-4 text-sm font-bold text-primary-foreground hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {submitting ? 'Registrando…' : submitLabel}
          </button>
        </div>
      )}
    </>
  );

  return embedded ? (
    <div className="flex flex-1 flex-col gap-4">{body}</div>
  ) : (
    <form onSubmit={(formEvent) => void submit(formEvent)} className={`flex flex-col gap-4`}>
      {body}
    </form>
  );
}

function Labeled({
  id,
  label,
  help,
  children,
}: {
  id: string;
  label: string;
  help?: string;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="font-semibold text-foreground">
        {label}
      </label>
      {children}
      {help && <p className="text-xs text-muted-foreground">{help}</p>}
    </div>
  );
}
