import {
  cloneElement,
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react';
import type {
  CardBillingCycle,
  CurrencyCode,
  FinancialAccount,
  FinancialCategory,
  FinancialCounterparty,
  FinancialInstitution,
  LoanAmortizationMethod,
  LoanCreateRequest,
  LoanDirection,
  LoanInstallment,
  LoanObligation,
  LoanPrepaymentPreview,
  LoanPrepaymentStrategy,
  LoanDisbursementMode,
  LoanRatePeriod,
  LoanSchedule,
} from '@finance-ready/shared-types';
import { Card } from '@finance-ready/ui-kit';
import { Link } from 'react-router-dom';
import { useAuth } from '../auth/useAuth';
import { listAllAccounts, listAllInstitutions } from '../banks/banksApi';
import { CardPurchaseForm, type CardPurchaseDraft } from '../cards/CardPurchaseForm';
import {
  currentOpenCycle,
  useCardSnapshots,
  useCreditBooks,
  type CreditBookOption,
} from '../cards/creditBooks';
import {
  createCardCashAdvance,
  getCardObligation,
  listAllBillingCycles,
  type CardsApiError,
} from '../cards/cardsApi';
import { listFinancialCategories } from '../transactions/categoriesApi';
import { NewCategoryInline } from '../transactions/NewCategoryInline';
import {
  canonicalMoney,
  formatCanonicalMoneyInput,
  formatMoneyInput,
  normalizeMoneyInput,
  reformatMoneyInput,
} from '../transactions/money';
import {
  activateLoan,
  archiveLoan,
  cancelLoan,
  confirmPrepayment,
  createCounterparty,
  createLoan,
  disburseLoan,
  listAllCounterparties,
  listAllInstallments,
  listAllLoans,
  payLoan,
  previewLoanSchedule,
  previewPrepayment,
  restoreLoan,
  updateLoan,
  type LoansApiError,
} from './loansApi';
import { OldDebtDialog } from './OldDebtDialog';

type TabId = 'overview' | 'borrowed' | 'lent';
type LoadPhase = 'loading' | 'loaded' | 'error';
type OriginType = 'institution' | 'person';

type LoanFormState = {
  mode: 'closed' | 'create' | 'edit';
  draftId: number | null;
  direction: LoanDirection;
  originType: OriginType;
  institutionId: string;
  counterpartyAlias: string;
  name: string;
  currency: CurrencyCode;
  principal: string;
  amortizationMethod: LoanAmortizationMethod;
  rate: string;
  ratePeriod: LoanRatePeriod;
  cae: string;
  installmentCount: string;
  startedOn: string;
  noDueDate: boolean;
  firstDueOn: string;
  insuranceAmount: string;
  feeAmount: string;
  otherCostAmount: string;
  disbursementMode: LoanDisbursementMode;
  disbursementAccountId: string;
  disbursementCategoryId: string;
  disbursementKey: string;
  /** Lent money that came from a credit card cash advance: credit book key, '' when it came from the account. */
  advanceCardKey: string;
  advanceInstallments: string;
  advanceInterest: string;
  advanceFee: string;
  advanceCostCategoryId: string;
  submitting: boolean;
  error: string | null;
};

type PaymentFormState = {
  loanId: number | null;
  idempotencyKey: string;
  installmentId: string;
  accountId: string;
  principal: string;
  interest: string;
  insurance: string;
  fee: string;
  other: string;
  categoryId: string;
  occurredOn: string;
  description: string;
  submitting: boolean;
  error: string | null;
};

type DisbursementFormState = {
  loanId: number | null;
  idempotencyKey: string;
  mode: LoanDisbursementMode;
  accountId: string;
  categoryId: string;
  occurredOn: string;
  submitting: boolean;
  error: string | null;
};

type PrepaymentFormState = {
  loanId: number | null;
  idempotencyKey: string;
  accountId: string;
  afterSequence: string;
  effectiveOn: string;
  amount: string;
  accruedInterest: string;
  fee: string;
  strategy: LoanPrepaymentStrategy;
  categoryId: string;
  submitting: boolean;
  error: string | null;
};

const CURRENCIES: CurrencyCode[] = ['CLP', 'USD', 'EUR'];

function localToday(): string {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(
    date.getDate(),
  ).padStart(2, '0')}`;
}

function oneMonthAfter(value: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return '';
  const [year, month, currentDay] = value.split('-').map(Number);
  const targetYear = month === 12 ? year + 1 : year;
  const targetMonth = month === 12 ? 1 : month + 1;
  const lastDay = new Date(targetYear, targetMonth, 0).getDate();
  const day = Math.min(currentDay, lastDay);
  return `${targetYear}-${String(targetMonth).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function nextMonth(): string {
  return oneMonthAfter(localToday());
}

function emptyLoanForm(direction: LoanDirection = 'borrowed'): LoanFormState {
  return {
    mode: 'closed',
    draftId: null,
    direction,
    originType: direction === 'borrowed' ? 'institution' : 'person',
    institutionId: '',
    counterpartyAlias: '',
    name: '',
    currency: 'CLP',
    principal: '',
    amortizationMethod: 'none',
    rate: '0',
    ratePeriod: 'monthly',
    cae: '',
    installmentCount: '1',
    startedOn: localToday(),
    noDueDate: false,
    firstDueOn: nextMonth(),
    insuranceAmount: '0',
    feeAmount: '0',
    otherCostAmount: '0',
    disbursementMode: 'cash',
    disbursementAccountId: '',
    disbursementCategoryId: '',
    disbursementKey: crypto.randomUUID(),
    ...EMPTY_ADVANCE,
    submitting: false,
    error: null,
  };
}

const EMPTY_ADVANCE = {
  advanceCardKey: '',
  advanceInstallments: '1',
  advanceInterest: '',
  advanceFee: '',
  advanceCostCategoryId: '',
};

const EMPTY_PAYMENT: PaymentFormState = {
  loanId: null,
  idempotencyKey: '',
  installmentId: '',
  accountId: '',
  principal: '',
  interest: '',
  insurance: '',
  fee: '',
  other: '',
  categoryId: '',
  occurredOn: localToday(),
  description: '',
  submitting: false,
  error: null,
};

const EMPTY_DISBURSEMENT: DisbursementFormState = {
  loanId: null,
  idempotencyKey: '',
  mode: 'cash',
  accountId: '',
  categoryId: '',
  occurredOn: localToday(),
  submitting: false,
  error: null,
};

const EMPTY_PREPAYMENT: PrepaymentFormState = {
  loanId: null,
  idempotencyKey: '',
  accountId: '',
  afterSequence: '0',
  effectiveOn: localToday(),
  amount: '',
  accruedInterest: '',
  fee: '0',
  strategy: 'reduce_term',
  categoryId: '',
  submitting: false,
  error: null,
};

function formatAmount(value: string, currency: CurrencyCode): string {
  const [whole, fraction] = value.split('.');
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  const symbol = currency === 'CLP' ? '$' : currency === 'USD' ? 'US$' : '€';
  const decimals = currency === 'CLP' ? '' : `,${(fraction ?? '').padEnd(2, '0').slice(0, 2)}`;
  return `${symbol} ${grouped}${decimals}`;
}

function formatDate(value: string | null): string {
  if (value === null) return 'Sin fecha';
  const [year, month, day] = value.split('-');
  if (!year || !month || !day) return value;
  return new Intl.DateTimeFormat('es-CL', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  })
    .format(new Date(Date.UTC(Number(year), Number(month) - 1, Number(day))))
    .replace('.', '');
}

function isZeroOrPositiveDecimal(value: string): boolean {
  return /^(?:0|[1-9]\d*)(?:\.\d+)?$/.test(value);
}

function hasValidMoneyScale(value: string, currency: CurrencyCode): boolean {
  return canonicalMoney(value, currency, true).value !== null;
}

function sumByCurrency(loans: LoanObligation[]): Array<[CurrencyCode, string]> {
  const totals = new Map<CurrencyCode, bigint>();
  for (const loan of loans) {
    const scale = loan.currency === 'CLP' ? 0 : 2;
    const [whole, fraction = ''] = loan.outstanding_principal.split('.');
    const units = BigInt(whole) * 10n ** BigInt(scale) + BigInt(fraction.padEnd(scale, '0') || '0');
    totals.set(loan.currency, (totals.get(loan.currency) ?? 0n) + units);
  }
  return CURRENCIES.flatMap((currency) => {
    const total = totals.get(currency);
    if (total == null) return [];
    const scale = currency === 'CLP' ? 0 : 2;
    if (scale === 0) return [[currency, total.toString()] as [CurrencyCode, string]];
    const padded = total.toString().padStart(scale + 1, '0');
    return [
      [currency, `${padded.slice(0, -scale)}.${padded.slice(-scale)}`] as [CurrencyCode, string],
    ];
  });
}

function subtractAmounts(total: string, principal: string, currency: CurrencyCode): string {
  const scale = currency === 'CLP' ? 0 : 2;
  const toUnits = (value: string) => {
    const [whole, fraction = ''] = value.split('.');
    return BigInt(whole) * 10n ** BigInt(scale) + BigInt(fraction.padEnd(scale, '0') || '0');
  };
  const difference = toUnits(total) - toUnits(principal);
  if (scale === 0) return difference.toString();
  const padded = difference.toString().padStart(scale + 1, '0');
  return `${padded.slice(0, -scale)}.${padded.slice(-scale)}`;
}

function isPositive(value: string, currency: CurrencyCode): boolean {
  return canonicalMoney(value, currency).value !== null;
}

function isZero(value: string): boolean {
  return /^0(?:\.0+)?$/.test(value);
}

function optionalMoney(value: string, currency: CurrencyCode): string | undefined {
  if (!value.trim()) return undefined;
  return canonicalMoney(value, currency).value ?? undefined;
}

function formatOptionalMoney(value: string, currency: CurrencyCode): string {
  const canonical = optionalMoney(value, currency);
  return canonical ? formatCanonicalMoneyInput(canonical, currency) : '';
}

function normalize(value: string): string {
  return value.normalize('NFKC').trim().replace(/\s+/g, ' ').toLocaleLowerCase('es-CL');
}

function errorMessage(error: LoansApiError): string {
  const messages: Record<string, string> = {
    loan_name_conflict: 'Ya existe una obligación con ese nombre.',
    counterparty_alias_conflict: 'Ya existe una contraparte con ese alias.',
    institution_archived: 'El banco seleccionado está archivado.',
    loan_state_locked: 'Esta obligación ya no permite ese cambio.',
    payment_exceeds_principal: 'El capital supera el saldo pendiente.',
    payment_exceeds_installment: 'El pago supera lo pendiente de la cuota.',
    payment_exceeds_installment_component: 'Uno de los montos supera lo pendiente de la cuota.',
    incomplete_installment_breakdown:
      'Para completar la cuota debes incluir todo el interés y los cobros pendientes.',
    loan_already_disbursed: 'La entrega inicial de dinero ya fue registrada.',
    invalid_prepayment_position: 'El prepago debe hacerse antes de la última cuota.',
    purchase_outside_cycle:
      'La fecha del avance no puede ser posterior al cierre del ciclo actual de la tarjeta.',
    credit_limit_exceeded: 'El avance supera el cupo disponible de la tarjeta.',
    billing_cycle_locked:
      'El ciclo de la tarjeta ya no está abierto. Revísalo en Cuentas y tarjetas.',
    credit_book_required: 'Los avances solo se pueden registrar en tarjetas de crédito.',
    loan_without_schedule: 'Una deuda sin fecha de pago se abona con pagos normales, sin prepago.',
    prepayment_boundary_unsettled: 'Primero paga las cuotas anteriores al punto del prepago.',
    prepayment_boundary_locked: 'Elige un punto posterior a las cuotas que ya tienen pagos.',
    prepayment_schedule_has_later_payments:
      'Primero revierte los pagos posteriores a este prepago.',
    currency_mismatch: 'La cuenta debe usar la misma moneda que la obligación.',
    idempotency_conflict: 'La operación ya fue enviada con datos diferentes.',
    loan_has_payments: 'Esta deuda ya tiene pagos. Anúlalos en Movimientos antes de cancelarla.',
    shared_debt_from_purchase:
      'Esta deuda nació de un gasto tuyo. Para sacarla, anula ese gasto en Movimientos.',
  };
  return messages[error.code] ?? error.message;
}

// Every loan form can create a category in place; the new one joins the workspace list.
const CategoryCreatedContext = createContext<(category: FinancialCategory) => void>(
  () => undefined,
);

function LoanNewCategory({
  type,
  onSelect,
}: {
  type: 'income' | 'expense';
  onSelect: (categoryId: string) => void;
}) {
  const { token } = useAuth();
  const addCategory = useContext(CategoryCreatedContext);
  return (
    <NewCategoryInline
      token={token}
      type={type}
      onCreated={(category) => {
        addCategory(category);
        onSelect(String(category.id));
      }}
    />
  );
}

export function LoansWorkspace() {
  const { token, logout } = useAuth();
  const [phase, setPhase] = useState<LoadPhase>('loading');
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loans, setLoans] = useState<LoanObligation[]>([]);
  const [counterparties, setCounterparties] = useState<FinancialCounterparty[]>([]);
  const [institutions, setInstitutions] = useState<FinancialInstitution[]>([]);
  const [accounts, setAccounts] = useState<FinancialAccount[]>([]);
  const [categories, setCategories] = useState<FinancialCategory[]>([]);
  const [activeTab, setActiveTab] = useState<TabId>('overview');
  const [loanForm, setLoanForm] = useState<LoanFormState>(() => emptyLoanForm());
  const [schedulePreview, setSchedulePreview] = useState<LoanSchedule | null>(null);
  const [selectedLoanId, setSelectedLoanId] = useState<number | null>(null);
  const [installments, setInstallments] = useState<LoanInstallment[]>([]);
  const [detailLoading, setDetailLoading] = useState(false);
  const [disbursementForm, setDisbursementForm] =
    useState<DisbursementFormState>(EMPTY_DISBURSEMENT);
  const [paymentForm, setPaymentForm] = useState<PaymentFormState>(EMPTY_PAYMENT);
  const [prepaymentForm, setPrepaymentForm] = useState<PrepaymentFormState>(EMPTY_PREPAYMENT);
  const [prepaymentResult, setPrepaymentResult] = useState<LoanPrepaymentPreview | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [mutationError, setMutationError] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const creditBooks = useCreditBooks(token);
  const [oldDebtOpen, setOldDebtOpen] = useState(false);
  const [formCardKey, setFormCardKey] = useState('');
  const [cardReloadKey, setCardReloadKey] = useState(0);

  const reload = useCallback(
    async (showLoading = true) => {
      if (!token) return;
      if (showLoading) setPhase('loading');
      try {
        const [nextLoans, nextCounterparties, nextInstitutions, nextAccounts, categoryPage] =
          await Promise.all([
            listAllLoans(token),
            listAllCounterparties(token),
            listAllInstitutions(token),
            listAllAccounts(token),
            listFinancialCategories(token, { limit: 100 }),
          ]);
        setLoans(nextLoans);
        setCounterparties(nextCounterparties);
        setInstitutions(nextInstitutions);
        setAccounts(nextAccounts);
        setCategories(categoryPage.items);
        setLoadError(null);
        setPhase('loaded');
      } catch (caught) {
        const error = caught as LoansApiError;
        if (error.status === 401) return logout();
        setLoadError(errorMessage(error));
        setPhase('error');
      }
    },
    [token, logout],
  );

  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    Promise.all([
      listAllLoans(token),
      listAllCounterparties(token),
      listAllInstitutions(token),
      listAllAccounts(token),
      listFinancialCategories(token, { limit: 100 }),
    ])
      .then(([nextLoans, nextCounterparties, nextInstitutions, nextAccounts, categoryPage]) => {
        if (cancelled) return;
        setLoans(nextLoans);
        setCounterparties(nextCounterparties);
        setInstitutions(nextInstitutions);
        setAccounts(nextAccounts);
        setCategories(categoryPage.items);
        setLoadError(null);
        setPhase('loaded');
      })
      .catch((caught: LoansApiError) => {
        if (cancelled) return;
        if (caught.status === 401) {
          logout();
          return;
        }
        setLoadError(errorMessage(caught));
        setPhase('error');
      });
    return () => {
      cancelled = true;
    };
  }, [token, logout]);

  useEffect(() => {
    if (loanForm.mode !== 'closed') nameRef.current?.focus();
  }, [loanForm.mode]);

  const activeLoans = loans.filter((loan) => loan.archived_at === null);
  const archivedLoans = loans.filter((loan) => loan.archived_at !== null);
  const borrowedLoans = activeLoans.filter((loan) => loan.direction === 'borrowed');
  const lentLoans = activeLoans.filter((loan) => loan.direction === 'lent');
  const currentBorrowed = borrowedLoans.filter((loan) => loan.status === 'active');
  const currentLent = lentLoans.filter((loan) => loan.status === 'active');
  const nextLoan =
    [...currentBorrowed, ...currentLent]
      .filter((loan) => loan.next_installment?.due_on)
      .sort((left, right) => {
        const dateOrder = left.next_installment!.due_on!.localeCompare(
          right.next_installment!.due_on!,
        );
        return dateOrder || left.next_installment!.sequence - right.next_installment!.sequence;
      })[0] ?? null;
  const activeInstitutions = institutions.filter((item) => item.archived_at === null);
  const activeCounterparties = counterparties.filter((item) => item.archived_at === null);
  const selectedLoan = loans.find((loan) => loan.id === selectedLoanId) ?? null;
  const institutionById = useMemo(
    () => new Map(institutions.map((item) => [item.id, item])),
    [institutions],
  );
  const counterpartyById = useMemo(
    () => new Map(counterparties.map((item) => [item.id, item])),
    [counterparties],
  );

  function clearMessages() {
    setSuccess(null);
    setMutationError(null);
  }

  function firstAccountId(currency: CurrencyCode): string {
    const account = accounts.find(
      (item) => item.archived_at === null && item.currency === currency,
    );
    return account ? String(account.id) : '';
  }

  function openCreate(direction: LoanDirection) {
    clearMessages();
    setFormCardKey('');
    setSelectedLoanId(null);
    setInstallments([]);
    setSchedulePreview(null);
    setDisbursementForm(EMPTY_DISBURSEMENT);
    setPaymentForm(EMPTY_PAYMENT);
    setPrepaymentForm(EMPTY_PREPAYMENT);
    setPrepaymentResult(null);
    const initial = emptyLoanForm(direction);
    setLoanForm({
      ...initial,
      mode: 'create',
      institutionId: activeInstitutions[0] ? String(activeInstitutions[0].id) : '',
      disbursementAccountId: firstAccountId(initial.currency),
    });
  }

  function openOldDebt() {
    clearMessages();
    setLoanForm(emptyLoanForm());
    setSchedulePreview(null);
    setOldDebtOpen(true);
  }

  function updateForm(patch: Partial<LoanFormState>) {
    const disbursementOnly = [
      'disbursementMode',
      'disbursementAccountId',
      'disbursementCategoryId',
      'advanceCardKey',
      'advanceInstallments',
      'advanceInterest',
      'advanceFee',
      'advanceCostCategoryId',
    ].some((key) => key in patch);
    const changesTerms = !disbursementOnly;
    if (changesTerms) setSchedulePreview(null);
    setLoanForm((current) => {
      const next = { ...current, ...patch, error: null };
      if (next.direction === 'lent') next.disbursementMode = 'cash';
      if ('currency' in patch) {
        next.principal = reformatMoneyInput(current.principal, current.currency, next.currency);
        next.insuranceAmount = reformatMoneyInput(
          current.insuranceAmount,
          current.currency,
          next.currency,
          true,
        );
        next.feeAmount = reformatMoneyInput(
          current.feeAmount,
          current.currency,
          next.currency,
          true,
        );
        next.otherCostAmount = reformatMoneyInput(
          current.otherCostAmount,
          current.currency,
          next.currency,
          true,
        );
        const account = accounts.find(
          (item) => item.archived_at === null && item.currency === next.currency,
        );
        next.disbursementAccountId = account ? String(account.id) : '';
        next.disbursementKey = crypto.randomUUID();
      } else if (disbursementOnly) {
        next.disbursementKey = crypto.randomUUID();
      } else if (changesTerms) {
        next.disbursementKey = crypto.randomUUID();
      }
      return next;
    });
  }

  function editDraft(loan: LoanObligation) {
    const counterparty = loan.counterparty_id
      ? counterpartyById.get(loan.counterparty_id)
      : undefined;
    clearMessages();
    setSelectedLoanId(null);
    setSchedulePreview(null);
    setLoanForm({
      mode: 'edit',
      draftId: loan.id,
      direction: loan.direction,
      originType: loan.institution_id ? 'institution' : 'person',
      institutionId: loan.institution_id ? String(loan.institution_id) : '',
      counterpartyAlias: counterparty?.alias ?? '',
      name: loan.name,
      currency: loan.currency,
      principal: formatCanonicalMoneyInput(loan.principal, loan.currency),
      amortizationMethod: loan.amortization_method,
      rate: loan.rate,
      ratePeriod: loan.rate_period ?? 'monthly',
      cae: loan.cae ?? '',
      installmentCount: String(loan.installment_count),
      startedOn: loan.started_on,
      noDueDate: loan.first_due_on === null,
      firstDueOn: loan.first_due_on ?? nextMonth(),
      insuranceAmount: formatCanonicalMoneyInput(loan.insurance_amount, loan.currency),
      feeAmount: formatCanonicalMoneyInput(loan.fee_amount, loan.currency),
      otherCostAmount: formatCanonicalMoneyInput(loan.other_cost_amount, loan.currency),
      disbursementMode: 'cash',
      disbursementAccountId: firstAccountId(loan.currency),
      disbursementCategoryId: '',
      disbursementKey: crypto.randomUUID(),
      ...EMPTY_ADVANCE,
      submitting: false,
      error: null,
    });
  }

  function validateLoanForm(): string | null {
    if (!loanForm.name.trim()) return 'Escribe un nombre para identificar la obligación.';
    if (!isPositive(loanForm.principal, loanForm.currency)) {
      return 'Ingresa un capital mayor que cero.';
    }
    if (!hasValidMoneyScale(loanForm.principal.trim(), loanForm.currency)) {
      return loanForm.currency === 'CLP'
        ? 'CLP no admite decimales.'
        : `${loanForm.currency} admite como máximo dos decimales.`;
    }
    if (loanForm.noDueDate) {
      if (!loanForm.startedOn) return 'Completa la fecha de inicio.';
    } else {
      const count = Number.parseInt(loanForm.installmentCount, 10);
      if (!Number.isInteger(count) || count < 1 || count > 600) {
        return 'La cantidad de cuotas debe estar entre 1 y 600.';
      }
      if (!loanForm.startedOn || !loanForm.firstDueOn) return 'Completa las dos fechas.';
      if (loanForm.firstDueOn < loanForm.startedOn) {
        return 'La primera cuota no puede vencer antes del inicio.';
      }
    }
    if (
      loanForm.direction === 'borrowed' &&
      loanForm.originType === 'institution' &&
      !loanForm.institutionId
    ) {
      return 'Selecciona el banco o cambia el origen a una persona.';
    }
    if (
      (loanForm.direction === 'lent' || loanForm.originType === 'person') &&
      !loanForm.counterpartyAlias.trim()
    ) {
      return 'Escribe un alias para la persona. No ingreses RUT ni datos de contacto.';
    }
    if (loanForm.noDueDate) return null;
    if (
      loanForm.amortizationMethod === 'fixed_payment' &&
      !isZeroOrPositiveDecimal(loanForm.rate)
    ) {
      return 'Ingresa una tasa porcentual válida.';
    }
    if (loanForm.cae.trim() && !isZeroOrPositiveDecimal(loanForm.cae.trim())) {
      return 'Ingresa una CAE válida o deja el campo vacío.';
    }
    for (const amount of [loanForm.insuranceAmount, loanForm.feeAmount, loanForm.otherCostAmount]) {
      if (!hasValidMoneyScale(amount, loanForm.currency)) {
        return 'Los costos deben respetar la escala de la moneda seleccionada.';
      }
    }
    return null;
  }

  async function resolveCounterparty(): Promise<number | null> {
    if (loanForm.direction === 'borrowed' && loanForm.originType === 'institution') return null;
    const alias = loanForm.counterpartyAlias.trim();
    const existing = activeCounterparties.find(
      (item) => normalize(item.alias) === normalize(alias),
    );
    if (existing) return existing.id;
    if (!token) return null;
    const created = await createCounterparty(token, alias);
    setCounterparties((current) => [...current, created]);
    return created.id;
  }

  async function reviewSchedule(event: React.FormEvent) {
    event.preventDefault();
    if (!token) return;
    const validation = validateLoanForm();
    if (validation) {
      setLoanForm((current) => ({ ...current, error: validation }));
      return;
    }
    setLoanForm((current) => ({ ...current, submitting: true, error: null }));
    clearMessages();
    try {
      const counterpartyId = await resolveCounterparty();
      const payload: LoanCreateRequest = {
        direction: loanForm.direction,
        counterparty_id: counterpartyId,
        institution_id:
          loanForm.direction === 'borrowed' && loanForm.originType === 'institution'
            ? Number.parseInt(loanForm.institutionId, 10)
            : null,
        name: loanForm.name.trim(),
        currency: loanForm.currency,
        principal: canonicalMoney(loanForm.principal, loanForm.currency).value!,
        ...(loanForm.noDueDate
          ? {
              amortization_method: 'none' as const,
              rate: '0',
              rate_period: null,
              cae: null,
              installment_count: 1,
              first_due_on: null,
            }
          : {
              amortization_method: loanForm.amortizationMethod,
              rate: loanForm.amortizationMethod === 'none' ? '0' : loanForm.rate.trim(),
              rate_period: loanForm.amortizationMethod === 'none' ? null : loanForm.ratePeriod,
              cae: loanForm.cae.trim() || null,
              installment_count: Number.parseInt(loanForm.installmentCount, 10),
              first_due_on: loanForm.firstDueOn,
            }),
        started_on: loanForm.startedOn,
        insurance_amount: loanForm.noDueDate
          ? '0'
          : canonicalMoney(loanForm.insuranceAmount, loanForm.currency, true).value!,
        fee_amount: loanForm.noDueDate
          ? '0'
          : canonicalMoney(loanForm.feeAmount, loanForm.currency, true).value!,
        other_cost_amount: loanForm.noDueDate
          ? '0'
          : canonicalMoney(loanForm.otherCostAmount, loanForm.currency, true).value!,
      };
      const draft = loanForm.draftId
        ? await updateLoan(token, loanForm.draftId, payload)
        : await createLoan(token, payload);
      const preview = await previewLoanSchedule(token, draft.id);
      setSchedulePreview(preview);
      setLoanForm((current) => ({
        ...current,
        mode: 'edit',
        draftId: draft.id,
        submitting: false,
      }));
      await reload(false);
    } catch (caught) {
      const error = caught as LoansApiError;
      if (error.status === 401) return logout();
      setLoanForm((current) => ({
        ...current,
        submitting: false,
        error: errorMessage(error),
      }));
    }
  }

  async function activateDraft() {
    if (!token || !loanForm.draftId || !schedulePreview) return;
    const purchase = loanForm.direction === 'borrowed' && loanForm.disbursementMode === 'purchase';
    if (purchase ? !loanForm.disbursementCategoryId : !loanForm.disbursementAccountId) {
      setLoanForm((current) => ({
        ...current,
        error: purchase
          ? 'Selecciona la categoría de gasto de lo que compraste con esta deuda.'
          : `Crea o selecciona una cuenta activa en ${loanForm.currency} para registrar la entrega del dinero.`,
      }));
      return;
    }
    const advanceBook =
      loanForm.direction === 'lent' && loanForm.advanceCardKey
        ? (creditBooks.books.find((item) => item.key === loanForm.advanceCardKey) ?? null)
        : null;
    if (loanForm.direction === 'lent' && loanForm.advanceCardKey) {
      const installmentCount = Number.parseInt(loanForm.advanceInstallments, 10);
      const advanceError = !advanceBook
        ? 'Selecciona la tarjeta de crédito del avance.'
        : advanceBook.book.currency !== loanForm.currency
          ? `La tarjeta del avance debe estar en ${loanForm.currency}.`
          : !Number.isInteger(installmentCount) || installmentCount < 1 || installmentCount > 60
            ? 'Las cuotas del avance deben estar entre 1 y 60.'
            : (loanForm.advanceInterest.trim() || loanForm.advanceFee.trim()) &&
                !loanForm.advanceCostCategoryId
              ? 'Selecciona la categoría del interés o la comisión del avance.'
              : null;
      if (advanceError) {
        setLoanForm((current) => ({ ...current, error: advanceError }));
        return;
      }
    }
    setLoanForm((current) => ({ ...current, submitting: true, error: null }));
    try {
      if (advanceBook) {
        const cycle = currentOpenCycle(
          await listAllBillingCycles(token, advanceBook.card.id, advanceBook.book.id),
        );
        if (!cycle) {
          setLoanForm((current) => ({
            ...current,
            submitting: false,
            error:
              'La tarjeta del avance no tiene un ciclo abierto. Revísalo en Cuentas y tarjetas.',
          }));
          return;
        }
        const hasCost = Boolean(loanForm.advanceInterest.trim() || loanForm.advanceFee.trim());
        await createCardCashAdvance(token, advanceBook.card.id, {
          card_currency_book_id: advanceBook.book.id,
          billing_cycle_id: cycle.id,
          account_id: Number.parseInt(loanForm.disbursementAccountId, 10),
          amount: canonicalMoney(loanForm.principal, loanForm.currency).value!,
          interest_amount: optionalMoney(loanForm.advanceInterest, loanForm.currency) ?? null,
          fee_amount: optionalMoney(loanForm.advanceFee, loanForm.currency) ?? null,
          financial_cost_category_id: hasCost
            ? Number.parseInt(loanForm.advanceCostCategoryId, 10)
            : null,
          installments: Number.parseInt(loanForm.advanceInstallments, 10),
          occurred_on: loanForm.startedOn,
          description: `Avance de tarjeta · ${loanForm.name.trim()}`,
          idempotency_key: `advance-${loanForm.disbursementKey}`,
        });
        setCardReloadKey((value) => value + 1);
      }
      const activated = await activateLoan(token, loanForm.draftId);
      await disburseLoan(token, activated.id, {
        ...(purchase
          ? {
              mode: 'purchase' as const,
              account_id: null,
              category_id: Number.parseInt(loanForm.disbursementCategoryId, 10),
            }
          : { account_id: Number.parseInt(loanForm.disbursementAccountId, 10) }),
        occurred_on: loanForm.startedOn,
        description: purchase
          ? `Compra financiada · ${loanForm.name.trim()}`
          : loanForm.direction === 'borrowed'
            ? `Dinero recibido · ${loanForm.name.trim()}`
            : `Dinero entregado · ${loanForm.name.trim()}`,
        idempotency_key: loanForm.disbursementKey,
      });
      setLoanForm(emptyLoanForm());
      setSchedulePreview(null);
      await reload(false);
      await openDetail(activated);
      setSuccess(
        purchase
          ? 'Obligación activada y compra registrada como gasto, sin movimiento de cuenta.'
          : advanceBook
            ? 'Avance registrado en la tarjeta y préstamo activado: el dinero entró y salió de la cuenta.'
            : 'Obligación activada y dinero registrado en la cuenta seleccionada.',
      );
    } catch (caught) {
      const error = caught as LoansApiError;
      if (error.status === 401) return logout();
      setLoanForm((current) => ({
        ...current,
        submitting: false,
        error: errorMessage(error),
      }));
    }
  }

  async function openDetail(loan: LoanObligation) {
    if (!token) return;
    clearMessages();
    setLoanForm(emptyLoanForm());
    setDisbursementForm(EMPTY_DISBURSEMENT);
    setPaymentForm(EMPTY_PAYMENT);
    setPrepaymentForm(EMPTY_PREPAYMENT);
    setPrepaymentResult(null);
    setSelectedLoanId(loan.id);
    setDetailLoading(true);
    try {
      const nextInstallments =
        loan.status === 'draft'
          ? (await previewLoanSchedule(token, loan.id)).installments
          : await listAllInstallments(token, loan.id);
      setInstallments(nextInstallments);
    } catch (caught) {
      const error = caught as LoansApiError;
      if (error.status === 401) return logout();
      setMutationError(errorMessage(error));
    } finally {
      setDetailLoading(false);
    }
  }

  function eligibleAccounts(loan: LoanObligation): FinancialAccount[] {
    return accounts.filter(
      (account) => account.archived_at === null && account.currency === loan.currency,
    );
  }

  function openDisbursement(loan: LoanObligation) {
    const availableAccounts = eligibleAccounts(loan);
    setPaymentForm(EMPTY_PAYMENT);
    setPrepaymentForm(EMPTY_PREPAYMENT);
    setPrepaymentResult(null);
    setDisbursementForm({
      ...EMPTY_DISBURSEMENT,
      loanId: loan.id,
      idempotencyKey: crypto.randomUUID(),
      accountId: availableAccounts[0] ? String(availableAccounts[0].id) : '',
      occurredOn: loan.started_on,
    });
  }

  async function submitDisbursement(event: React.FormEvent) {
    event.preventDefault();
    if (!token || !selectedLoan || disbursementForm.loanId !== selectedLoan.id) return;
    const purchase = selectedLoan.direction === 'borrowed' && disbursementForm.mode === 'purchase';
    if (purchase ? !disbursementForm.categoryId : !disbursementForm.accountId) {
      setDisbursementForm((current) => ({
        ...current,
        error: purchase
          ? 'Selecciona la categoría de gasto de lo que compraste con esta deuda.'
          : 'Selecciona la cuenta donde se recibió o desde donde se entregó el dinero.',
      }));
      return;
    }
    setDisbursementForm((current) => ({ ...current, submitting: true, error: null }));
    try {
      await disburseLoan(token, selectedLoan.id, {
        ...(purchase
          ? {
              mode: 'purchase' as const,
              account_id: null,
              category_id: Number.parseInt(disbursementForm.categoryId, 10),
            }
          : { account_id: Number.parseInt(disbursementForm.accountId, 10) }),
        occurred_on: disbursementForm.occurredOn,
        description: purchase
          ? `Compra financiada · ${selectedLoan.name}`
          : selectedLoan.direction === 'borrowed'
            ? `Dinero recibido · ${selectedLoan.name}`
            : `Dinero entregado · ${selectedLoan.name}`,
        idempotency_key: disbursementForm.idempotencyKey,
      });
      setDisbursementForm(EMPTY_DISBURSEMENT);
      await reload(false);
      setSelectedLoanId(null);
      setSuccess(
        purchase
          ? 'Compra financiada registrada como gasto.'
          : 'Entrega del dinero registrada correctamente.',
      );
    } catch (caught) {
      const error = caught as LoansApiError;
      if (error.status === 401) return logout();
      setDisbursementForm((current) => ({
        ...current,
        submitting: false,
        error: errorMessage(error),
      }));
    }
  }

  const addCategory = useCallback(
    (category: FinancialCategory) => setCategories((current) => [...current, category]),
    [],
  );

  function categoriesFor(loan: LoanObligation): FinancialCategory[] {
    const type = loan.direction === 'borrowed' ? 'expense' : 'income';
    return categories.filter((category) => category.deleted_at === null && category.type === type);
  }

  function applyInstallmentToPayment(loan: LoanObligation, installment: LoanInstallment) {
    const pristine = installment.paid_amount === '0' || installment.paid_amount === '0.00';
    setPaymentForm((current) => ({
      ...current,
      idempotencyKey: crypto.randomUUID(),
      installmentId: installment.id ? String(installment.id) : '',
      principal: pristine
        ? formatCanonicalMoneyInput(installment.principal_amount, loan.currency)
        : '',
      interest: pristine ? formatOptionalMoney(installment.interest_amount, loan.currency) : '',
      insurance: pristine ? formatOptionalMoney(installment.insurance_amount, loan.currency) : '',
      fee: pristine ? formatOptionalMoney(installment.fee_amount, loan.currency) : '',
      other: pristine ? formatOptionalMoney(installment.other_cost_amount, loan.currency) : '',
      description: `Pago cuota ${installment.sequence} · ${loan.name}`,
      error: pristine ? null : 'Esta cuota tiene abonos previos. Ingresa el desglose restante.',
    }));
  }

  function openPayment(loan: LoanObligation, installment?: LoanInstallment) {
    const availableAccounts = eligibleAccounts(loan);
    const target =
      installment ?? installments.find((item) => !['paid', 'cancelled'].includes(item.status));
    setPrepaymentForm(EMPTY_PREPAYMENT);
    setPrepaymentResult(null);
    setPaymentForm({
      ...EMPTY_PAYMENT,
      loanId: loan.id,
      idempotencyKey: crypto.randomUUID(),
      accountId: availableAccounts[0] ? String(availableAccounts[0].id) : '',
    });
    if (target) {
      requestAnimationFrame(() => applyInstallmentToPayment(loan, target));
    }
  }

  async function submitPayment(event: React.FormEvent) {
    event.preventDefault();
    if (!token || !selectedLoan || paymentForm.loanId !== selectedLoan.id) return;
    const hasCosts = [
      paymentForm.interest,
      paymentForm.insurance,
      paymentForm.fee,
      paymentForm.other,
    ].some((value) => isPositive(value, selectedLoan.currency));
    const invalidComponent = [
      paymentForm.principal,
      paymentForm.interest,
      paymentForm.insurance,
      paymentForm.fee,
      paymentForm.other,
    ].some((value) => value.trim() && !hasValidMoneyScale(value.trim(), selectedLoan.currency));
    if (invalidComponent) {
      setPaymentForm((current) => ({
        ...current,
        error: `Los montos deben respetar la escala de ${selectedLoan.currency}.`,
      }));
      return;
    }
    if (
      !paymentForm.accountId ||
      !paymentForm.installmentId ||
      !isPositive(paymentForm.principal, selectedLoan.currency)
    ) {
      setPaymentForm((current) => ({
        ...current,
        error: 'Selecciona cuenta y cuota, e ingresa el capital que se paga.',
      }));
      return;
    }
    if (hasCosts && !paymentForm.categoryId) {
      setPaymentForm((current) => ({
        ...current,
        error: 'Selecciona una categoría para intereses y costos.',
      }));
      return;
    }
    setPaymentForm((current) => ({ ...current, submitting: true, error: null }));
    try {
      await payLoan(token, selectedLoan.id, {
        account_id: Number.parseInt(paymentForm.accountId, 10),
        installment_id: Number.parseInt(paymentForm.installmentId, 10),
        principal_amount: canonicalMoney(paymentForm.principal, selectedLoan.currency).value!,
        interest_amount: optionalMoney(paymentForm.interest, selectedLoan.currency),
        insurance_amount: optionalMoney(paymentForm.insurance, selectedLoan.currency),
        fee_amount: optionalMoney(paymentForm.fee, selectedLoan.currency),
        other_cost_amount: optionalMoney(paymentForm.other, selectedLoan.currency),
        result_category_id: hasCosts ? Number.parseInt(paymentForm.categoryId, 10) : null,
        occurred_on: paymentForm.occurredOn,
        description: paymentForm.description.trim() || `Pago · ${selectedLoan.name}`,
        idempotency_key: paymentForm.idempotencyKey,
      });
      setPaymentForm(EMPTY_PAYMENT);
      await reload(false);
      await openDetail(selectedLoan);
      setSuccess('Pago registrado junto con su movimiento financiero.');
    } catch (caught) {
      const error = caught as LoansApiError;
      if (error.status === 401) return logout();
      setPaymentForm((current) => ({
        ...current,
        submitting: false,
        error: errorMessage(error),
      }));
    }
  }

  function openPrepayment(loan: LoanObligation) {
    const availableAccounts = eligibleAccounts(loan);
    let boundary = 0;
    for (const installment of installments.slice(0, -1)) {
      if (!['paid', 'cancelled'].includes(installment.status)) break;
      boundary = installment.sequence;
    }
    setPaymentForm(EMPTY_PAYMENT);
    setPrepaymentResult(null);
    setPrepaymentForm({
      ...EMPTY_PREPAYMENT,
      loanId: loan.id,
      idempotencyKey: crypto.randomUUID(),
      accountId: availableAccounts[0] ? String(availableAccounts[0].id) : '',
      afterSequence: String(boundary),
      fee: formatCanonicalMoneyInput('0', loan.currency),
    });
  }

  function updatePrepayment(patch: Partial<PrepaymentFormState>) {
    const invalidatesPreview = ['afterSequence', 'effectiveOn', 'amount', 'fee', 'strategy'].some(
      (field) => field in patch,
    );
    if (invalidatesPreview) setPrepaymentResult(null);
    setPrepaymentForm((current) => ({
      ...current,
      ...patch,
      idempotencyKey: crypto.randomUUID(),
      error: null,
    }));
  }

  async function simulatePrepayment(event: React.FormEvent) {
    event.preventDefault();
    if (!token || !selectedLoan || prepaymentForm.loanId !== selectedLoan.id) return;
    if (
      !isPositive(prepaymentForm.amount, selectedLoan.currency) ||
      !hasValidMoneyScale(prepaymentForm.amount.trim(), selectedLoan.currency) ||
      !hasValidMoneyScale(prepaymentForm.fee.trim(), selectedLoan.currency)
    ) {
      setPrepaymentForm((current) => ({
        ...current,
        error: `Revisa el monto y usa la escala permitida para ${selectedLoan.currency}.`,
      }));
      return;
    }
    setPrepaymentForm((current) => ({ ...current, submitting: true, error: null }));
    try {
      const result = await previewPrepayment(token, selectedLoan.id, {
        after_installment_sequence: Number.parseInt(prepaymentForm.afterSequence, 10),
        effective_on: prepaymentForm.effectiveOn,
        prepayment_amount: canonicalMoney(prepaymentForm.amount, selectedLoan.currency).value!,
        prepayment_fee_amount:
          canonicalMoney(prepaymentForm.fee, selectedLoan.currency, true).value ?? '0',
        strategy: prepaymentForm.strategy,
      });
      setPrepaymentResult(result);
      setPrepaymentForm((current) => ({
        ...current,
        accruedInterest: formatOptionalMoney(
          result.accrued_interest_estimate,
          selectedLoan.currency,
        ),
        submitting: false,
      }));
    } catch (caught) {
      const error = caught as LoansApiError;
      if (error.status === 401) return logout();
      setPrepaymentForm((current) => ({
        ...current,
        submitting: false,
        error: errorMessage(error),
      }));
    }
  }

  async function submitPrepayment() {
    if (!token || !selectedLoan || !prepaymentResult || !prepaymentForm.accountId) return;
    if (
      (prepaymentForm.accruedInterest.trim() &&
        !hasValidMoneyScale(prepaymentForm.accruedInterest.trim(), selectedLoan.currency)) ||
      !hasValidMoneyScale(prepaymentForm.fee.trim(), selectedLoan.currency)
    ) {
      setPrepaymentForm((current) => ({
        ...current,
        error: 'El interés y la comisión deben ser montos iguales o mayores que cero.',
      }));
      return;
    }
    const hasCosts =
      isPositive(prepaymentForm.accruedInterest, selectedLoan.currency) ||
      isPositive(prepaymentForm.fee, selectedLoan.currency);
    if (hasCosts && !prepaymentForm.categoryId) {
      setPrepaymentForm((current) => ({
        ...current,
        error: 'Selecciona una categoría para el interés o comisión del prepago.',
      }));
      return;
    }
    setPrepaymentForm((current) => ({ ...current, submitting: true, error: null }));
    try {
      await confirmPrepayment(token, selectedLoan.id, {
        account_id: Number.parseInt(prepaymentForm.accountId, 10),
        after_installment_sequence: Number.parseInt(prepaymentForm.afterSequence, 10),
        effective_on: prepaymentForm.effectiveOn,
        prepayment_amount: canonicalMoney(prepaymentForm.amount, selectedLoan.currency).value!,
        accrued_interest_amount: optionalMoney(
          prepaymentForm.accruedInterest,
          selectedLoan.currency,
        ),
        prepayment_fee_amount: optionalMoney(prepaymentForm.fee, selectedLoan.currency),
        strategy: prepaymentForm.strategy,
        result_category_id: hasCosts ? Number.parseInt(prepaymentForm.categoryId, 10) : null,
        description: `Prepago · ${selectedLoan.name}`,
        idempotency_key: prepaymentForm.idempotencyKey,
      });
      setPrepaymentForm(EMPTY_PREPAYMENT);
      setPrepaymentResult(null);
      await reload(false);
      await openDetail(selectedLoan);
      setSuccess('Prepago confirmado y calendario actualizado.');
    } catch (caught) {
      const error = caught as LoansApiError;
      if (error.status === 401) return logout();
      setPrepaymentForm((current) => ({
        ...current,
        submitting: false,
        error: errorMessage(error),
      }));
    }
  }

  async function mutateLoan(key: string, action: () => Promise<unknown>, message: string) {
    if (!token) return;
    setBusyKey(key);
    clearMessages();
    try {
      await action();
      setSuccess(message);
      setSelectedLoanId(null);
      setInstallments([]);
      await reload(false);
    } catch (caught) {
      const error = caught as LoansApiError;
      if (error.status === 401) return logout();
      setMutationError(errorMessage(error));
    } finally {
      setBusyKey(null);
    }
  }

  if (phase === 'loading') {
    return (
      <Card className="flex min-h-56 items-center justify-center p-6">
        <p role="status" className="text-sm text-muted-foreground">
          Cargando préstamos y deudas…
        </p>
      </Card>
    );
  }

  if (phase === 'error') {
    return (
      <Card className="p-5">
        <h1 className="text-lg font-bold text-foreground">No pudimos cargar tus obligaciones</h1>
        <p role="alert" className="mt-1 text-sm text-muted-foreground">
          {loadError}
        </p>
        <Button primary className="mt-4" onClick={() => void reload()}>
          Reintentar
        </Button>
      </Card>
    );
  }

  const visibleLoans =
    activeTab === 'borrowed' ? currentBorrowed : activeTab === 'lent' ? currentLent : activeLoans;
  const focusedView = selectedLoan !== null;

  return (
    <CategoryCreatedContext.Provider value={addCategory}>
      <div className="mx-auto flex w-full max-w-[1040px] flex-col gap-5">
        <header className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <h1 className="text-[26px] font-semibold tracking-tight text-foreground">
              Deudas y préstamos
            </h1>
            <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
              Organiza lo que debes y el dinero que has prestado.
            </p>
          </div>
          {!focusedView && (
            <div className="flex flex-wrap gap-2">
              <Button onClick={openOldDebt}>Deuda antigua</Button>
              <Button
                primary
                onClick={() => openCreate(activeTab === 'lent' ? 'lent' : 'borrowed')}
              >
                + Agregar
              </Button>
            </div>
          )}
        </header>

        {success && (
          <p
            role="status"
            className="rounded-lg border border-emerald-300 bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/30 dark:text-emerald-300"
          >
            {success}
          </p>
        )}
        {mutationError && (
          <p
            role="alert"
            className="rounded-lg border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm font-semibold text-destructive"
          >
            {mutationError}
          </p>
        )}

        {!focusedView && <TabList active={activeTab} onChange={setActiveTab} />}

        {oldDebtOpen && token && (
          <OldDebtDialog
            token={token}
            today={localToday()}
            initialDirection={activeTab === 'lent' ? 'lent' : 'borrowed'}
            institutions={institutions}
            counterparties={counterparties}
            errorMessage={errorMessage}
            onUnauthorized={logout}
            onClose={(changed) => {
              setOldDebtOpen(false);
              if (changed) void reload(false);
            }}
            onSaved={(loan, message) => {
              setOldDebtOpen(false);
              setActiveTab(loan.direction);
              setSuccess(message);
              void reload(false);
            }}
          />
        )}

        {loanForm.mode !== 'closed' && (
          <LoanForm
            form={loanForm}
            preview={schedulePreview}
            institutions={activeInstitutions}
            accounts={accounts.filter(
              (account) => account.archived_at === null && account.currency === loanForm.currency,
            )}
            categories={categories.filter(
              (category) => category.deleted_at === null && category.type === 'expense',
            )}
            creditBooks={creditBooks.books}
            initialCardKey={formCardKey}
            onCardPurchaseSaved={() => {
              setLoanForm(emptyLoanForm());
              setSchedulePreview(null);
              setFormCardKey('');
              setCardReloadKey((value) => value + 1);
              // The purchase may have left someone owing a part of it.
              void reload(false);
              setSuccess(
                'Compra registrada en la tarjeta. Suma a su deuda y se paga desde Cuentas y tarjetas.',
              );
            }}
            nameRef={nameRef}
            onOldDebt={openOldDebt}
            onChange={updateForm}
            onCancel={() => {
              setLoanForm(emptyLoanForm());
              setSchedulePreview(null);
              setFormCardKey('');
            }}
            onSubmit={reviewSchedule}
            onActivate={() => void activateDraft()}
          />
        )}

        {!focusedView && activeTab === 'overview' && (
          <OverviewMetrics
            borrowed={sumByCurrency(currentBorrowed)}
            lent={sumByCurrency(currentLent)}
            borrowedCount={currentBorrowed.length}
            lentCount={currentLent.length}
            nextLoan={nextLoan}
          />
        )}

        {!focusedView && activeTab === 'borrowed' && creditBooks.books.length > 0 && (
          <>
            <CreditCardDebts
              books={creditBooks.books}
              reloadKey={cardReloadKey}
              onRegister={(key) => {
                openCreate('borrowed');
                setFormCardKey(key);
              }}
            />
            <h2 className="mt-2 text-xs font-extrabold uppercase tracking-wide text-muted-foreground">
              Personas y bancos
            </h2>
          </>
        )}

        {!focusedView && (
          <LoanList
            tab={activeTab}
            loans={visibleLoans}
            history={
              activeTab === 'borrowed'
                ? borrowedLoans.filter(
                    (loan) => loan.status === 'paid' || loan.status === 'cancelled',
                  )
                : activeTab === 'lent'
                  ? lentLoans.filter(
                      (loan) => loan.status === 'paid' || loan.status === 'cancelled',
                    )
                  : []
            }
            institutionById={institutionById}
            counterpartyById={counterpartyById}
            onCreate={() => openCreate(activeTab === 'lent' ? 'lent' : 'borrowed')}
            onOpen={(loan) => void openDetail(loan)}
          />
        )}

        {selectedLoan && (
          <LoanDetail
            loan={selectedLoan}
            installments={installments}
            loading={detailLoading}
            accounts={eligibleAccounts(selectedLoan)}
            categories={categoriesFor(selectedLoan)}
            disbursementForm={disbursementForm}
            paymentForm={paymentForm}
            prepaymentForm={prepaymentForm}
            prepaymentResult={prepaymentResult}
            busyKey={busyKey}
            onClose={() => setSelectedLoanId(null)}
            onOpenDisbursement={() => openDisbursement(selectedLoan)}
            onDisbursementChange={(patch) =>
              setDisbursementForm((current) => ({
                ...current,
                ...patch,
                idempotencyKey: crypto.randomUUID(),
                error: null,
              }))
            }
            onSubmitDisbursement={submitDisbursement}
            onCancelDisbursement={() => setDisbursementForm(EMPTY_DISBURSEMENT)}
            onOpenPayment={(installment) => openPayment(selectedLoan, installment)}
            onPaymentChange={(patch) =>
              setPaymentForm((current) => ({
                ...current,
                ...patch,
                idempotencyKey: crypto.randomUUID(),
                error: null,
              }))
            }
            onInstallmentChange={(id) => {
              const installment = installments.find((item) => String(item.id) === id);
              if (installment) applyInstallmentToPayment(selectedLoan, installment);
            }}
            onSubmitPayment={submitPayment}
            onCancelPayment={() => setPaymentForm(EMPTY_PAYMENT)}
            onOpenPrepayment={() => openPrepayment(selectedLoan)}
            onPrepaymentChange={updatePrepayment}
            onSimulatePrepayment={simulatePrepayment}
            onConfirmPrepayment={() => void submitPrepayment()}
            onCancelPrepayment={() => {
              setPrepaymentForm(EMPTY_PREPAYMENT);
              setPrepaymentResult(null);
            }}
            onEditDraft={() => editDraft(selectedLoan)}
            onCancelLoan={() =>
              void mutateLoan(
                `cancel-${selectedLoan.id}`,
                () => cancelLoan(token!, selectedLoan.id),
                'Obligación cancelada y sus movimientos anulados: ya no cuenta en saldos ni vencimientos.',
              )
            }
            onArchive={() =>
              void mutateLoan(
                `archive-${selectedLoan.id}`,
                () => archiveLoan(token!, selectedLoan.id),
                'Obligación archivada.',
              )
            }
          />
        )}

        {!focusedView && archivedLoans.length > 0 && (
          <Card className="overflow-hidden p-0">
            <details>
              <summary className="cursor-pointer px-4 py-3 text-sm font-medium text-muted-foreground lg:px-5">
                Archivados ({archivedLoans.length})
              </summary>
              <div className="flex flex-col gap-2 border-t p-3">
                {archivedLoans.map((loan) => (
                  <div
                    key={loan.id}
                    className="flex items-center justify-between gap-3 rounded-md px-2 py-2 hover:bg-muted/20"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-muted-foreground">
                        {loan.name}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {directionLabel(loan.direction)} · {loan.currency}
                      </p>
                    </div>
                    <Button
                      disabled={busyKey === `restore-${loan.id}`}
                      onClick={() =>
                        void mutateLoan(
                          `restore-${loan.id}`,
                          () => restoreLoan(token!, loan.id),
                          'Obligación restaurada.',
                        )
                      }
                    >
                      Restaurar
                    </Button>
                  </div>
                ))}
              </div>
            </details>
          </Card>
        )}
      </div>
    </CategoryCreatedContext.Provider>
  );
}

