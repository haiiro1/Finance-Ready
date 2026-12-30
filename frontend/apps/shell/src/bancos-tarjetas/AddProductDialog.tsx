import { useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type {
  CurrencyCode,
  FinancialAccount,
  FinancialAccountKind,
  FinancialCard,
  FinancialCardType,
  FinancialInstitution,
} from '@finance-ready/shared-types';
import {
  createAccount,
  createInstitution,
  listAllInstitutions,
  restoreInstitution,
  updateAccount,
} from '../banks/banksApi';
import type { BanksApiError } from '../banks/banksApi';
import {
  COMMON_BANKS,
  OTHER_BANKS,
  detectBankBrand,
  findInstitution,
  freeName,
  normalizeBankName,
} from '../banks/bankBrands';
import { BankLogo } from '../banks/BankLogo';
import {
  createCard,
  createCardOpeningDebt,
  createCurrencyBook,
  listAllBillingCycles,
} from '../cards/cardsApi';
import { subtractAmounts, isPositiveAmount } from '../cards/cardReadings';
import { unpaidStatement } from '../cards/creditBooks';
import { ChoicePills } from '../shell/ChoicePills';
import { BUTTON_PRIMARY, INPUT, INPUT_AMOUNT } from '../shell/classes';
import { DialogActions, DialogShell } from '../shell/DialogShell';
import { DisclosureIcon } from '../shell/DisclosureIcon';
import { FormField } from '../shell/FormField';
import {
  canonicalMoney,
  formatMoneyInput,
  normalizeMoneyInput,
  reformatMoneyInput,
} from '../transactions/money';
import { localToday } from './localToday';
import { ProductChoices } from './ProductChoices';
import type { AddStep } from './ProductChoices';

export type AddedProduct = { kind: 'account' | 'card'; institutionId: number | null };

type AccountType = 'vista' | 'corriente' | 'ahorro' | 'billetera';

const ACCOUNT_TYPES: { value: AccountType; label: string; kind: FinancialAccountKind }[] = [
  { value: 'vista', label: 'CuentaRUT o vista', kind: 'checking' },
  { value: 'corriente', label: 'Corriente', kind: 'checking' },
  { value: 'ahorro', label: 'Ahorro', kind: 'savings' },
  { value: 'billetera', label: 'Billetera digital', kind: 'digital_wallet' },
];

const CARD_TYPES: { value: FinancialCardType; label: string; name: string }[] = [
  { value: 'credit', label: 'Crédito', name: 'Tarjeta de crédito' },
  { value: 'debit', label: 'Débito', name: 'Tarjeta de débito' },
  { value: 'prepaid', label: 'Prepago', name: 'Tarjeta de prepago' },
];

const NETWORKS = ['Visa', 'Mastercard', 'American Express'];
const CURRENCIES: CurrencyCode[] = ['CLP', 'USD', 'EUR'];
const CURRENCY_LABELS: Record<CurrencyCode, string> = {
  CLP: 'Pesos chilenos',
  USD: 'Dólares',
  EUR: 'Euros',
};

const STEP_COPY: Record<AddStep, { title: string; description: string }> = {
  choose: {
    title: '¿Qué quieres agregar?',
    description: 'Elige lo que tienes. Nunca pedimos claves del banco.',
  },
  account: { title: 'Tu cuenta', description: 'Elige tu banco y dinos cuánto tiene hoy.' },
  card: {
    title: 'Tu tarjeta',
    description: 'No pedimos el número completo ni el código de atrás.',
  },
  cash: { title: 'Tu efectivo', description: 'La plata que tienes en la billetera o en la casa.' },
};

function accountBaseName(type: AccountType, bankName: string): string {
  if (type === 'corriente') return 'Cuenta corriente';
  if (type === 'ahorro') return 'Cuenta de ahorro';
  if (type === 'billetera') return 'Billetera digital';
  return detectBankBrand(bankName) === 'banco_estado' ? 'CuentaRUT' : 'Cuenta vista';
}

function errorMessage(error: BanksApiError): string {
  if (error.code === 'account_name_conflict' || error.code === 'card_alias_conflict') {
    return 'Ya usas ese nombre. Escribe otro en Más opciones.';
  }
  return error.message;
}

const isDay = (value: string) =>
  /^\d{1,2}$/.test(value) && Number(value) >= 1 && Number(value) <= 31;

/**
 * One dialog to add an account, a card or cash. The bank is picked inside the form and created
 * behind the scenes when the user does not have it yet.
 */
export function AddProductDialog({
  token,
  initialStep = 'choose',
  initialInstitutionId = null,
  institutions,
  accounts,
  cards,
  emptyCashAccount = null,
  onUnauthorized,
  onClose,
  onSaved,
}: {
  token: string;
  initialStep?: AddStep;
  initialInstitutionId?: number | null;
  institutions: FinancialInstitution[];
  accounts: FinancialAccount[];
  cards: FinancialCard[];
  /** The cash account every user starts with, still at zero: adding cash fills it in. */
  emptyCashAccount?: FinancialAccount | null;
  onUnauthorized: () => void;
  /** `changed` is true when a bank or a card was saved before the user gave up on the rest. */
  onClose: (changed: boolean) => void;
  onSaved: (product: AddedProduct) => void;
}) {
  const [step, setStep] = useState<AddStep>(initialStep);
  const [bankKey, setBankKey] = useState(initialInstitutionId ? `id:${initialInstitutionId}` : '');
  const [otherBank, setOtherBank] = useState('');
  const [accountType, setAccountType] = useState<AccountType>('vista');
  const [cardType, setCardType] = useState<FinancialCardType>('credit');
  const [currency, setCurrency] = useState<CurrencyCode>('CLP');
  const [amount, setAmount] = useState('');
  const [openingOn, setOpeningOn] = useState(localToday);
  const [limit, setLimit] = useState('');
  const [debt, setDebt] = useState('');
  const [billedDebt, setBilledDebt] = useState('');
  const [billedSaved, setBilledSaved] = useState(false);
  const [closingDay, setClosingDay] = useState('');
  const [dueDay, setDueDay] = useState('');
  const [linkedAccountId, setLinkedAccountId] = useState('');
  const [network, setNetwork] = useState('');
  const [lastFour, setLastFour] = useState('');
  const [customName, setCustomName] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // What a failed attempt already saved, so trying again does not repeat it.
  const savedBankIds = useRef(new Map<string, number>());
  const [savedCard, setSavedCard] = useState<{ id: number; institutionId: number } | null>(null);
  const [savedBookId, setSavedBookId] = useState<number | null>(null);
  const debtKey = useRef(crypto.randomUUID());
  const billedKey = useRef(crypto.randomUUID());
  const changed = useRef(false);

  const activeInstitutions = institutions.filter((item) => item.archived_at === null);
  const tiles = [
    ...activeInstitutions.map((item) => ({
      key: `id:${item.id}`,
      name: item.name,
      label: item.alias || item.name,
    })),
    ...COMMON_BANKS.filter((name) => !findInstitution(activeInstitutions, name)).map((name) => ({
      key: `new:${name}`,
      name,
      label: name,
    })),
  ];
  const bankName =
    bankKey === 'other'
      ? otherBank.trim()
      : (tiles.find((tile) => tile.key === bankKey)?.name ?? '');
  const existingBank = bankName
    ? bankKey.startsWith('id:')
      ? (activeInstitutions.find((item) => `id:${item.id}` === bankKey) ?? null)
      : findInstitution(activeInstitutions, bankName)
    : null;
  const debitAccounts = existingBank
    ? accounts.filter(
        (item) =>
          item.archived_at === null &&
          item.institution_id === existingBank.id &&
          (item.kind === 'checking' || item.kind === 'savings'),
      )
    : [];
  const debitAccountId =
    debitAccounts.length === 1 ? String(debitAccounts[0].id) : linkedAccountId || '';
  const needsAccountFirst =
    step === 'card' && cardType === 'debit' && bankName !== '' && debitAccounts.length === 0;

  const fillsCash = step === 'cash' && emptyCashAccount?.currency === currency;
  const suggestedName =
    step === 'card'
      ? freeName(
          network && cardType !== 'prepaid'
            ? `${network} de ${cardType === 'credit' ? 'crédito' : 'débito'}`
            : CARD_TYPES.find((item) => item.value === cardType)!.name,
          bankName,
          cards.map((item) => item.alias),
        )
      : freeName(
          step === 'cash' ? 'Efectivo' : accountBaseName(accountType, bankName),
          step === 'cash' ? '' : bankName,
          accounts
            .filter((item) => !fillsCash || item !== emptyCashAccount)
            .map((item) => item.name),
        );

  function goTo(next: AddStep) {
    setError(null);
    setCustomName('');
    setStep(next);
  }

  function edit(update: () => void) {
    update();
    setError(null);
  }

  function changeCurrency(next: CurrencyCode) {
    edit(() => {
      setAmount((value) => reformatMoneyInput(value, currency, next, true));
      setLimit((value) => reformatMoneyInput(value, currency, next));
      setDebt((value) => reformatMoneyInput(value, currency, next, true));
      setBilledDebt((value) => reformatMoneyInput(value, currency, next, true));
      setCurrency(next);
    });
  }

  async function resolveInstitution(): Promise<number> {
    if (existingBank) return existingBank.id;
    const key = normalizeBankName(bankName);
    const saved = savedBankIds.current.get(key);
    if (saved !== undefined) return saved;
    const reuse = async (item: FinancialInstitution) =>
      item.archived_at === null ? item : restoreInstitution(token, item.id);
    const archived = findInstitution(institutions, bankName);
    let institution: FinancialInstitution;
    try {
      institution = archived
        ? await reuse(archived)
        : await createInstitution(token, { name: bankName });
    } catch (caught) {
      // Another tab may have created it since this page loaded.
      if ((caught as BanksApiError).code !== 'institution_name_conflict') throw caught;
      const match = findInstitution(await listAllInstitutions(token), bankName);
      if (!match) throw caught;
      institution = await reuse(match);
    }
    savedBankIds.current.set(key, institution.id);
    changed.current = true;
    return institution.id;
  }

  function validate(): string | null {
    if (step !== 'cash' && !bankName) {
      return bankKey === 'other' ? 'Escribe el nombre de tu banco.' : 'Elige tu banco.';
    }
    if (step !== 'card') {
      if (!amount.trim()) return 'Escribe cuánto tiene hoy. Si no tiene nada, pon 0.';
      const amountError = canonicalMoney(amount, currency, true).error;
      if (amountError) return amountError;
      return openingOn ? null : 'Elige la fecha de ese monto.';
    }
    if (lastFour && lastFour.length !== 4) return 'Escribe los cuatro últimos números, o ninguno.';
    if (cardType === 'debit' && !debitAccountId) return 'Elige la cuenta de donde saca la plata.';
    if (cardType !== 'credit') return null;
    if (!limit.trim()) return 'Escribe cuánto cupo tiene.';
    const limitError = canonicalMoney(limit, currency).error;
    if (limitError) return limitError;
    const debtError = debt.trim() ? canonicalMoney(debt, currency, true).error : null;
    if (debtError) return debtError;
    if (debt.trim() && billedDebt.trim()) {
      const billed = canonicalMoney(billedDebt, currency, true);
      if (!billed.value) return billed.error;
      const rest = subtractAmounts(canonicalMoney(debt, currency, true).value!, billed.value);
      if (rest.startsWith('-')) return 'Tu estado de cuenta no puede cobrar más de lo que debes.';
    }
    return isDay(closingDay) && isDay(dueDay)
      ? null
      : 'Escribe el día en que cierra y el día en que se paga, entre 1 y 31.';
  }

  async function saveAccount(): Promise<AddedProduct> {
    const institutionId = step === 'cash' ? null : await resolveInstitution();
    const name = customName.trim() || suggestedName;
    const openingAmount = canonicalMoney(amount, currency, true).value!;
    if (fillsCash) {
      await updateAccount(token, emptyCashAccount!.id, {
        name,
        opening_amount: openingAmount,
        opening_on: openingOn,
      });
      return { kind: 'account', institutionId: null };
    }
    await createAccount(token, {
      name,
      kind:
        step === 'cash' ? 'cash' : ACCOUNT_TYPES.find((item) => item.value === accountType)!.kind,
      currency,
      institution_id: institutionId,
      opening_amount: openingAmount,
      opening_on: openingOn,
    });
    return { kind: 'account', institutionId };
  }

  async function saveCard(): Promise<AddedProduct> {
    let card = savedCard;
    if (!card) {
      const institutionId = await resolveInstitution();
      const created = await createCard(token, {
        institution_id: institutionId,
        linked_account_id: cardType === 'debit' ? Number(debitAccountId) : null,
        alias: customName.trim() || suggestedName,
        type: cardType,
        network: network || null,
        last_four: lastFour || null,
        expiration_month: null,
        expiration_year: null,
      });
      card = { id: created.id, institutionId };
      changed.current = true;
      if (cardType !== 'debit') setSavedCard(card);
    }
    if (cardType !== 'debit') {
      const credit = cardType === 'credit';
      let bookId = savedBookId;
      if (bookId === null) {
        const book = await createCurrencyBook(token, card.id, {
          currency,
          credit_limit: credit ? canonicalMoney(limit, currency).value! : null,
          closing_day: credit ? Number(closingDay) : null,
          due_day: credit ? Number(dueDay) : null,
        });
        bookId = book.id;
        setSavedBookId(bookId);
      }
      const owed = credit ? canonicalMoney(debt, currency).value : null;
      const billed = (owed && canonicalMoney(billedDebt, currency).value) || '0';
      if (isPositiveAmount(billed) && !billedSaved) {
        const statement = unpaidStatement(await listAllBillingCycles(token, card.id, bookId));
        await createCardOpeningDebt(token, card.id, {
          card_currency_book_id: bookId,
          ...(statement && { billing_cycle_id: statement.id }),
          amount: billed,
          idempotency_key: billedKey.current,
        });
        setBilledSaved(true);
      }
      const rest = subtractAmounts(owed ?? '0', billed);
      if (isPositiveAmount(rest)) {
        await createCardOpeningDebt(token, card.id, {
          card_currency_book_id: bookId,
          amount: rest,
          idempotency_key: debtKey.current,
        });
      }
    }
    return { kind: 'card', institutionId: card.institutionId };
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
    try {
      onSaved(await (step === 'card' ? saveCard() : saveAccount()));
    } catch (caught) {
      const apiError = caught as BanksApiError;
      if (apiError.status === 401) return onUnauthorized();
      setError(errorMessage(apiError));
      setSubmitting(false);
    }
  }

  const locked = submitting || savedCard !== null;
  const termsLocked = submitting || savedBookId !== null;
  const { title, description } = STEP_COPY[step];
  return (
    <DialogShell
      key={step}
      title={title}
      description={description}
      onClose={() => onClose(changed.current)}
      onBack={step === 'choose' || savedCard ? undefined : () => goTo('choose')}
      closeDisabled={submitting}
      wide
    >
      {step === 'choose' ? (
        <ProductChoices onChoose={goTo} />
      ) : (
        <form onSubmit={submit} noValidate className="flex flex-col gap-6">
          {step !== 'cash' && (
            <Group label="¿De qué banco es?" hideLabel>
              <div className="grid grid-cols-3 gap-2 sm:grid-cols-4 sm:gap-3">
                {tiles.map((tile) => (
                  <button
                    key={tile.key}
                    type="button"
                    aria-pressed={bankKey === tile.key}
                    disabled={locked}
                    onClick={() => edit(() => setBankKey(tile.key))}
                    className={`${tileClass} border-solid ${bankKey === tile.key ? 'border-primary' : 'border-border hover:border-input'}`}
                  >
                    <BankLogo name={tile.name} className="h-8 w-20" />
                    <span className="max-w-full truncate">{tile.label}</span>
                  </button>
                ))}
                <button
                  type="button"
                  aria-pressed={bankKey === 'other'}
                  disabled={locked}
                  onClick={() => edit(() => setBankKey('other'))}
                  className={`${tileClass} ${bankKey === 'other' ? 'border-solid border-primary' : 'border-dashed border-input hover:border-muted-foreground'}`}
                >
                  Otro banco
                </button>
              </div>
              {bankKey === 'other' && (
                <div className="mt-4">
                  <FormField label="¿Cuál?" htmlFor="add-other-bank">
                    <input
                      id="add-other-bank"
                      list="add-other-bank-options"
                      autoFocus
                      autoComplete="off"
                      maxLength={120}
                      value={otherBank}
                      disabled={locked}
                      onChange={(event) => edit(() => setOtherBank(event.target.value))}
                      className={INPUT}
                      placeholder="Ej: Banco Ripley, Mercado Pago"
                    />
                    <datalist id="add-other-bank-options">
                      {OTHER_BANKS.map((name) => (
                        <option key={name} value={name} />
                      ))}
                    </datalist>
                  </FormField>
                </div>
              )}
            </Group>
          )}

          {step === 'account' && (
            <Group label="¿Qué tipo de cuenta es?">
              <ChoicePills
                options={ACCOUNT_TYPES}
                value={accountType}
                disabled={submitting}
                onChange={(value) => edit(() => setAccountType(value))}
              />
            </Group>
          )}

          {step === 'card' && (
            <Group label="¿De qué tipo es?">
              <ChoicePills
                options={CARD_TYPES}
                value={cardType}
                disabled={locked}
                onChange={(value) => edit(() => setCardType(value))}
              />
            </Group>
          )}

          {step !== 'card' && (
            <FormField
              label={step === 'cash' ? '¿Cuánto tienes hoy?' : '¿Cuánto tiene hoy?'}
              htmlFor="add-amount"
            >
              <input
                id="add-amount"
                inputMode="decimal"
                autoComplete="off"
                value={amount}
                disabled={submitting}
                onChange={(event) =>
                  edit(() => setAmount(formatMoneyInput(event.target.value, currency)))
                }
                onBlur={() => setAmount((value) => normalizeMoneyInput(value, currency, true))}
                className={INPUT_AMOUNT}
                placeholder="0"
              />
            </FormField>
          )}

          {step === 'card' && cardType === 'credit' && (
            <>
              <div className="grid grid-cols-2 gap-x-3 gap-y-2 sm:gap-x-4">
                <FormField label="¿Cuánto cupo tiene?" htmlFor="add-limit">
                  <input
                    id="add-limit"
                    inputMode="decimal"
                    autoComplete="off"
                    value={limit}
                    disabled={termsLocked}
                    onChange={(event) =>
                      edit(() => setLimit(formatMoneyInput(event.target.value, currency)))
                    }
                    onBlur={() => setLimit((value) => normalizeMoneyInput(value, currency))}
                    className={INPUT}
                    placeholder={currency === 'CLP' ? '800.000' : '2.500,00'}
                  />
                </FormField>
                <FormField label="¿Cuánto debes hoy?" htmlFor="add-debt">
                  <input
                    id="add-debt"
                    inputMode="decimal"
                    autoComplete="off"
                    value={debt}
                    disabled={submitting}
                    onChange={(event) =>
                      edit(() => {
                        setDebt(formatMoneyInput(event.target.value, currency));
                        debtKey.current = crypto.randomUUID();
                      })
                    }
                    onBlur={() => setDebt((value) => normalizeMoneyInput(value, currency, true))}
                    className={INPUT}
                    placeholder="0"
                  />
                </FormField>
                <p className="col-span-2 text-sm text-muted-foreground">
                  Si no debes nada, déjalo vacío. No cuenta como gasto. No sumes las compras que ya
                  anotaste con “Crédito” en una cuenta: ya se descontaron de ahí.
                </p>
              </div>
              <div className="grid grid-cols-2 gap-x-3 gap-y-2 sm:gap-x-4">
                <FormField label="¿Qué día cierra?" htmlFor="add-closing">
                  <DayInput
                    id="add-closing"
                    value={closingDay}
                    disabled={termsLocked}
                    placeholder="28"
                    onChange={(value) => edit(() => setClosingDay(value))}
                  />
                </FormField>
                <FormField label="¿Qué día se paga?" htmlFor="add-due">
                  <DayInput
                    id="add-due"
                    value={dueDay}
                    disabled={termsLocked}
                    placeholder="10"
                    onChange={(value) => edit(() => setDueDay(value))}
                  />
                </FormField>
                <p className="col-span-2 text-sm text-muted-foreground">
                  Los dos días salen en tu estado de cuenta.
                </p>
              </div>
              {debt.trim() !== '' && (
                <FormField
                  label="¿Cuánto te cobra tu último estado de cuenta?"
                  htmlFor="add-billed-debt"
                  hint="Es lo primero que tienes que pagar. El resto queda para el siguiente. Si ya lo pagaste, déjalo vacío."
                >
                  <input
                    id="add-billed-debt"
                    inputMode="decimal"
                    autoComplete="off"
                    value={billedDebt}
                    disabled={submitting || billedSaved}
                    onChange={(event) =>
                      edit(() => {
                        setBilledDebt(formatMoneyInput(event.target.value, currency));
                        billedKey.current = crypto.randomUUID();
                        debtKey.current = crypto.randomUUID();
                      })
                    }
                    onBlur={() =>
                      setBilledDebt((value) => normalizeMoneyInput(value, currency, true))
                    }
                    className={INPUT}
                    placeholder="0"
                  />
                </FormField>
              )}
            </>
          )}

          {step === 'card' && cardType === 'debit' && debitAccounts.length > 1 && (
            <FormField label="¿De qué cuenta saca la plata?" htmlFor="add-linked-account">
              <select
                id="add-linked-account"
                value={linkedAccountId}
                disabled={submitting}
                onChange={(event) => edit(() => setLinkedAccountId(event.target.value))}
                className={INPUT}
              >
                <option value="">Elige una cuenta</option>
                {debitAccounts.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
              </select>
            </FormField>
          )}
          {step === 'card' && cardType === 'debit' && debitAccounts.length === 1 && (
            <p className="text-muted-foreground">Saca la plata de {debitAccounts[0].name}.</p>
          )}
          {needsAccountFirst ? (
            <div className="flex flex-col items-start gap-3 rounded-xl bg-muted/60 p-4">
              <p>
                La tarjeta de débito usa la plata de una cuenta, y todavía no tienes una de{' '}
                {bankName}. Agrega primero la cuenta y después la tarjeta.
              </p>
              <button type="button" onClick={() => goTo('account')} className={BUTTON_PRIMARY}>
                Agregar la cuenta
              </button>
            </div>
          ) : (
            <>
              <details className="group rounded-xl border">
                <summary className="flex h-12 cursor-pointer items-center px-4 font-semibold text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:text-teal-300">
                  Más opciones
                  <DisclosureIcon />
                </summary>
                <div className="grid gap-4 border-t p-4 sm:grid-cols-2">
                  <FormField label="Nombre" htmlFor="add-name">
                    <input
                      id="add-name"
                      maxLength={120}
                      value={customName}
                      disabled={locked}
                      onChange={(event) => edit(() => setCustomName(event.target.value))}
                      className={INPUT}
                      placeholder={suggestedName}
                    />
                  </FormField>
                  {!(step === 'card' && cardType === 'debit') && (
                    <FormField label="Moneda" htmlFor="add-currency">
                      <select
                        id="add-currency"
                        value={currency}
                        disabled={termsLocked}
                        onChange={(event) => changeCurrency(event.target.value as CurrencyCode)}
                        className={INPUT}
                      >
                        {CURRENCIES.map((code) => (
                          <option key={code} value={code}>
                            {CURRENCY_LABELS[code]}
                          </option>
                        ))}
                      </select>
                    </FormField>
                  )}
                  {step === 'card' ? (
                    <>
                      <FormField label="Marca" htmlFor="add-network">
                        <select
                          id="add-network"
                          value={network}
                          disabled={locked}
                          onChange={(event) => edit(() => setNetwork(event.target.value))}
                          className={INPUT}
                        >
                          <option value="">Sin indicar</option>
                          {NETWORKS.map((name) => (
                            <option key={name}>{name}</option>
                          ))}
                        </select>
                      </FormField>
                      <FormField label="Últimos cuatro números" htmlFor="add-last-four">
                        <input
                          id="add-last-four"
                          inputMode="numeric"
                          autoComplete="off"
                          maxLength={4}
                          value={lastFour}
                          disabled={locked}
                          onChange={(event) =>
                            edit(() => setLastFour(event.target.value.replace(/\D/g, '')))
                          }
                          className={INPUT}
                          placeholder="4242"
                        />
                      </FormField>
                    </>
                  ) : (
                    <FormField
                      label="Fecha de ese monto"
                      htmlFor="add-opening-on"
                      hint="Los movimientos se suman desde ese día."
                    >
                      <input
                        id="add-opening-on"
                        type="date"
                        value={openingOn}
                        disabled={submitting}
                        onChange={(event) => edit(() => setOpeningOn(event.target.value))}
                        className={INPUT}
                      />
                    </FormField>
                  )}
                </div>
              </details>

              {error && (
                <p role="alert" className="font-medium text-rose-700 dark:text-rose-300">
                  {savedCard
                    ? `La tarjeta quedó guardada, pero falta ${savedBookId !== null ? 'anotar lo que debes' : cardType === 'credit' ? 'su cupo' : 'su moneda'}. ${error}`
                    : error}
                </p>
              )}
              <DialogActions>
                <button type="submit" disabled={submitting} className={BUTTON_PRIMARY}>
                  {submitting
                    ? 'Guardando…'
                    : step === 'account'
                      ? 'Guardar cuenta'
                      : step === 'card'
                        ? 'Guardar tarjeta'
                        : 'Guardar efectivo'}
                </button>
              </DialogActions>
            </>
          )}
        </form>
      )}
    </DialogShell>
  );
}

function DayInput({
  onChange,
  ...props
}: Omit<React.InputHTMLAttributes<HTMLInputElement>, 'onChange'> & {
  onChange: (value: string) => void;
}) {
  return (
    <input
      inputMode="numeric"
      autoComplete="off"
      maxLength={2}
      onChange={(event) => onChange(event.target.value.replace(/\D/g, ''))}
      className={INPUT}
      {...props}
    />
  );
}

function Group({
  label,
  hideLabel = false,
  children,
}: {
  label: string;
  hideLabel?: boolean;
  children: ReactNode;
}) {
  return (
    <fieldset className="min-w-0">
      <legend className={hideLabel ? 'sr-only' : 'mb-2 font-semibold text-foreground'}>
        {label}
      </legend>
      {children}
    </fieldset>
  );
}

const tileClass =
  'flex h-19 min-w-0 flex-col items-center justify-center gap-1.5 rounded-[10px] border-2 bg-card px-1 text-[13px] sm:h-20 sm:px-2 sm:text-sm font-semibold text-foreground transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50';