function LoanForm({
  form,
  preview,
  institutions,
  accounts,
  categories,
  creditBooks,
  initialCardKey,
  onCardPurchaseSaved,
  nameRef,
  onOldDebt,
  onChange,
  onCancel,
  onSubmit,
  onActivate,
}: {
  form: LoanFormState;
  preview: LoanSchedule | null;
  institutions: FinancialInstitution[];
  accounts: FinancialAccount[];
  categories: FinancialCategory[];
  creditBooks: CreditBookOption[];
  initialCardKey: string;
  onCardPurchaseSaved: () => void;
  nameRef: React.RefObject<HTMLInputElement | null>;
  onOldDebt: () => void;
  onChange: (patch: Partial<LoanFormState>) => void;
  onCancel: () => void;
  onSubmit: (event: React.FormEvent) => void;
  onActivate: () => void;
}) {
  const { token } = useAuth();
  const addCategory = useContext(CategoryCreatedContext);
  const [cardOrigin, setCardOrigin] = useState(Boolean(initialCardKey));
  const [cardKey, setCardKey] = useState(initialCardKey || creditBooks[0]?.key || '');
  const [cardDraft, setCardDraft] = useState<CardPurchaseDraft>({ amount: null, installments: 1 });
  const canUseCard =
    form.mode === 'create' && form.direction === 'borrowed' && creditBooks.length > 0;
  // A debt on a credit card is a card purchase: it follows the card cycles, not a loan schedule.
  const cardMode = canUseCard && cardOrigin && Boolean(cardKey);
  // Lent money can come from an account or from a credit card cash advance deposited in it.
  // Drafts (including the one created by "Revisar calendario") have not moved money yet.
  const showSource = form.mode !== 'closed' && form.direction === 'lent' && creditBooks.length > 0;
  const advanceMode = showSource && Boolean(form.advanceCardKey);
  const advanceBooks = creditBooks.filter((item) => item.book.currency === form.currency);
  const cardSnapshots = useCardSnapshots(cardMode || advanceMode ? token : null, creditBooks);
  const selectedCard = creditBooks.find((item) => item.key === cardKey) ?? null;
  const isPerson = form.direction === 'lent' || (!cardMode && form.originType === 'person');
  const origin = cardMode ? 'card' : form.originType === 'person' ? 'person' : 'institution';
  const step = (value: number) =>
    value === 2
      ? form.direction === 'borrowed'
        ? 3
        : 2
      : value + (form.direction === 'borrowed' || showSource ? 1 : 0);
  const chooseOrigin = (next: 'institution' | 'person' | 'card') => {
    setCardOrigin(next === 'card');
    if (next === 'card') {
      if (!creditBooks.some((item) => item.key === cardKey)) setCardKey(creditBooks[0]?.key ?? '');
      return;
    }
    onChange(
      next === 'person'
        ? { originType: 'person', institutionId: '' }
        : {
            originType: 'institution',
            institutionId:
              form.institutionId || (institutions[0] ? String(institutions[0].id) : ''),
          },
    );
  };
  const hasOptionalDetails =
    Boolean(form.cae.trim()) ||
    [form.insuranceAmount, form.feeAmount, form.otherCostAmount].some((value) =>
      isPositive(value, form.currency),
    );
  const validationProps = {
    invalid: Boolean(form.error),
    errorId: form.error ? 'loan-form-error' : undefined,
  };
  useEffect(() => {
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !form.submitting) onCancel();
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      document.body.style.overflow = previousOverflow;
    };
  }, [form.submitting, onCancel]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="loan-form-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4 backdrop-blur-[2px]"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !form.submitting) onCancel();
      }}
    >
      <form
        onSubmit={cardMode ? (event) => event.preventDefault() : onSubmit}
        aria-describedby={form.error ? 'loan-form-error' : undefined}
        className="max-h-[calc(100vh-2rem)] w-full max-w-[1040px] overflow-y-auto rounded-[14px] border border-border bg-popover p-5 text-popover-foreground shadow-2xl shadow-black/30"
      >
        <div className="mb-5 flex items-start justify-between gap-4 border-b border-border/70 pb-4">
          <div>
            <h2 id="loan-form-title" className="text-[19px] font-semibold text-foreground">
              {form.direction === 'borrowed' ? 'Nueva deuda' : 'Nueva cuenta por cobrar'}
            </h2>
            <p className="mt-1 text-xs text-muted-foreground">Los campos con * son obligatorios.</p>
            {form.mode === 'create' && (
              <button
                type="button"
                onClick={onOldDebt}
                className="mt-1 min-h-9 rounded text-left text-sm font-semibold text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:text-teal-300"
              >
                ¿Es una deuda que ya venías pagando? Regístrala acá
              </button>
            )}
          </div>
          <Button aria-label="Cerrar formulario" onClick={onCancel} disabled={form.submitting}>
            ×
          </Button>
        </div>
        <div className="grid items-start gap-5 min-[821px]:grid-cols-[minmax(0,1fr)_340px]">
          <div>
            <fieldset className="mt-5 border-0 p-0">
              <legend className="text-sm font-semibold text-foreground">
                1. ¿Qué tipo de registro es?
              </legend>
              <div
                role="group"
                aria-label="Tipo de obligación"
                className="mt-3 inline-flex gap-0.5 rounded-xl bg-muted p-1"
              >
                {(['borrowed', 'lent'] as LoanDirection[]).map((direction) => (
                  <button
                    key={direction}
                    type="button"
                    aria-pressed={form.direction === direction}
                    onClick={() =>
                      onChange({
                        direction,
                        originType: direction === 'lent' ? 'person' : form.originType,
                      })
                    }
                    className={`h-9 rounded-[9px] px-4 text-sm font-semibold transition-colors ${form.direction === direction ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground'}`}
                  >
                    {directionLabel(direction)}
                  </button>
                ))}
              </div>
            </fieldset>
            {form.direction === 'borrowed' && (
              <fieldset className="mt-6 border-0 p-0">
                <legend className="text-sm font-semibold text-foreground">
                  2. ¿De dónde viene la deuda? *
                </legend>
                <div
                  role="radiogroup"
                  aria-label="Origen de la deuda"
                  className={`mt-3 grid gap-2.5 ${canUseCard ? 'min-[821px]:grid-cols-3' : 'min-[821px]:grid-cols-2'}`}
                >
                  {(
                    [
                      [
                        'institution',
                        'Banco o institución',
                        'Crédito con tasa y calendario de cuotas',
                        'B',
                        'bg-muted text-slate-700 dark:text-slate-200',
                      ],
                      [
                        'person',
                        'Persona',
                        'Familia o amigos, con o sin fecha de pago',
                        'P',
                        'bg-amber-100 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300',
                      ],
                      ...(canUseCard
                        ? [
                            [
                              'card',
                              'Tarjeta de crédito',
                              'Compra en cuotas que sigue los ciclos de la tarjeta',
                              'T',
                              'bg-teal-100 text-teal-800 dark:bg-teal-950/50 dark:text-teal-300',
                            ] as const,
                          ]
                        : []),
                    ] as const
                  ).map(([value, title, detail, initial, tone]) => (
                    <button
                      key={value}
                      type="button"
                      role="radio"
                      aria-checked={origin === value}
                      onClick={() => chooseOrigin(value)}
                      className={`relative rounded-xl border p-3.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                        origin === value
                          ? 'border-primary bg-primary/5 ring-1 ring-primary'
                          : 'border-border bg-background hover:bg-muted/50'
                      }`}
                    >
                      <span
                        aria-hidden="true"
                        className={`inline-flex h-[30px] w-[30px] items-center justify-center rounded-lg text-[13px] font-bold ${tone}`}
                      >
                        {initial}
                      </span>
                      <span className="mt-2 block text-sm font-bold text-foreground">{title}</span>
                      <span className="mt-0.5 block text-xs text-muted-foreground">{detail}</span>
                    </button>
                  ))}
                </div>
                {cardMode && (
                  <>
                    <p className="mb-2 mt-4 text-xs font-semibold text-foreground">
                      ¿Con qué tarjeta? *
                    </p>
                    <div
                      role="radiogroup"
                      aria-label="Tarjeta de crédito"
                      className="grid gap-2.5 min-[821px]:grid-cols-2"
                    >
                      {creditBooks.map((item) => {
                        const snapshot = cardSnapshots[item.key];
                        const limit = item.book.credit_limit;
                        const currency = item.book.currency;
                        const used = snapshot ? amountUnits(snapshot.obligation, currency) : 0n;
                        const limitUnits = limit ? amountUnits(limit, currency) : 0n;
                        const percent =
                          limitUnits > 0n
                            ? Math.max(0, Math.min(100, Number((used * 100n) / limitUnits)))
                            : 0;
                        return (
                          <button
                            key={item.key}
                            type="button"
                            role="radio"
                            aria-checked={cardKey === item.key}
                            onClick={() => setCardKey(item.key)}
                            className={`rounded-xl border bg-background p-3.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                              cardKey === item.key
                                ? 'border-primary ring-1 ring-primary'
                                : 'border-border hover:bg-muted/50'
                            }`}
                          >
                            <span className="flex items-center gap-2.5">
                              <span
                                aria-hidden="true"
                                className={`flex h-7 w-10 shrink-0 items-center justify-center rounded-md text-[10px] font-bold text-white ${currency === 'CLP' ? 'bg-teal-700' : 'bg-blue-900'}`}
                              >
                                {currency}
                              </span>
                              <span className="min-w-0">
                                <span className="block truncate text-sm font-bold text-foreground">
                                  {item.label}
                                </span>
                                <span className="block text-xs text-muted-foreground">
                                  {[
                                    item.card.network,
                                    item.card.last_four ? `•${item.card.last_four}` : null,
                                  ]
                                    .filter(Boolean)
                                    .join(' ') || 'Tarjeta de crédito'}
                                </span>
                              </span>
                            </span>
                            {limit && (
                              <span
                                aria-hidden="true"
                                className="mt-2.5 block h-[5px] overflow-hidden rounded-full bg-muted"
                              >
                                <span
                                  className={`block h-full rounded-full ${percent >= 80 ? 'bg-amber-500' : 'bg-primary'}`}
                                  style={{ width: `${percent}%` }}
                                />
                              </span>
                            )}
                            <span className="mt-1.5 flex justify-between gap-2 text-xs text-muted-foreground">
                              <span>
                                {!snapshot ? (
                                  'Cargando cupo…'
                                ) : limit ? (
                                  <>
                                    Disponible{' '}
                                    <strong className="text-foreground">
                                      {formatAmount(
                                        unitsToAmount(limitUnits - used, currency),
                                        currency,
                                      )}
                                    </strong>{' '}
                                    de {formatAmount(limit, currency)}
                                  </>
                                ) : (
                                  <>
                                    Deuda{' '}
                                    <strong className="text-foreground">
                                      {formatAmount(snapshot.obligation, currency)}
                                    </strong>{' '}
                                    · sin cupo registrado
                                  </>
                                )}
                              </span>
                              {snapshot && (
                                <span>
                                  {snapshot.cycle
                                    ? `Cierra ${formatDate(snapshot.cycle.closing_on)}`
                                    : 'Sin ciclo abierto'}
                                </span>
                              )}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                    <p className="mt-2 text-xs text-muted-foreground">
                      Solo aparecen tarjetas de crédito activas. Las de débito se registran como
                      gasto desde su cuenta.
                    </p>
                  </>
                )}
              </fieldset>
            )}
            {!cardMode && (
              <fieldset className="mt-6 border-0 p-0">
                <legend className="text-sm font-semibold text-foreground">
                  {step(2)}. Detalles
                </legend>
                <div className="mt-3 grid gap-3 min-[821px]:grid-cols-2">
                  <Field
                    {...validationProps}
                    label="Nombre para identificarlo"
                    help="Un nombre corto que te permita reconocer este crédito o préstamo, por ejemplo: Crédito de consumo BancoEstado."
                    required
                  >
                    <input
                      ref={nameRef}
                      value={form.name}
                      onChange={(e) => onChange({ name: e.target.value })}
                      className={inputClass}
                      placeholder="Ej: Crédito de consumo"
                    />
                  </Field>
                  {form.direction === 'borrowed' ? (
                    !isPerson && (
                      <Field
                        {...validationProps}
                        label="Banco o institución"
                        help="Selecciona el banco o la institución que te prestó."
                        required
                      >
                        <select
                          value={form.institutionId}
                          onChange={(event) =>
                            onChange({
                              originType: 'institution',
                              institutionId: event.target.value,
                            })
                          }
                          className={inputClass}
                        >
                          <option value="">Selecciona quién te prestó</option>
                          {institutions.map((item) => (
                            <option key={item.id} value={item.id}>
                              {item.alias || item.name}
                            </option>
                          ))}
                        </select>
                      </Field>
                    )
                  ) : (
                    <Field
                      {...validationProps}
                      label="¿A quién le prestaste?"
                      help="Guarda solo un nombre o alias para reconocerla. No ingreses RUT, teléfono ni otros datos sensibles."
                      required
                    >
                      <input
                        value={form.counterpartyAlias}
                        onChange={(e) => onChange({ counterpartyAlias: e.target.value })}
                        className={inputClass}
                        placeholder="Solo un alias, sin RUT ni contacto"
                      />
                    </Field>
                  )}
                  {form.direction === 'borrowed' && isPerson && (
                    <Field
                      {...validationProps}
                      label="Persona a quien debes"
                      help="Guarda solo un nombre o alias para reconocerla. No ingreses RUT, teléfono ni otros datos sensibles."
                      required
                    >
                      <input
                        value={form.counterpartyAlias}
                        onChange={(e) => onChange({ counterpartyAlias: e.target.value })}
                        className={inputClass}
                        placeholder="Solo un alias, sin RUT ni contacto"
                      />
                    </Field>
                  )}
                  {!cardMode && !showSource && (
                    <div className="min-[821px]:col-span-2">
                      {form.direction === 'borrowed' && (
                        <Field
                          {...validationProps}
                          label="¿Cómo recibiste esta deuda?"
                          help="Si no recibiste dinero sino un bien (por ejemplo, alguien te pagó un teléfono), elige “Financió una compra”: se registra como gasto y no cambia el saldo de tus cuentas."
                          required
                        >
                          <select
                            value={form.disbursementMode}
                            onChange={(event) =>
                              onChange({
                                disbursementMode: event.target.value as LoanDisbursementMode,
                              })
                            }
                            className={inputClass}
                          >
                            <option value="cash">Recibí dinero en una cuenta</option>
                            <option value="purchase">Financió una compra o un bien</option>
                          </select>
                        </Field>
                      )}
                      {form.direction === 'borrowed' && form.disbursementMode === 'purchase' ? (
                        <Field
                          {...validationProps}
                          label="Categoría del gasto"
                          help="El monto inicial se registrará como gasto en esta categoría al activar la deuda."
                          required
                          after={
                            <LoanNewCategory
                              type="expense"
                              onSelect={(id) => onChange({ disbursementCategoryId: id })}
                            />
                          }
                        >
                          <select
                            value={form.disbursementCategoryId}
                            onChange={(event) =>
                              onChange({ disbursementCategoryId: event.target.value })
                            }
                            className={inputClass}
                          >
                            <option value="">Selecciona una categoría de gasto</option>
                            {categories.map((category) => (
                              <option key={category.id} value={category.id}>
                                {category.name}
                              </option>
                            ))}
                          </select>
                        </Field>
                      ) : (
                        <Field
                          {...validationProps}
                          label={
                            form.direction === 'borrowed'
                              ? 'Cuenta donde recibiste el dinero'
                              : 'Cuenta desde donde lo entregaste'
                          }
                          help={
                            form.direction === 'borrowed'
                              ? 'Al activar la deuda registraremos el dinero recibido como entrada en esta cuenta.'
                              : 'Al activar el préstamo registraremos el dinero entregado como salida desde esta cuenta.'
                          }
                          required
                        >
                          <select
                            value={form.disbursementAccountId}
                            onChange={(event) =>
                              onChange({ disbursementAccountId: event.target.value })
                            }
                            className={inputClass}
                          >
                            <option value="">Selecciona una cuenta en {form.currency}</option>
                            {accounts.map((account) => (
                              <option key={account.id} value={account.id}>
                                {account.name} · {account.currency}
                              </option>
                            ))}
                          </select>
                        </Field>
                      )}
                    </div>
                  )}
                </div>
              </fieldset>
            )}
            {showSource && (
              <fieldset className="mt-6 border-0 p-0">
                <legend className="text-sm font-semibold text-foreground">
                  3. ¿De dónde salió el dinero? *
                </legend>
                <div
                  role="radiogroup"
                  aria-label="Origen del dinero prestado"
                  className="mt-3 grid gap-2.5 min-[821px]:grid-cols-2"
                >
                  {(
                    [
                      ['account', 'De mi cuenta', 'Ya tenía el dinero y se lo transferí'],
                      [
                        'advance',
                        'Saqué un avance de mi tarjeta',
                        'El avance llegó a mi cuenta y de ahí se lo transferí',
                      ],
                    ] as const
                  ).map(([value, title, detail]) => {
                    const active = value === 'advance' ? advanceMode : !advanceMode;
                    return (
                      <button
                        key={value}
                        type="button"
                        role="radio"
                        aria-checked={active}
                        onClick={() =>
                          onChange({
                            advanceCardKey:
                              value === 'advance'
                                ? (advanceBooks[0]?.key ?? creditBooks[0].key)
                                : '',
                          })
                        }
                        className={`rounded-xl border p-3.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                          active
                            ? 'border-primary bg-primary/5 ring-1 ring-primary'
                            : 'border-border bg-background hover:bg-muted/50'
                        }`}
                      >
                        <span className="block text-sm font-bold text-foreground">{title}</span>
                        <span className="mt-0.5 block text-xs text-muted-foreground">{detail}</span>
                      </button>
                    );
                  })}
                </div>
                {advanceMode && (
                  <>
                    <p className="mb-2 mt-4 text-xs font-semibold text-foreground">
                      Tarjeta del avance *
                    </p>
                    {advanceBooks.length === 0 ? (
                      <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-300">
                        No tienes tarjetas de crédito en {form.currency}. Cambia la moneda del
                        préstamo o elige “De mi cuenta”.
                      </p>
                    ) : (
                      <div
                        role="radiogroup"
                        aria-label="Tarjeta del avance"
                        className="grid gap-2.5 min-[821px]:grid-cols-2"
                      >
                        {advanceBooks.map((item) => {
                          const snapshot = cardSnapshots[item.key];
                          const limit = item.book.credit_limit;
                          const available =
                            limit && snapshot
                              ? amountUnits(limit, item.book.currency) -
                                amountUnits(snapshot.obligation, item.book.currency)
                              : null;
                          return (
                            <button
                              key={item.key}
                              type="button"
                              role="radio"
                              aria-checked={form.advanceCardKey === item.key}
                              onClick={() => onChange({ advanceCardKey: item.key })}
                              className={`rounded-xl border bg-background p-3.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                                form.advanceCardKey === item.key
                                  ? 'border-primary ring-1 ring-primary'
                                  : 'border-border hover:bg-muted/50'
                              }`}
                            >
                              <span className="block text-sm font-bold text-foreground">
                                {item.label}
                              </span>
                              <span className="mt-1 flex justify-between gap-2 text-xs text-muted-foreground">
                                <span>
                                  {!snapshot ? (
                                    'Cargando cupo…'
                                  ) : available !== null && limit ? (
                                    <>
                                      Disponible{' '}
                                      <strong className="text-foreground">
                                        {formatAmount(
                                          unitsToAmount(available, item.book.currency),
                                          item.book.currency,
                                        )}
                                      </strong>{' '}
                                      de {formatAmount(limit, item.book.currency)}
                                    </>
                                  ) : (
                                    'Sin cupo registrado'
                                  )}
                                </span>
                                {snapshot && (
                                  <span>
                                    {snapshot.cycle
                                      ? `Cierra ${formatDate(snapshot.cycle.closing_on)}`
                                      : 'Sin ciclo abierto'}
                                  </span>
                                )}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </>
                )}
                <div className="mt-3 grid gap-3 min-[821px]:grid-cols-2">
                  <Field
                    {...validationProps}
                    label={
                      advanceMode
                        ? 'Cuenta donde llegó el avance'
                        : 'Cuenta desde donde lo entregaste'
                    }
                    help={
                      advanceMode
                        ? 'El avance entra a esta cuenta y el préstamo sale de ella: su saldo queda igual.'
                        : 'Al activar el préstamo registraremos el dinero entregado como salida desde esta cuenta.'
                    }
                    required
                  >
                    <select
                      value={form.disbursementAccountId}
                      onChange={(event) => onChange({ disbursementAccountId: event.target.value })}
                      className={inputClass}
                    >
                      <option value="">Selecciona una cuenta en {form.currency}</option>
                      {accounts.map((account) => (
                        <option key={account.id} value={account.id}>
                          {account.name} · {account.currency}
                        </option>
                      ))}
                    </select>
                  </Field>
                  {advanceMode && (
                    <Field
                      {...validationProps}
                      label="Cuotas del avance en la tarjeta"
                      help="En cuántos ciclos de facturación lo pagarás a la tarjeta (1 a 60)."
                      required
                    >
                      <input
                        type="number"
                        min={1}
                        max={60}
                        value={form.advanceInstallments}
                        onChange={(event) => onChange({ advanceInstallments: event.target.value })}
                        className={inputClass}
                      />
                    </Field>
                  )}
                </div>
                {advanceMode && (
                  <details
                    className="mt-3 rounded-lg border border-border/70 bg-muted/15"
                    open={Boolean(form.advanceInterest || form.advanceFee) || undefined}
                  >
                    <summary className="cursor-pointer px-3 py-2.5 text-sm font-medium text-foreground">
                      Interés y comisión del avance
                      <span className="ml-2 text-xs font-normal text-muted-foreground">
                        opcional, los pagas tú
                      </span>
                    </summary>
                    <div className="grid gap-3 border-t border-border/70 p-3 min-[821px]:grid-cols-3">
                      <MoneyField
                        {...validationProps}
                        label="Interés total"
                        help="Se registra como gasto financiero tuyo."
                        currency={form.currency}
                        value={form.advanceInterest}
                        onChange={(value) => onChange({ advanceInterest: value })}
                      />
                      <MoneyField
                        {...validationProps}
                        label="Comisión"
                        help="Cobro del banco por el avance, si lo hubo."
                        currency={form.currency}
                        value={form.advanceFee}
                        onChange={(value) => onChange({ advanceFee: value })}
                      />
                      <Field
                        {...validationProps}
                        label="Categoría del costo"
                        help="Categoría de gasto para el interés y la comisión."
                        after={
                          <LoanNewCategory
                            type="expense"
                            onSelect={(id) => onChange({ advanceCostCategoryId: id })}
                          />
                        }
                      >
                        <select
                          value={form.advanceCostCategoryId}
                          onChange={(event) =>
                            onChange({ advanceCostCategoryId: event.target.value })
                          }
                          className={inputClass}
                        >
                          <option value="">Selecciona una categoría</option>
                          {categories.map((category) => (
                            <option key={category.id} value={category.id}>
                              {category.name}
                            </option>
                          ))}
                        </select>
                      </Field>
                    </div>
                  </details>
                )}
                {advanceMode && (
                  <p className="mt-3 rounded-lg border border-teal-200 bg-teal-50 px-3 py-2 text-sm text-teal-900 dark:border-teal-900 dark:bg-teal-950/30 dark:text-teal-200">
                    Al guardar se registran dos movimientos: el <strong>avance</strong> (sube la
                    deuda de la tarjeta y entra a tu cuenta) y el <strong>préstamo</strong> (sale de
                    tu cuenta y te deben). El monto prestado no es gasto ni ingreso; solo el interés
                    y la comisión cuentan como gasto tuyo.
                  </p>
                )}
              </fieldset>
            )}
            {cardMode ? (
              <fieldset className="mt-6 border-0 p-0">
                <legend className="text-sm font-semibold text-foreground">
                  3. Compra y cuotas
                </legend>
                <div className="mt-3">
                  <CardPurchaseForm
                    key={cardKey}
                    embedded
                    books={creditBooks}
                    selectedKey={cardKey}
                    hideBookSelect
                    categories={categories}
                    onCategoryCreated={addCategory}
                    defaultDescription={form.name}
                    descriptionLabel="¿Qué compraste?"
                    submitLabel="Registrar compra en la tarjeta"
                    onDraftChange={setCardDraft}
                    onSaved={onCardPurchaseSaved}
                    onCancel={onCancel}
                  />
                </div>
              </fieldset>
            ) : (
              <>
                <fieldset className="mt-6 border-0 p-0">
                  <legend className="text-sm font-semibold text-foreground">
                    {step(3)}. Monto y cuotas
                  </legend>
                  <div className="mt-3 grid gap-3 min-[821px]:grid-cols-2">
                    <Field
                      {...validationProps}
                      label="Monto inicial"
                      help="Es el dinero que recibiste o prestaste, sin sumar intereses, seguros ni comisiones. Los miles y centavos se formatean automáticamente."
                      required
                    >
                      <input
                        value={form.principal}
                        onChange={(e) =>
                          onChange({ principal: formatMoneyInput(e.target.value, form.currency) })
                        }
                        onBlur={() =>
                          onChange({
                            principal: normalizeMoneyInput(form.principal, form.currency),
                          })
                        }
                        inputMode="decimal"
                        className={inputClass}
                        placeholder={form.currency === 'CLP' ? '1.000.000' : '1.000,00'}
                      />
                    </Field>
                    <Field
                      {...validationProps}
                      label="Moneda"
                      help="Selecciona la moneda original del crédito o préstamo. Finance Ready no convierte automáticamente entre CLP, USD y EUR."
                      required
                    >
                      <select
                        value={form.currency}
                        onChange={(e) => onChange({ currency: e.target.value as CurrencyCode })}
                        className={inputClass}
                      >
                        {CURRENCIES.map((currency) => (
                          <option key={currency}>{currency}</option>
                        ))}
                      </select>
                    </Field>
                    {!form.noDueDate && (
                      <>
                        <Field
                          {...validationProps}
                          label="Número de cuotas"
                          help="Cantidad total de pagos acordados. En Chile normalmente se expresa como 12, 24, 36 o 48 cuotas."
                          required
                        >
                          <input
                            type="number"
                            min="1"
                            max="600"
                            value={form.installmentCount}
                            onChange={(e) => onChange({ installmentCount: e.target.value })}
                            className={inputClass}
                          />
                        </Field>
                        <Field
                          {...validationProps}
                          label="Cómo se calculan las cuotas"
                          help="Usa “Sin interés” para préstamos donde solo se devuelve el monto inicial. Usa “Cuota fija con interés” cuando cada cuota incluye capital e interés."
                          required
                        >
                          <select
                            value={form.amortizationMethod}
                            onChange={(e) =>
                              onChange({
                                amortizationMethod: e.target.value as LoanAmortizationMethod,
                              })
                            }
                            className={inputClass}
                          >
                            <option value="none">Sin interés</option>
                            <option value="fixed_payment">Con tasa de interés</option>
                          </select>
                        </Field>
                        {form.amortizationMethod === 'fixed_payment' && (
                          <>
                            <Field
                              {...validationProps}
                              label="Tasa de interés"
                              help="Ingresa la tasa indicada en el contrato. No escribas el signo %. Luego señala si esa tasa es mensual o anual."
                              required
                            >
                              <input
                                value={form.rate}
                                onChange={(e) => onChange({ rate: e.target.value })}
                                inputMode="decimal"
                                className={inputClass}
                                placeholder="Ej: 1.5"
                              />
                            </Field>
                            <Field
                              {...validationProps}
                              label="La tasa informada es"
                              help="Indica si la tasa del contrato corresponde a un mes o a un año. No confundas este dato con la CAE."
                              required
                            >
                              <select
                                value={form.ratePeriod}
                                onChange={(e) =>
                                  onChange({ ratePeriod: e.target.value as LoanRatePeriod })
                                }
                                className={inputClass}
                              >
                                <option value="monthly">Mensual</option>
                                <option value="annual_effective">Anual efectiva</option>
                              </select>
                            </Field>
                          </>
                        )}
                      </>
                    )}
                  </div>
                </fieldset>
                <fieldset className="mt-6 border-0 p-0">
                  <legend className="text-sm font-semibold text-foreground">
                    {step(4)}. Fechas
                  </legend>
                  <div className="mt-3 grid gap-3 min-[821px]:grid-cols-2">
                    <Field
                      {...validationProps}
                      label={
                        form.direction === 'borrowed' ? 'Fecha del crédito' : 'Fecha del préstamo'
                      }
                      help="Fecha en que recibiste o entregaste el dinero. Sirve como inicio del calendario."
                      required
                    >
                      <input
                        type="date"
                        value={form.startedOn}
                        onChange={(e) => {
                          const startedOn = e.target.value;
                          onChange({
                            startedOn,
                            ...(form.firstDueOn === oneMonthAfter(form.startedOn)
                              ? { firstDueOn: oneMonthAfter(startedOn) }
                              : {}),
                          });
                        }}
                        className={inputClass}
                      />
                    </Field>
                    <label className="flex min-h-11 items-start gap-2.5 rounded-lg border border-border/70 px-3 py-2.5 text-sm min-[821px]:col-span-2">
                      <input
                        type="checkbox"
                        checked={form.noDueDate}
                        onChange={(e) => onChange({ noDueDate: e.target.checked })}
                        className="mt-0.5 h-4 w-4 accent-primary"
                      />
                      <span>
                        <span className="font-medium text-foreground">
                          Sin fecha de pago definida
                        </span>
                        <span className="block text-xs text-muted-foreground">
                          Para acuerdos como “págame cuando puedas”: sin cuotas, interés ni costos.
                          Puedes abonar en cualquier momento y nunca aparecerá como vencida.
                        </span>
                      </span>
                    </label>
                    {!form.noDueDate && (
                      <Field
                        {...validationProps}
                        label="Vencimiento de la primera cuota"
                        help="Fecha límite acordada para pagar la primera cuota. Las siguientes se calculan mensualmente desde esta fecha."
                        required
                      >
                        <input
                          type="date"
                          value={form.firstDueOn}
                          onChange={(e) => onChange({ firstDueOn: e.target.value })}
                          className={inputClass}
                        />
                      </Field>
                    )}
                  </div>
                </fieldset>
                {!form.noDueDate && (
                  <details
                    className="mt-5 rounded-lg border border-border/70 bg-muted/15"
                    open={hasOptionalDetails || undefined}
                  >
                    <summary className="cursor-pointer px-3 py-2.5 text-sm font-medium text-foreground">
                      Opciones adicionales
                      <span className="ml-2 text-xs font-normal text-muted-foreground">
                        CAE, seguro y comisiones
                      </span>
                    </summary>
                    <div className="grid gap-3 border-t border-border/70 p-3 min-[821px]:grid-cols-2">
                      {form.amortizationMethod === 'fixed_payment' && (
                        <Field
                          {...validationProps}
                          label="CAE"
                          help="La Carga Anual Equivalente resume el costo anual del crédito en Chile. Aquí es solo informativa y no se usa para calcular las cuotas."
                        >
                          <input
                            value={form.cae}
                            onChange={(e) => onChange({ cae: e.target.value })}
                            inputMode="decimal"
                            className={inputClass}
                            placeholder="Opcional"
                          />
                        </Field>
                      )}
                      <MoneyField
                        {...validationProps}
                        label="Seguro por cuota"
                        help="Monto del seguro cobrado en cada cuota, si aparece separado en el contrato o cartola."
                        currency={form.currency}
                        value={form.insuranceAmount}
                        onChange={(value) => onChange({ insuranceAmount: value })}
                      />
                      <MoneyField
                        {...validationProps}
                        label="Comisión por cuota"
                        help="Cobro administrativo aplicado en cada cuota. Si no existe, déjalo en cero."
                        currency={form.currency}
                        value={form.feeAmount}
                        onChange={(value) => onChange({ feeAmount: value })}
                      />
                      <MoneyField
                        {...validationProps}
                        label="Otros costos por cuota"
                        help="Otros cobros conocidos que se repiten en cada cuota y no corresponden a capital ni interés."
                        currency={form.currency}
                        value={form.otherCostAmount}
                        onChange={(value) => onChange({ otherCostAmount: value })}
                      />
                    </div>
                  </details>
                )}
                {form.error && (
                  <p
                    id="loan-form-error"
                    role="alert"
                    className="text-sm font-semibold text-destructive md:col-span-2 xl:col-span-3"
                  >
                    {form.error}
                  </p>
                )}
                <div className="mt-5 flex flex-wrap justify-end gap-2 border-t border-border/70 pt-4">
                  <Button onClick={onCancel} disabled={form.submitting}>
                    Cancelar
                  </Button>
                  <Button
                    primary
                    type={preview ? 'button' : 'submit'}
                    onClick={preview ? onActivate : undefined}
                    disabled={form.submitting}
                  >
                    {form.submitting
                      ? preview
                        ? 'Guardando…'
                        : 'Calculando…'
                      : preview
                        ? `Guardar ${form.direction === 'borrowed' ? 'deuda' : 'préstamo'}`
                        : 'Revisar calendario'}
                  </Button>
                </div>
              </>
            )}
          </div>
          <aside
            aria-live="polite"
            className="rounded-[14px] border border-border/70 bg-card p-[22px] min-[821px]:sticky min-[821px]:top-0"
          >
            {cardMode && selectedCard ? (
              <CardPurchaseSummary
                option={selectedCard}
                snapshot={cardSnapshots[selectedCard.key]}
                draft={cardDraft}
              />
            ) : preview ? (
              <SchedulePreview schedule={preview} />
            ) : (
              <div>
                <h3 className="text-sm font-semibold text-foreground">Calendario de cuotas</h3>
                <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
                  Ingresa el monto y el número de cuotas para revisar cuánto pagarías y cuándo.
                </p>
              </div>
            )}
          </aside>
        </div>
      </form>
    </div>
  );
}

function SchedulePreview({ schedule }: { schedule: LoanSchedule }) {
  const firstInstallment = schedule.installments[0];
  const lastInstallment = schedule.installments.at(-1);
  const visibleInstallments =
    schedule.installments.length <= 4
      ? schedule.installments
      : [...schedule.installments.slice(0, 3), lastInstallment!];
  return (
    <div>
      <h3 className="text-sm font-semibold text-foreground">Así quedaría tu calendario</h3>
      <p className="mt-1 text-xs text-muted-foreground">
        Se calcula con los datos que completaste en el formulario.
      </p>
      {firstInstallment && (
        <>
          <p className="mt-3 text-[28px] font-bold tabular-nums text-foreground">
            {formatAmount(firstInstallment.total_amount, schedule.currency)}
          </p>
          <p className="text-xs text-muted-foreground">
            por cuota · {schedule.installments.length}{' '}
            {schedule.installments.length === 1 ? 'cuota' : 'cuotas'}
          </p>
        </>
      )}
      <div className="mt-3 text-sm">
        <div className="flex justify-between gap-3 border-t border-border/70 py-2">
          <span className="text-muted-foreground">Total a pagar</span>
          <strong className="tabular-nums text-foreground">
            {formatAmount(schedule.total, schedule.currency)}
          </strong>
        </div>
        <div className="flex justify-between gap-3 border-t border-border/70 py-2">
          <span className="text-muted-foreground">Costo del crédito</span>
          <strong className="tabular-nums text-foreground">
            {formatAmount(
              subtractAmounts(schedule.total, schedule.principal_total, schedule.currency),
              schedule.currency,
            )}
          </strong>
        </div>
        {lastInstallment && (
          <div className="flex justify-between gap-3 border-t border-border/70 py-2">
            <span className="text-muted-foreground">Última cuota</span>
            <strong className="text-right text-foreground">
              {formatDate(lastInstallment.due_on)}
            </strong>
          </div>
        )}
      </div>
      <div className="mt-3 space-y-2 text-xs">
        {visibleInstallments.map((installment, index) => (
          <div key={`preview-${installment.sequence}`}>
            {schedule.installments.length > 4 && index === 3 && (
              <p className="mb-2 text-muted-foreground">
                … {schedule.installments.length - 4} cuotas más
              </p>
            )}
            <div className="flex items-center justify-between gap-3 text-muted-foreground">
              <span>
                Cuota {installment.sequence} · {formatDate(installment.due_on)}
              </span>
              <span className="shrink-0 tabular-nums">
                {formatAmount(installment.total_amount, schedule.currency)}
              </span>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function OverviewMetrics({
  borrowed,
  lent,
  borrowedCount,
  lentCount,
  nextLoan,
}: {
  borrowed: Array<[CurrencyCode, string]>;
  lent: Array<[CurrencyCode, string]>;
  borrowedCount: number;
  lentCount: number;
  nextLoan: LoanObligation | null;
}) {
  return (
    <section aria-label="Resumen" className="grid gap-3 min-[821px]:grid-cols-3">
      <MoneyMetric
        label="Yo debo"
        count={borrowedCount}
        countLabel={borrowedCount === 1 ? 'deuda activa' : 'deudas activas'}
        amounts={borrowed}
        tone="outgoing"
      />
      <MoneyMetric
        label="Me deben"
        count={lentCount}
        countLabel={lentCount === 1 ? 'préstamo activo' : 'préstamos activos'}
        amounts={lent}
        tone="incoming"
      />
      <div className="rounded-xl border border-border/70 bg-card px-4 py-3.5">
        <p className="text-xs font-medium text-muted-foreground">Próximo vencimiento</p>
        {nextLoan?.next_installment ? (
          <>
            <p className="mt-0.5 text-[22px] font-semibold tabular-nums text-foreground">
              {formatDate(nextLoan.next_installment.due_on)}
            </p>
            <p className="mt-0.5 truncate text-xs text-muted-foreground">
              {nextLoan.name} ·{' '}
              {formatAmount(nextLoan.next_installment.remaining_amount, nextLoan.currency)}
            </p>
          </>
        ) : (
          <>
            <p className="mt-0.5 text-[22px] font-semibold text-foreground">—</p>
            <p className="mt-0.5 text-xs text-muted-foreground">Sin cuotas pendientes</p>
          </>
        )}
      </div>
    </section>
  );
}

function MoneyMetric({
  label,
  count,
  countLabel,
  amounts,
  tone,
}: {
  label: string;
  count: number;
  countLabel: string;
  amounts: Array<[CurrencyCode, string]>;
  tone: 'outgoing' | 'incoming';
}) {
  return (
    <div className="rounded-xl border border-border/70 bg-card px-4 py-3.5">
      <p className="text-xs font-medium text-muted-foreground">{label}</p>
      {amounts.length === 0 ? (
        <p
          className={`mt-0.5 text-[22px] font-semibold tabular-nums ${tone === 'outgoing' ? 'text-rose-700 dark:text-rose-300' : 'text-primary'}`}
        >
          {formatAmount('0', 'CLP')}
        </p>
      ) : (
        <div className="mt-0.5 space-y-0.5">
          {amounts.map(([currency, amount]) => (
            <p
              key={currency}
              className={`text-[22px] font-semibold tabular-nums ${tone === 'outgoing' ? 'text-rose-700 dark:text-rose-300' : 'text-primary'}`}
            >
              {formatAmount(amount, currency)}
            </p>
          ))}
        </div>
      )}
      <p className="mt-0.5 text-xs text-muted-foreground">
        {count} {countLabel}
      </p>
    </div>
  );
}

type LoanGroupMode = 'party' | 'none';

type LoanGroup = {
  key: string;
  name: string;
  kind: string;
  loans: LoanObligation[];
  totals: Array<[CurrencyCode, string]>;
  overdueCount: number;
};

function unitsToAmount(units: bigint, currency: CurrencyCode): string {
  if (currency === 'CLP') return units.toString();
  const negative = units < 0n;
  const absolute = negative ? -units : units;
  return `${negative ? '-' : ''}${absolute / 100n}.${(absolute % 100n).toString().padStart(2, '0')}`;
}

function CardPurchaseSummary({
  option,
  snapshot,
  draft,
}: {
  option: CreditBookOption;
  snapshot: { obligation: string; cycle: CardBillingCycle | null } | undefined;
  draft: CardPurchaseDraft;
}) {
  const { book } = option;
  const currency = book.currency;
  const limit = book.credit_limit;
  const remaining =
    limit && snapshot && draft.amount
      ? amountUnits(limit, currency) -
        amountUnits(snapshot.obligation, currency) -
        amountUnits(draft.amount, currency)
      : null;
  return (
    <div className="flex flex-col gap-3.5">
      <h3 className="text-sm font-semibold text-foreground">Resumen de la compra</h3>
      <dl className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-2.5 text-[13px]">
        <dt className="text-muted-foreground">Tarjeta</dt>
        <dd className="text-right font-semibold text-foreground">
          {option.card.alias} · {currency}
        </dd>
        <dt className="text-muted-foreground">Total en la tarjeta</dt>
        <dd className="text-right font-semibold tabular-nums text-foreground">
          {draft.amount ? formatAmount(draft.amount, currency) : '—'}
        </dd>
        <dt className="text-muted-foreground">Cuotas</dt>
        <dd className="text-right font-semibold text-foreground">
          {draft.installments >= 1
            ? `${draft.installments} ${draft.installments === 1 ? 'ciclo' : 'ciclos'}`
            : '—'}
        </dd>
        <dt className="text-muted-foreground">Primera cuota</dt>
        <dd className="text-right font-semibold text-foreground">
          {snapshot?.cycle
            ? `Pagar hasta ${formatDate(snapshot.cycle.due_on)}`
            : 'Sin ciclo abierto'}
        </dd>
        {limit && (
          <>
            <dt className="text-muted-foreground">Cupo después</dt>
            <dd
              className={`text-right font-semibold tabular-nums ${remaining !== null && remaining < 0n ? 'text-destructive' : 'text-foreground'}`}
            >
              {remaining !== null
                ? formatAmount(unitsToAmount(remaining, currency), currency)
                : '—'}
            </dd>
          </>
        )}
      </dl>
      <p className="rounded-lg border border-teal-200 bg-teal-50 px-3 py-2.5 text-xs leading-relaxed text-teal-900 dark:border-teal-900 dark:bg-teal-950/30 dark:text-teal-200">
        Se registra como <strong>compra con tarjeta</strong>, no como préstamo: suma a la deuda de
        la tarjeta y cuenta como gasto. Tus cuentas no cambian hasta que pagues la tarjeta en Bancos
        y tarjetas.
      </p>
    </div>
  );
}

type CardDebt = {
  option: CreditBookOption;
  obligation: string;
  nextCycle: CardBillingCycle | null;
  nextAmount: string | null;
};

function CreditCardDebts({
  books,
  reloadKey,
  onRegister,
}: {
  books: CreditBookOption[];
  reloadKey: number;
  onRegister: (key: string) => void;
}) {
  const { token } = useAuth();
  const [debts, setDebts] = useState<CardDebt[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    Promise.all(
      books.map(async (option) => {
        const { card, book } = option;
        const [total, cycles] = await Promise.all([
          getCardObligation(token, card.id, book.id),
          listAllBillingCycles(token, card.id, book.id),
        ]);
        const nextCycle =
          [...cycles]
            .filter((cycle) => cycle.status !== 'paid')
            .sort((left, right) => left.due_on.localeCompare(right.due_on))[0] ?? null;
        const next = nextCycle
          ? await getCardObligation(token, card.id, book.id, nextCycle.id)
          : null;
        return {
          option,
          obligation: total.obligation,
          nextCycle,
          nextAmount: next?.obligation ?? null,
        };
      }),
    )
      .then((items) => {
        if (cancelled) return;
        setDebts(items);
        setError(null);
      })
      .catch((caught: CardsApiError) => {
        if (!cancelled) setError(caught.message ?? 'No se pudo cargar la deuda de las tarjetas.');
      });
    return () => {
      cancelled = true;
    };
  }, [token, books, reloadKey]);

  return (
    <section aria-labelledby="card-debts-title" className="flex flex-col gap-3">
      <h2
        id="card-debts-title"
        className="text-xs font-extrabold uppercase tracking-wide text-muted-foreground"
      >
        Tarjetas de crédito
      </h2>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      {!debts && !error && (
        <p className="text-sm text-muted-foreground">Cargando deuda de tarjetas…</p>
      )}
      {debts?.map(({ option, obligation, nextCycle, nextAmount }) => {
        const { card, book } = option;
        const limit = book.credit_limit;
        const used = amountUnits(obligation, book.currency);
        const limitUnits = limit ? amountUnits(limit, book.currency) : 0n;
        const percent = limitUnits > 0n ? Math.min(100, Number((used * 100n) / limitUnits)) : 0;
        const hasNext = nextCycle && nextAmount && amountUnits(nextAmount, book.currency) > 0n;
        return (
          <article
            key={option.key}
            className="overflow-hidden rounded-[14px] border border-border bg-card"
          >
            <header className="grid grid-cols-[40px_minmax(0,1fr)_auto] items-center gap-3.5 border-b border-border bg-muted/30 px-5 py-4">
              <span
                aria-hidden="true"
                className="flex h-7 w-10 items-center justify-center rounded-md bg-teal-700 text-[10px] font-bold text-white"
              >
                {book.currency}
              </span>
              <div className="min-w-0">
                <h3 className="text-[15px] font-bold text-foreground">{option.label}</h3>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  {[card.network, card.last_four ? `•${card.last_four}` : null]
                    .filter(Boolean)
                    .join(' ')}
                  {limit
                    ? ` · usado ${formatAmount(obligation, book.currency)} de ${formatAmount(limit, book.currency)}`
                    : ''}
                </p>
                {limit && (
                  <div
                    role="meter"
                    aria-label="Cupo usado"
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={percent}
                    className="mt-1.5 h-1.5 max-w-[280px] overflow-hidden rounded-full bg-muted"
                  >
                    <div
                      className={`h-full rounded-full ${percent >= 80 ? 'bg-amber-500' : 'bg-teal-600'}`}
                      style={{ width: `${percent}%` }}
                    />
                  </div>
                )}
              </div>
              <div className="text-right">
                <p className="text-lg font-bold tabular-nums text-foreground">
                  {formatAmount(obligation, book.currency)}
                </p>
                <p className="text-xs text-muted-foreground">deuda registrada</p>
              </div>
            </header>
            {hasNext && nextCycle && nextAmount && (
              <div className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-4 border-b border-border/60 py-3.5 pl-[74px] pr-5">
                <div>
                  <p className="text-sm font-semibold text-foreground">
                    Próximo pago de la tarjeta
                  </p>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    Ciclo que cierra {formatDate(nextCycle.closing_on)}
                  </p>
                </div>
                <p className="text-xs font-semibold text-amber-800 dark:text-amber-300">
                  Pagar hasta {formatDate(nextCycle.due_on)}
                </p>
                <p className="text-right text-sm font-semibold tabular-nums text-foreground">
                  {formatAmount(nextAmount, book.currency)}
                </p>
              </div>
            )}
            <div className="flex flex-wrap items-center justify-between gap-3 py-3 pl-[74px] pr-5 text-[13px]">
              <span className="text-muted-foreground">
                Incluye cuotas futuras ya registradas. No estima pago mínimo.
              </span>
              <span className="flex gap-3 font-semibold">
                <button
                  type="button"
                  onClick={() => onRegister(option.key)}
                  className="text-primary hover:underline"
                >
                  Registrar compra
                </button>
                <Link to="/bancos-tarjetas" className="text-primary hover:underline">
                  Pagar en Cuentas y tarjetas
                </Link>
              </span>
            </div>
          </article>
        );
      })}
    </section>
  );
}

function LoanList({
  tab,
  loans,
  history,
  institutionById,
  counterpartyById,
  onCreate,
  onOpen,
}: {
  tab: TabId;
  loans: LoanObligation[];
  history: LoanObligation[];
  institutionById: Map<number, FinancialInstitution>;
  counterpartyById: Map<number, FinancialCounterparty>;
  onCreate: () => void;
  onOpen: (loan: LoanObligation) => void;
}) {
  const [groupMode, setGroupMode] = useState<LoanGroupMode>('party');
  const groupable = tab === 'borrowed' || tab === 'lent';
  const empty =
    tab === 'borrowed'
      ? {
          icon: '💳',
          title: 'No tienes deudas registradas',
          description:
            'Registra un crédito o una compra en cuotas para llevar el control de lo que debes.',
          action: 'Agregar una deuda',
        }
      : tab === 'lent'
        ? {
            icon: '🤝',
            title: 'Nadie te debe dinero por ahora',
            description:
              'Si le prestas plata a alguien, regístralo y te ayudamos a recordar los cobros.',
            action: 'Registrar un préstamo',
          }
        : {
            icon: '🧾',
            title: 'Aún no registras deudas ni préstamos',
            description:
              'Agrega una deuda o un préstamo y verás aquí cuánto queda por pagar y cuándo vence cada cuota.',
            action: 'Agregar el primero',
          };
  const rowProps = { institutionById, counterpartyById, onOpen };

  if (loans.length === 0 && history.length === 0) {
    return (
      <Card className="overflow-hidden rounded-[14px] p-0">
        <div className="px-5 py-12 text-center">
          <div aria-hidden="true" className="text-[34px]">
            {empty.icon}
          </div>
          <h2 className="mt-2 text-base font-semibold text-foreground">{empty.title}</h2>
          <p className="mx-auto mt-1 max-w-[42ch] text-sm text-muted-foreground">
            {empty.description}
          </p>
          <Button primary className="mt-4" onClick={onCreate}>
            {empty.action}
          </Button>
        </div>
      </Card>
    );
  }

  const groups =
    groupable && groupMode === 'party'
      ? groupLoansByParty(loans, institutionById, counterpartyById)
      : null;
  const partyNoun =
    tab === 'borrowed'
      ? groups?.length === 1
        ? 'acreedor'
        : 'acreedores'
      : groups?.length === 1
        ? 'deudor'
        : 'deudores';

  return (
    <div className="flex flex-col gap-3.5">
      {groupable && loans.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <span id="loan-group-label">Agrupar por</span>
          <div role="group" aria-labelledby="loan-group-label" className="flex gap-1.5">
            {(
              [
                ['party', 'Persona o institución'],
                ['none', 'Sin agrupar'],
              ] as const
            ).map(([mode, label]) => (
              <button
                key={mode}
                type="button"
                aria-pressed={groupMode === mode}
                onClick={() => setGroupMode(mode)}
                className={`min-h-8 rounded-full border px-3 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${groupMode === mode ? 'border-transparent bg-primary/10 text-primary' : 'bg-card text-muted-foreground hover:text-foreground'}`}
              >
                {label}
              </button>
            ))}
          </div>
          <span className="ml-auto tabular-nums">
            {groups ? `${groups.length} ${partyNoun} · ` : ''}
            {loans.length} {loans.length === 1 ? 'activa' : 'activas'}
          </span>
        </div>
      )}

      {loans.length === 0 ? (
        <Card className="rounded-[14px] px-5 py-8 text-center text-sm text-muted-foreground">
          No hay obligaciones activas en esta vista.
        </Card>
      ) : groups ? (
        groups.map((group) => (
          <Card key={group.key} className="overflow-hidden rounded-[14px] p-0">
            <section aria-labelledby={`loan-group-${group.key}`}>
              <header className="grid grid-cols-[2.5rem_minmax(0,1fr)_auto] items-center gap-3.5 border-b bg-muted/30 px-5 py-4">
                <div
                  aria-hidden="true"
                  className={`grid h-10 w-10 place-items-center rounded-full font-semibold ${tab === 'borrowed' ? 'bg-amber-500/10 text-amber-700 dark:text-amber-300' : 'bg-primary/10 text-primary'}`}
                >
                  {group.name.charAt(0).toUpperCase()}
                </div>
                <div className="min-w-0">
                  <h2
                    id={`loan-group-${group.key}`}
                    className="truncate text-[15px] font-semibold text-foreground"
                  >
                    {group.name}
                  </h2>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {group.kind} · {group.loans.length}{' '}
                    {tab === 'borrowed'
                      ? group.loans.length === 1
                        ? 'deuda'
                        : 'deudas'
                      : group.loans.length === 1
                        ? 'préstamo'
                        : 'préstamos'}
                    {group.overdueCount > 0 && (
                      <span className="font-semibold text-rose-700 dark:text-rose-300">
                        {' '}
                        · {group.overdueCount} con cuota vencida
                      </span>
                    )}
                  </p>
                </div>
                <div className="text-right tabular-nums">
                  {group.totals.map(([currency, amount]) => (
                    <p
                      key={currency}
                      className="text-lg font-semibold leading-tight text-foreground"
                    >
                      {formatAmount(amount, currency)}
                    </p>
                  ))}
                  <p className="text-xs text-muted-foreground">
                    por {tab === 'borrowed' ? 'pagar' : 'cobrar'}
                  </p>
                </div>
              </header>
              <div className="divide-y">
                {group.loans.map((loan) => (
                  <LoanRow key={loan.id} loan={loan} nested {...rowProps} />
                ))}
              </div>
            </section>
          </Card>
        ))
      ) : (
        <Card className="overflow-hidden rounded-[14px] p-0">
          <div className="divide-y">
            {loans.map((loan) => (
              <LoanRow key={loan.id} loan={loan} {...rowProps} />
            ))}
          </div>
        </Card>
      )}

      {history.length > 0 && (
        <details className="rounded-[14px] border bg-card">
          <summary className="cursor-pointer px-5 py-3.5 text-sm font-semibold text-foreground">
            Pagadas y cerradas ({history.length})
          </summary>
          <div className="divide-y border-t">
            {history.map((loan) => (
              <LoanRow key={loan.id} loan={loan} {...rowProps} />
            ))}
          </div>
        </details>
      )}
    </div>
  );
}

function groupLoansByParty(
  loans: LoanObligation[],
  institutionById: Map<number, FinancialInstitution>,
  counterpartyById: Map<number, FinancialCounterparty>,
): LoanGroup[] {
  const groups = new Map<string, LoanGroup>();
  for (const loan of loans) {
    const key = loan.institution_id
      ? `institution-${loan.institution_id}`
      : loan.counterparty_id
        ? `person-${loan.counterparty_id}`
        : 'none';
    let group = groups.get(key);
    if (!group) {
      group = {
        key,
        name: loan.institution_id
          ? (institutionById.get(loan.institution_id)?.name ?? 'Institución')
          : loan.counterparty_id
            ? (counterpartyById.get(loan.counterparty_id)?.alias ?? 'Persona')
            : 'Sin contraparte',
        kind: loan.institution_id
          ? 'Institución'
          : loan.counterparty_id
            ? 'Persona'
            : 'Sin contraparte',
        loans: [],
        totals: [],
        overdueCount: 0,
      };
      groups.set(key, group);
    }
    group.loans.push(loan);
    if (loan.is_overdue) group.overdueCount += 1;
  }
  const result = [...groups.values()];
  for (const group of result) group.totals = sumByCurrency(group.loans);
  // Largest pending amount first, comparing only within the same currency (CLP, USD, EUR order).
  return result.sort((left, right) => {
    const [leftCurrency, leftAmount] = left.totals[0] ?? ['EUR', '0'];
    const [rightCurrency, rightAmount] = right.totals[0] ?? ['EUR', '0'];
    const currencyOrder = CURRENCIES.indexOf(leftCurrency) - CURRENCIES.indexOf(rightCurrency);
    if (currencyOrder !== 0) return currencyOrder;
    const difference =
      amountUnits(rightAmount, rightCurrency) - amountUnits(leftAmount, leftCurrency);
    return difference > 0n ? 1 : difference < 0n ? -1 : left.name.localeCompare(right.name, 'es');
  });
}

function amountUnits(value: string, currency: CurrencyCode): bigint {
  const scale = currency === 'CLP' ? 0 : 2;
  const [whole, fraction = ''] = value.split('.');
  return (
    BigInt(whole) * 10n ** BigInt(scale) +
    BigInt(fraction.padEnd(scale, '0').slice(0, scale) || '0')
  );
}

function LoanRow({
  loan,
  nested = false,
  institutionById,
  counterpartyById,
  onOpen,
}: {
  loan: LoanObligation;
  nested?: boolean;
  institutionById: Map<number, FinancialInstitution>;
  counterpartyById: Map<number, FinancialCounterparty>;
  onOpen: (loan: LoanObligation) => void;
}) {
  const source = loan.institution_id
    ? institutionById.get(loan.institution_id)?.name
    : loan.counterparty_id
      ? counterpartyById.get(loan.counterparty_id)?.alias
      : null;
  const progress = Math.min(
    100,
    Math.round((loan.paid_installment_count / loan.installment_count) * 100),
  );
  return (
    <article
      role="button"
      tabIndex={0}
      onClick={() => onOpen(loan)}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          onOpen(loan);
        }
      }}
      className={`grid cursor-pointer items-center gap-4 py-4 pr-5 transition-colors hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring ${
        nested
          ? 'grid-cols-[minmax(0,1fr)] pl-5 min-[821px]:grid-cols-[minmax(0,1fr)_11.875rem_auto] min-[821px]:pl-[4.625rem]'
          : 'grid-cols-[2.5rem_minmax(0,1fr)] pl-5 min-[821px]:grid-cols-[2.5rem_minmax(0,1fr)_11.875rem_auto]'
      }`}
    >
      {!nested && (
        <div
          aria-hidden="true"
          className={`grid h-10 w-10 place-items-center rounded-full text-lg font-semibold ${loan.direction === 'borrowed' ? 'bg-amber-500/10 text-amber-700 dark:text-amber-300' : 'bg-primary/10 text-primary'}`}
        >
          {loan.direction === 'borrowed' ? '↓' : '↑'}
        </div>
      )}
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-semibold text-foreground">{loan.name}</p>
        <p className="mt-0.5 text-xs text-muted-foreground">
          {nested
            ? loanStatusLabel(loan)
            : `${loan.direction === 'borrowed' ? 'Le debes a' : 'Te debe'} ${source || 'Sin contraparte'}`}
        </p>
      </div>
      <div className={nested ? '' : 'col-span-2 min-[821px]:col-span-1'}>
        {loan.first_due_on === null ? (
          <p className="text-xs text-muted-foreground">Sin fecha de pago definida</p>
        ) : (
          <>
            <p className="text-xs tabular-nums text-muted-foreground">
              Cuota {loan.paid_installment_count} de {loan.installment_count}
            </p>
            <div
              role="progressbar"
              aria-label={`Progreso de ${loan.name}`}
              aria-valuemin={0}
              aria-valuemax={loan.installment_count}
              aria-valuenow={loan.paid_installment_count}
              className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-muted"
            >
              <div className="h-full rounded-full bg-primary" style={{ width: `${progress}%` }} />
            </div>
            <p
              className={`mt-1 text-xs tabular-nums ${loan.is_overdue ? 'font-semibold text-rose-700 dark:text-rose-300' : 'text-muted-foreground'}`}
            >
              {loan.next_installment?.due_on
                ? `${loan.is_overdue ? 'Vencida' : 'Próxima'}: ${formatDate(loan.next_installment.due_on)}`
                : 'Sin cuotas pendientes'}
            </p>
          </>
        )}
      </div>
      <div
        className={`tabular-nums ${nested ? 'text-left min-[821px]:text-right' : 'col-span-2 text-left min-[821px]:col-span-1 min-[821px]:text-right'}`}
      >
        <p className="text-sm font-semibold text-foreground">
          {formatAmount(
            loan.status === 'active' ? loan.outstanding_principal : loan.principal,
            loan.currency,
          )}
        </p>
        <p className="text-xs text-muted-foreground">
          {loan.status === 'active'
            ? `por ${loan.direction === 'borrowed' ? 'pagar' : 'cobrar'}`
            : loanStatusLabel(loan)}
        </p>
      </div>
    </article>
  );
}

function loanStatusLabel(loan: LoanObligation): string {
  if (loan.status === 'paid') return 'Pagada';
  if (loan.status === 'cancelled') return 'Cancelada';
  if (loan.status === 'draft') return 'Borrador';
  return loan.first_due_on === null
    ? 'Sin fecha de pago'
    : `${loan.installment_count} ${loan.installment_count === 1 ? 'cuota' : 'cuotas'}`;
}

function LoanDetail({
  loan,
  installments,
  loading,
  accounts,
  categories,
  disbursementForm,
  paymentForm,
  prepaymentForm,
  prepaymentResult,
  busyKey,
  onClose,
  onOpenDisbursement,
  onDisbursementChange,
  onSubmitDisbursement,
  onCancelDisbursement,
  onOpenPayment,
  onPaymentChange,
  onInstallmentChange,
  onSubmitPayment,
  onCancelPayment,
  onOpenPrepayment,
  onPrepaymentChange,
  onSimulatePrepayment,
  onConfirmPrepayment,
  onCancelPrepayment,
  onEditDraft,
  onCancelLoan,
  onArchive,
}: {
  loan: LoanObligation;
  installments: LoanInstallment[];
  loading: boolean;
  accounts: FinancialAccount[];
  categories: FinancialCategory[];
  disbursementForm: DisbursementFormState;
  paymentForm: PaymentFormState;
  prepaymentForm: PrepaymentFormState;
  prepaymentResult: LoanPrepaymentPreview | null;
  busyKey: string | null;
  onClose: () => void;
  onOpenDisbursement: () => void;
  onDisbursementChange: (patch: Partial<DisbursementFormState>) => void;
  onSubmitDisbursement: (event: React.FormEvent) => void;
  onCancelDisbursement: () => void;
  onOpenPayment: (installment?: LoanInstallment) => void;
  onPaymentChange: (patch: Partial<PaymentFormState>) => void;
  onInstallmentChange: (id: string) => void;
  onSubmitPayment: (event: React.FormEvent) => void;
  onCancelPayment: () => void;
  onOpenPrepayment: () => void;
  onPrepaymentChange: (patch: Partial<PrepaymentFormState>) => void;
  onSimulatePrepayment: (event: React.FormEvent) => void;
  onConfirmPrepayment: () => void;
  onCancelPrepayment: () => void;
  onEditDraft: () => void;
  onCancelLoan: () => void;
  onArchive: () => void;
}) {
  const disbursementOpen = disbursementForm.loanId === loan.id;
  const paymentOpen = paymentForm.loanId === loan.id;
  const prepaymentOpen = prepaymentForm.loanId === loan.id;
  const needsDisbursement = loan.status === 'active' && isZero(loan.outstanding_principal);
  const canPrepay =
    installments.every((item) => isZero(item.paid_amount)) ||
    installments
      .slice(0, -1)
      .some((_, index) =>
        installments
          .slice(0, index + 1)
          .every((item) => ['paid', 'cancelled'].includes(item.status)),
      );
  return (
    <Card className="p-4 lg:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-base font-semibold text-foreground">{loan.name}</h2>
            <StatusPill loan={loan} />
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            {directionLabel(loan.direction)} · {formatAmount(loan.principal, loan.currency)} ·{' '}
            {methodLabel(loan)}
          </p>
        </div>
        <Button onClick={onClose}>Cerrar</Button>
      </div>
      {loan.status === 'active' && !disbursementOpen && !paymentOpen && !prepaymentOpen && (
        <div className="mt-4 flex flex-wrap gap-2 rounded-lg bg-muted/30 p-2">
          {needsDisbursement ? (
            <Button primary onClick={onOpenDisbursement}>
              Registrar entrega del dinero
            </Button>
          ) : (
            <>
              <Button primary onClick={() => onOpenPayment()}>
                Registrar pago
              </Button>
              {canPrepay && <Button onClick={onOpenPrepayment}>Simular prepago</Button>}
            </>
          )}
          <MoreActions
            label="Cancelar deuda"
            description="La obligación y sus cuotas dejarán de estar activas y se anulará el dinero que entregó o recibió: dejará de contar en saldos, resultados y vencimientos. El historial se conservará."
            disabled={busyKey === `cancel-${loan.id}`}
            onAction={onCancelLoan}
          />
        </div>
      )}
      {loan.status === 'draft' && (
        <div className="mt-4 flex flex-wrap gap-2 rounded-lg bg-muted/30 p-2">
          <Button primary onClick={onEditDraft}>
            Editar y activar
          </Button>
          <MoreActions
            label="Cancelar borrador"
            description="El borrador quedará cancelado y ya no podrá activarse. El historial se conservará."
            disabled={busyKey === `cancel-${loan.id}`}
            onAction={onCancelLoan}
          />
        </div>
      )}
      {['paid', 'cancelled'].includes(loan.status) && (
        <div className="mt-4 rounded-lg bg-muted/30 p-2">
          <Button disabled={busyKey === `archive-${loan.id}`} onClick={onArchive}>
            Archivar
          </Button>
        </div>
      )}
      {accounts.length === 0 && loan.status === 'active' && (
        <p className="mt-4 rounded-lg border border-amber-500/20 bg-amber-500/5 px-3 py-2 text-xs text-foreground">
          Necesitas una cuenta activa en {loan.currency} para registrar movimientos.
        </p>
      )}
      {needsDisbursement && !disbursementOpen && (
        <p className="mt-4 rounded-lg border border-amber-500/20 bg-amber-500/5 px-3 py-2 text-xs text-foreground">
          Falta registrar dónde se recibió o desde dónde se entregó el monto inicial. Hazlo antes de
          ingresar pagos.
        </p>
      )}
      {disbursementOpen && (
        <DisbursementForm
          loan={loan}
          form={disbursementForm}
          accounts={accounts}
          categories={categories}
          onChange={onDisbursementChange}
          onSubmit={onSubmitDisbursement}
          onCancel={onCancelDisbursement}
        />
      )}
      {paymentOpen && (
        <PaymentForm
          loan={loan}
          form={paymentForm}
          installments={installments}
          accounts={accounts}
          categories={categories}
          onChange={onPaymentChange}
          onInstallmentChange={onInstallmentChange}
          onSubmit={onSubmitPayment}
          onCancel={onCancelPayment}
        />
      )}
      {prepaymentOpen && (
        <PrepaymentForm
          loan={loan}
          form={prepaymentForm}
          result={prepaymentResult}
          installments={installments}
          accounts={accounts}
          categories={categories}
          onChange={onPrepaymentChange}
          onSimulate={onSimulatePrepayment}
          onConfirm={onConfirmPrepayment}
          onCancel={onCancelPrepayment}
        />
      )}
      {!disbursementOpen && !paymentOpen && !prepaymentOpen && (
        <div className="mt-4">
          <h3 className="text-sm font-semibold text-foreground">Calendario de cuotas</h3>
          <p className="mt-1 text-xs text-muted-foreground">
            Capital, interés y cobros se muestran por separado.
          </p>
          {loading ? (
            <p role="status" className="mt-4 text-sm text-muted-foreground">
              Cargando calendario…
            </p>
          ) : (
            <InstallmentTable
              installments={installments}
              currency={loan.currency}
              onPay={loan.status === 'active' && !needsDisbursement ? onOpenPayment : undefined}
            />
          )}
        </div>
      )}
    </Card>
  );
}

function MoreActions({
  label,
  description,
  disabled,
  onAction,
}: {
  label: string;
  description: string;
  disabled: boolean;
  onAction: () => void;
}) {
  const [confirming, setConfirming] = useState(false);
  const titleId = useId();
  const descriptionId = useId();
  if (confirming) {
    return (
      <div
        role="alertdialog"
        aria-labelledby={titleId}
        aria-describedby={descriptionId}
        onKeyDown={(event) => {
          if (event.key === 'Escape') setConfirming(false);
        }}
        className="w-full rounded-lg border border-destructive/30 bg-background p-3 sm:w-auto sm:max-w-sm"
      >
        <p id={titleId} className="text-sm font-semibold text-foreground">
          ¿Confirmas esta cancelación?
        </p>
        <p id={descriptionId} className="mt-1 text-xs text-muted-foreground">
          {description}
        </p>
        <div className="mt-3 flex gap-2">
          <Button autoFocus onClick={() => setConfirming(false)} disabled={disabled}>
            Volver
          </Button>
          <button
            type="button"
            disabled={disabled}
            onClick={onAction}
            className="inline-flex h-9 items-center justify-center rounded-md bg-destructive px-3 text-sm font-medium text-destructive-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
          >
            {disabled ? 'Cancelando…' : label}
          </button>
        </div>
      </div>
    );
  }
  return (
    <Button disabled={disabled} onClick={() => setConfirming(true)}>
      {label}
    </Button>
  );
}

function DisbursementForm({
  loan,
  form,
  accounts,
  categories,
  onChange,
  onSubmit,
  onCancel,
}: {
  loan: LoanObligation;
  form: DisbursementFormState;
  accounts: FinancialAccount[];
  categories: FinancialCategory[];
  onChange: (patch: Partial<DisbursementFormState>) => void;
  onSubmit: (event: React.FormEvent) => void;
  onCancel: () => void;
}) {
  return (
    <form
      onSubmit={onSubmit}
      className="mt-4 grid gap-3 rounded-lg border bg-muted/20 p-3 md:grid-cols-2"
    >
      <div className="md:col-span-2">
        <h3 className="text-sm font-semibold text-foreground">Registrar entrega del dinero</h3>
        <p className="mt-1 text-xs text-muted-foreground">
          Este paso crea el movimiento inicial y permite registrar las cuotas sin duplicar ingresos
          o gastos.
        </p>
      </div>
      {loan.direction === 'borrowed' && (
        <Field
          label="¿Cómo recibiste esta deuda?"
          help="“Financió una compra” registra un gasto sin mover tus cuentas."
          required
        >
          <select
            value={form.mode}
            onChange={(event) => onChange({ mode: event.target.value as LoanDisbursementMode })}
            className={inputClass}
          >
            <option value="cash">Recibí dinero en una cuenta</option>
            <option value="purchase">Financió una compra o un bien</option>
          </select>
        </Field>
      )}
      {loan.direction === 'borrowed' && form.mode === 'purchase' ? (
        <Field
          label="Categoría del gasto"
          help="El monto inicial se registrará como gasto en esta categoría."
          required
          after={<LoanNewCategory type="expense" onSelect={(id) => onChange({ categoryId: id })} />}
        >
          <select
            value={form.categoryId}
            onChange={(event) => onChange({ categoryId: event.target.value })}
            className={inputClass}
          >
            <option value="">Selecciona una categoría de gasto</option>
            {categories.map((category) => (
              <option key={category.id} value={category.id}>
                {category.name}
              </option>
            ))}
          </select>
        </Field>
      ) : (
        <Field
          label={
            loan.direction === 'borrowed'
              ? 'Cuenta donde recibiste el dinero'
              : 'Cuenta desde donde lo entregaste'
          }
          help={
            loan.direction === 'borrowed'
              ? 'La cuenta aumentará por el monto inicial de la deuda.'
              : 'La cuenta disminuirá por el monto inicial que prestaste.'
          }
          required
        >
          <select
            value={form.accountId}
            onChange={(event) => onChange({ accountId: event.target.value })}
            className={inputClass}
          >
            <option value="">Selecciona una cuenta</option>
            {accounts.map((account) => (
              <option key={account.id} value={account.id}>
                {account.name} · {account.currency}
              </option>
            ))}
          </select>
        </Field>
      )}
      <Field
        label="Fecha de entrega"
        help="Usa la fecha en que realmente recibiste o entregaste el dinero."
        required
      >
        <input
          type="date"
          value={form.occurredOn}
          onChange={(event) => onChange({ occurredOn: event.target.value })}
          className={inputClass}
        />
      </Field>
      {form.error && (
        <p role="alert" className="text-sm font-semibold text-destructive md:col-span-2">
          {form.error}
        </p>
      )}
      <div className="flex gap-2 border-t pt-3 md:col-span-2">
        <Button
          primary
          type="submit"
          disabled={
            form.submitting ||
            (form.mode === 'purchase' ? categories.length === 0 : accounts.length === 0)
          }
        >
          {form.submitting ? 'Registrando…' : 'Registrar entrega'}
        </Button>
        <Button onClick={onCancel} disabled={form.submitting}>
          Cancelar
        </Button>
      </div>
    </form>
  );
}

function PaymentForm({
  loan,
  form,
  installments,
  accounts,
  categories,
  onChange,
  onInstallmentChange,
  onSubmit,
  onCancel,
}: {
  loan: LoanObligation;
  form: PaymentFormState;
  installments: LoanInstallment[];
  accounts: FinancialAccount[];
  categories: FinancialCategory[];
  onChange: (patch: Partial<PaymentFormState>) => void;
  onInstallmentChange: (id: string) => void;
  onSubmit: (event: React.FormEvent) => void;
  onCancel: () => void;
}) {
  const hasCosts = [form.interest, form.insurance, form.fee, form.other].some((value) =>
    isPositive(value, loan.currency),
  );
  return (
    <form
      onSubmit={onSubmit}
      className="mt-4 grid gap-3 rounded-lg border bg-muted/20 p-3 md:grid-cols-2 xl:grid-cols-3"
    >
      <div className="md:col-span-2 xl:col-span-3">
        <h3 className="text-sm font-semibold text-foreground">
          Registrar {loan.direction === 'borrowed' ? 'pago' : 'abono recibido'}
        </h3>
        <p className="mt-1 text-xs text-muted-foreground">
          Puedes corregir el desglose antes de confirmar. Después se conserva como movimiento real.
        </p>
      </div>
      <Field
        label="Cuota que estás pagando"
        help="Selecciona la cuota a la que se aplicará este pago o abono. Si ya tiene pagos parciales, ingresa solo lo que falta."
        required
      >
        <select
          value={form.installmentId}
          onChange={(e) => onInstallmentChange(e.target.value)}
          className={inputClass}
        >
          <option value="">Selecciona una cuota</option>
          {installments
            .filter((item) => item.id && !['paid', 'cancelled'].includes(item.status))
            .map((item) => (
              <option key={item.id ?? `installment-${item.sequence}`} value={item.id ?? ''}>
                Cuota {item.sequence} ·{' '}
                {item.due_on ? `vence ${formatDate(item.due_on)}` : 'sin fecha'} ·{' '}
                {formatAmount(item.total_amount, loan.currency)}
              </option>
            ))}
        </select>
      </Field>
      <Field
        label={loan.direction === 'borrowed' ? 'Cuenta desde donde pagas' : 'Cuenta donde recibes'}
        help={
          loan.direction === 'borrowed'
            ? 'Cuenta bancaria o efectivo desde donde saldrá el pago. Debe usar la misma moneda del crédito.'
            : 'Cuenta bancaria o efectivo donde recibirás el abono. Debe usar la misma moneda del préstamo.'
        }
        required
      >
        <select
          value={form.accountId}
          onChange={(e) => onChange({ accountId: e.target.value })}
          className={inputClass}
        >
          <option value="">Selecciona una cuenta</option>
          {accounts.map((account) => (
            <option key={account.id} value={account.id}>
              {account.name} · {account.currency}
            </option>
          ))}
        </select>
      </Field>
      <MoneyField
        label="Abono al capital"
        help="Parte del pago que reduce directamente el saldo de la deuda. No se considera gasto ni ingreso."
        currency={loan.currency}
        value={form.principal}
        onChange={(value) => onChange({ principal: value })}
        required
      />
      <MoneyField
        label="Interés"
        help="Parte del pago cobrada por el uso del dinero. En una deuda propia se registra como gasto."
        currency={loan.currency}
        value={form.interest}
        onChange={(value) => onChange({ interest: value })}
      />
      <MoneyField
        label="Seguro"
        help="Monto del seguro incluido en este pago, según el contrato o la cartola."
        currency={loan.currency}
        value={form.insurance}
        onChange={(value) => onChange({ insurance: value })}
      />
      <MoneyField
        label="Comisión"
        help="Comisión cobrada específicamente en este pago. Si no corresponde, déjala en cero."
        currency={loan.currency}
        value={form.fee}
        onChange={(value) => onChange({ fee: value })}
      />
      <MoneyField
        label="Otros cobros"
        help="Otros cargos conocidos del pago que no corresponden a capital, interés, seguro o comisión."
        currency={loan.currency}
        value={form.other}
        onChange={(value) => onChange({ other: value })}
      />
      <Field
        label="Fecha del pago"
        help="Día en que el dinero salió de tu cuenta o en que recibiste el abono."
        required
      >
        <input
          type="date"
          value={form.occurredOn}
          onChange={(e) => onChange({ occurredOn: e.target.value })}
          className={inputClass}
        />
      </Field>
      {hasCosts && (
        <Field
          label="Categoría del gasto o ingreso"
          help="Clasifica solo los intereses y cobros. El abono al capital no se contabiliza nuevamente como gasto o ingreso."
          required
          after={
            <LoanNewCategory
              type={loan.direction === 'borrowed' ? 'expense' : 'income'}
              onSelect={(id) => onChange({ categoryId: id })}
            />
          }
        >
          <select
            value={form.categoryId}
            onChange={(e) => onChange({ categoryId: e.target.value })}
            className={inputClass}
          >
            <option value="">Selecciona una categoría</option>
            {categories.map((category) => (
              <option key={category.id} value={category.id}>
                {category.name}
              </option>
            ))}
          </select>
        </Field>
      )}
      <div className="md:col-span-2 xl:col-span-3">
        <Field
          label="Detalle del movimiento"
          help="Texto que aparecerá en Movimientos para ayudarte a reconocer este pago o abono."
        >
          <input
            value={form.description}
            onChange={(e) => onChange({ description: e.target.value })}
            className={inputClass}
          />
        </Field>
      </div>
      {form.error && (
        <p
          role="alert"
          className="text-sm font-semibold text-destructive md:col-span-2 xl:col-span-3"
        >
          {form.error}
        </p>
      )}
      <div className="flex gap-2 border-t pt-3 md:col-span-2 xl:col-span-3">
        <Button primary type="submit" disabled={form.submitting || accounts.length === 0}>
          {form.submitting ? 'Confirmando…' : 'Confirmar pago'}
        </Button>
        <Button onClick={onCancel} disabled={form.submitting}>
          Cancelar
        </Button>
      </div>
    </form>
  );
}

function PrepaymentForm({
  loan,
  form,
  result,
  installments,
  accounts,
  categories,
  onChange,
  onSimulate,
  onConfirm,
  onCancel,
}: {
  loan: LoanObligation;
  form: PrepaymentFormState;
  result: LoanPrepaymentPreview | null;
  installments: LoanInstallment[];
  accounts: FinancialAccount[];
  categories: FinancialCategory[];
  onChange: (patch: Partial<PrepaymentFormState>) => void;
  onSimulate: (event: React.FormEvent) => void;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const hasCosts =
    isPositive(form.accruedInterest, loan.currency) || isPositive(form.fee, loan.currency);
  const allowedBoundaries = installments
    .slice(0, -1)
    .filter((_, index) =>
      installments.slice(0, index + 1).every((item) => ['paid', 'cancelled'].includes(item.status)),
    );
  const canPrepayBeforeFirst = installments.every((item) => isZero(item.paid_amount));
  return (
    <form
      onSubmit={onSimulate}
      className="mt-4 grid gap-3 rounded-lg border bg-muted/20 p-3 md:grid-cols-2 xl:grid-cols-3"
    >
      <div className="md:col-span-2 xl:col-span-3">
        <h3 className="text-sm font-semibold text-foreground">Simular prepago</h3>
        <p className="mt-1 text-xs text-muted-foreground">
          La simulación no modifica la obligación hasta que confirmes.
        </p>
      </div>
      <Field
        label="Prepagar después de"
        help="Indica desde qué punto se recalculará el calendario. Las cuotas anteriores no se modifican."
      >
        <select
          value={form.afterSequence}
          onChange={(e) => onChange({ afterSequence: e.target.value })}
          className={inputClass}
        >
          {canPrepayBeforeFirst && <option value="0">Antes de la primera cuota</option>}
          {allowedBoundaries.map((item) => (
            <option key={item.sequence} value={item.sequence}>
              Después de cuota {item.sequence}
            </option>
          ))}
        </select>
      </Field>
      <Field
        label="Qué quieres reducir"
        help="Reducir plazo mantiene una cuota parecida y termina antes. Reducir valor de cuota mantiene el plazo y baja las cuotas futuras."
        required
      >
        <select
          value={form.strategy}
          onChange={(e) => onChange({ strategy: e.target.value as LoanPrepaymentStrategy })}
          className={inputClass}
        >
          <option value="reduce_term">Reducir plazo</option>
          <option value="reduce_payment">Reducir valor de cuota</option>
        </select>
      </Field>
      <MoneyField
        label="Monto que quieres prepagar"
        help="Monto extraordinario que se abonará directamente al capital pendiente."
        currency={loan.currency}
        value={form.amount}
        onChange={(value) => onChange({ amount: value })}
        required
      />
      <MoneyField
        label="Comisión por prepago"
        help="Comisión informada por el banco para realizar el prepago. Si aún no la conoces, déjala en cero."
        currency={loan.currency}
        value={form.fee}
        onChange={(value) => onChange({ fee: value })}
      />
      <Field
        label="Fecha del prepago"
        help="Día en que se realizará el prepago y desde el cual se recalculará el saldo."
        required
      >
        <input
          type="date"
          value={form.effectiveOn}
          onChange={(e) => onChange({ effectiveOn: e.target.value })}
          className={inputClass}
        />
      </Field>
      <Field
        label={loan.direction === 'borrowed' ? 'Cuenta desde donde pagas' : 'Cuenta donde recibes'}
        help={
          loan.direction === 'borrowed'
            ? 'Cuenta desde donde saldrá el monto total del prepago.'
            : 'Cuenta donde recibirás el prepago del dinero que prestaste.'
        }
        required
      >
        <select
          value={form.accountId}
          onChange={(e) => onChange({ accountId: e.target.value })}
          className={inputClass}
        >
          <option value="">Selecciona una cuenta</option>
          {accounts.map((account) => (
            <option key={account.id} value={account.id}>
              {account.name} · {account.currency}
            </option>
          ))}
        </select>
      </Field>
      {result && (
        <>
          <MoneyField
            label="Interés acumulado"
            help="Interés generado hasta la fecha del prepago. Confirma este monto con la liquidación entregada por el banco."
            currency={loan.currency}
            value={form.accruedInterest}
            onChange={(value) => onChange({ accruedInterest: value })}
          />
          {hasCosts && (
            <Field
              label="Categoría de los cobros"
              help="Categoría usada para registrar el interés y la comisión del prepago en Movimientos."
              required
              after={
                <LoanNewCategory
                  type={loan.direction === 'borrowed' ? 'expense' : 'income'}
                  onSelect={(id) => onChange({ categoryId: id })}
                />
              }
            >
              <select
                value={form.categoryId}
                onChange={(e) => onChange({ categoryId: e.target.value })}
                className={inputClass}
              >
                <option value="">Selecciona una categoría</option>
                {categories.map((category) => (
                  <option key={category.id} value={category.id}>
                    {category.name}
                  </option>
                ))}
              </select>
            </Field>
          )}
        </>
      )}
      {form.error && (
        <p
          role="alert"
          className="text-sm font-semibold text-destructive md:col-span-2 xl:col-span-3"
        >
          {form.error}
        </p>
      )}
      <div className="flex flex-wrap gap-2 border-t pt-3 md:col-span-2 xl:col-span-3">
        <Button primary type="submit" disabled={form.submitting}>
          {form.submitting ? 'Calculando…' : result ? 'Recalcular' : 'Ver nuevo calendario'}
        </Button>
        <Button onClick={onCancel} disabled={form.submitting}>
          Cancelar
        </Button>
      </div>
      {result && (
        <div className="rounded-lg border border-border/70 bg-muted/30 p-3 text-foreground md:col-span-2 xl:col-span-3">
          <p className="text-sm font-semibold">
            Efectivo estimado: {formatAmount(result.estimated_cash_required, result.currency)}
          </p>
          <p className="mt-1 text-xs">
            Capital restante: {formatAmount(result.remaining_principal_after, result.currency)} ·{' '}
            {result.installments.length} cuotas futuras
          </p>
          <p className="mt-2 text-xs leading-relaxed">{result.disclaimer}</p>
          <div className="mt-3">
            <p className="text-xs font-semibold text-foreground">Nuevo calendario completo</p>
            <InstallmentTable installments={result.installments} currency={result.currency} />
          </div>
          <Button
            primary
            className="mt-3"
            type="button"
            onClick={onConfirm}
            disabled={form.submitting || !form.accountId}
          >
            {form.submitting ? 'Confirmando…' : 'Confirmar prepago'}
          </Button>
        </div>
      )}
    </form>
  );
}

function InstallmentTable({
  installments,
  currency,
  onPay,
}: {
  installments: LoanInstallment[];
  currency: CurrencyCode;
  onPay?: (installment: LoanInstallment) => void;
}) {
  if (installments.length === 0)
    return <p className="mt-4 text-sm text-muted-foreground">No hay cuotas disponibles.</p>;
  return (
    <div className="mt-3 max-h-[22rem] overflow-auto rounded-lg border">
      <table className="w-full min-w-[760px] text-sm">
        <thead className="sticky top-0 z-10 bg-muted text-left text-xs text-muted-foreground">
          <tr>
            <th className="px-3 py-2">Cuota</th>
            <th className="px-3 py-2">Vence</th>
            <th className="px-3 py-2 text-right">Capital</th>
            <th className="px-3 py-2 text-right">Interés</th>
            <th className="px-3 py-2 text-right">Costos</th>
            <th className="px-3 py-2 text-right">Total</th>
            <th className="px-3 py-2">Estado</th>
            {onPay && <th className="px-3 py-2" />}
          </tr>
        </thead>
        <tbody className="divide-y">
          {installments.map((item) => (
            <tr key={`${item.id ?? 'preview'}-${item.sequence}`}>
              <td className="px-3 py-2 font-semibold text-foreground">{item.sequence}</td>
              <td className="px-3 py-2 text-foreground">{formatDate(item.due_on)}</td>
              <td className="px-3 py-2 text-right">
                {formatAmount(item.principal_amount, currency)}
              </td>
              <td className="px-3 py-2 text-right">
                {formatAmount(item.interest_amount, currency)}
              </td>
              <td className="px-3 py-2 text-right">
                {formatAmount(item.insurance_amount, currency)} +{' '}
                {formatAmount(item.fee_amount, currency)} +{' '}
                {formatAmount(item.other_cost_amount, currency)}
              </td>
              <td className="px-3 py-2 text-right font-semibold">
                {formatAmount(item.total_amount, currency)}
              </td>
              <td className="px-3 py-2">
                <InstallmentStatus status={item.status} />
              </td>
              {onPay && (
                <td className="px-3 py-2 text-right">
                  {!['paid', 'cancelled'].includes(item.status) && (
                    <Button onClick={() => onPay(item)}>Pagar</Button>
                  )}
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function TabList({ active, onChange }: { active: TabId; onChange: (tab: TabId) => void }) {
  const tabs: Array<{ id: TabId; label: string }> = [
    { id: 'overview', label: 'Resumen' },
    { id: 'borrowed', label: 'Yo debo' },
    { id: 'lent', label: 'Me deben' },
  ];
  return (
    <div
      role="tablist"
      aria-label="Deudas y préstamos"
      className="flex w-fit max-w-full gap-0.5 overflow-x-auto rounded-xl bg-muted p-1"
    >
      {tabs.map((tab) => (
        <button
          key={tab.id}
          type="button"
          role="tab"
          aria-selected={active === tab.id}
          onClick={() => onChange(tab.id)}
          className={`h-9 shrink-0 rounded-[9px] px-4 text-sm font-semibold transition-colors ${active === tab.id ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground'}`}
        >
          {tab.label}
        </button>
      ))}
    </div>
  );
}

function Field({
  label,
  help,
  required = false,
  invalid = false,
  errorId,
  after,
  children,
}: {
  label: string;
  help: string;
  required?: boolean;
  invalid?: boolean;
  errorId?: string;
  /** Rendered under the control, e.g. "+ Nueva categoría". */
  after?: React.ReactNode;
  children: React.ReactElement<{
    id?: string;
    required?: boolean;
    'aria-required'?: boolean;
    'aria-invalid'?: boolean;
    'aria-describedby'?: string;
  }>;
}) {
  const generatedId = useId();
  const controlId = `loan-field-${generatedId.replace(/:/g, '')}`;
  const helpId = `${controlId}-help`;
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center justify-between gap-2">
        <label htmlFor={controlId} className="text-xs font-medium text-foreground">
          {label}
          {required && <span aria-hidden="true"> *</span>}
        </label>
        <Help id={helpId} label={`Ayuda sobre ${label}`} text={help} />
      </div>
      {cloneElement(children, {
        id: controlId,
        required,
        'aria-required': required,
        'aria-invalid': invalid,
        'aria-describedby': errorId ? `${helpId} ${errorId}` : helpId,
      })}
      {after}
    </div>
  );
}

function MoneyField({
  label,
  help,
  currency,
  value,
  onChange,
  required = false,
  invalid = false,
  errorId,
}: {
  label: string;
  help: string;
  currency: CurrencyCode;
  value: string;
  onChange: (value: string) => void;
  required?: boolean;
  invalid?: boolean;
  errorId?: string;
}) {
  return (
    <Field label={label} help={help} required={required} invalid={invalid} errorId={errorId}>
      <input
        value={value}
        onChange={(e) => onChange(formatMoneyInput(e.target.value, currency))}
        onBlur={() => onChange(normalizeMoneyInput(value, currency, true))}
        inputMode="decimal"
        className={inputClass}
        placeholder={currency === 'CLP' ? '0' : '0,00'}
      />
    </Field>
  );
}

function Help({ id, label, text }: { id: string; label: string; text: string }) {
  const [open, setOpen] = useState(false);
  return (
    <span
      className="relative inline-flex shrink-0"
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
    >
      <button
        type="button"
        aria-label={label}
        aria-controls={id}
        aria-expanded={open}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onClick={() => setOpen((current) => !current)}
        onKeyDown={(event) => {
          if (event.key === 'Escape') setOpen(false);
        }}
        className="inline-flex h-4 w-4 items-center justify-center rounded-full border border-muted-foreground/35 text-[10px] font-semibold text-muted-foreground hover:border-primary hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        ?
      </button>
      <span
        id={id}
        role="tooltip"
        className={`pointer-events-none absolute bottom-full right-0 z-50 mb-2 w-64 rounded-lg border border-border bg-popover px-3 py-2 text-left text-xs font-normal leading-relaxed text-popover-foreground shadow-lg transition-opacity ${open ? 'visible opacity-100' : 'invisible opacity-0'}`}
      >
        {text}
      </span>
    </span>
  );
}

const inputClass =
  'h-10 w-full rounded-[10px] border border-border/80 bg-background px-3 text-sm font-normal text-foreground focus:outline-none focus:ring-2 focus:ring-ring disabled:opacity-50';

function Button({
  primary = false,
  className = '',
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { primary?: boolean }) {
  return (
    <button
      type="button"
      className={`inline-flex h-10 items-center justify-center rounded-[10px] px-4 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50 ${primary ? 'bg-primary text-primary-foreground hover:bg-primary/90' : 'border border-border/80 bg-background text-foreground hover:bg-muted/60'} ${className}`}
      {...props}
    />
  );
}

function directionLabel(direction: LoanDirection): string {
  return direction === 'borrowed' ? 'Yo debo' : 'Me deben';
}

function methodLabel(loan: LoanObligation): string {
  return loan.amortization_method === 'none'
    ? 'Sin interés'
    : `Cuota fija · ${loan.rate}% ${loan.rate_period === 'monthly' ? 'mensual' : 'anual efectiva'}`;
}

function StatusPill({ loan }: { loan: LoanObligation }) {
  const label = loan.is_overdue
    ? 'Atrasada'
    : loan.status === 'draft'
      ? 'Borrador'
      : loan.status === 'active'
        ? 'Activo'
        : loan.status === 'paid'
          ? 'Pagado'
          : 'Cancelado';
  const classes = loan.is_overdue
    ? 'bg-rose-500/10 text-rose-700 dark:text-rose-300'
    : loan.status === 'active'
      ? 'bg-amber-500/10 text-amber-700 dark:text-amber-300'
      : loan.status === 'paid'
        ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
        : 'bg-muted text-muted-foreground';
  return (
    <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium ${classes}`}>
      {label}
    </span>
  );
}

function InstallmentStatus({ status }: { status: LoanInstallment['status'] }) {
  const labels: Record<LoanInstallment['status'], string> = {
    scheduled: 'Pendiente',
    partially_paid: 'Pago parcial',
    paid: 'Pagada',
    overdue: 'Vencida',
    cancelled: 'Cancelada',
  };
  const classes =
    status === 'paid'
      ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
      : status === 'overdue'
        ? 'bg-rose-500/10 text-rose-700 dark:text-rose-300'
        : ['scheduled', 'partially_paid'].includes(status)
          ? 'bg-amber-500/10 text-amber-700 dark:text-amber-300'
          : 'bg-muted text-muted-foreground';
  return (
    <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${classes}`}>
      {labels[status]}
    </span>
  );
}
