// ── Financial categories ──────────────────────────────────────────────────────

export type FinancialCategoryType = 'income' | 'expense';

export type FinancialCategoryColorToken =
  | 'slate'
  | 'sky'
  | 'teal'
  | 'violet'
  | 'fuchsia'
  | 'cyan'
  | 'orange'
  | 'pink'
  | 'emerald'
  | 'amber'
  | 'indigo'
  | 'rose';

export type FinancialCategory = {
  id: number;
  name: string;
  type: FinancialCategoryType;
  color_token: FinancialCategoryColorToken;
  is_protected: boolean;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
};

export type FinancialCategoryCreateRequest = {
  name: string;
  type: FinancialCategoryType;
  color_token: FinancialCategoryColorToken;
};

export type FinancialCategoryUpdateRequest = {
  name?: string;
  color_token?: FinancialCategoryColorToken;
};

export type FinancialCategoryListResponse = {
  items: FinancialCategory[];
  next_cursor: string | null;
  has_more: boolean;
};

export type DomainErrorDetail = {
  code: string;
  message: string;
  field: string | null;
};

// ── Money ────────────────────────────────────────────────────────────────────

export type CurrencyCode = 'CLP' | 'USD' | 'EUR';

export type Money = {
  amount: string;
  currency: CurrencyCode;
};

export type FinancialPreferences = {
  id: number;
  default_currency: CurrencyCode;
  timezone: string;
  locale: string;
  created_at: string;
  updated_at: string;
};

export type FinancialPreferencesUpdate = Partial<
  Pick<FinancialPreferences, 'default_currency' | 'timezone' | 'locale'>
>;

// ── Financial institutions and accounts ──────────────────────────────────────

export type FinancialInstitution = {
  id: number;
  name: string;
  alias: string | null;
  created_at: string;
  updated_at: string;
  archived_at: string | null;
};

export type FinancialInstitutionCreateRequest = {
  name: string;
  alias?: string | null;
};

export type FinancialInstitutionUpdateRequest = {
  name?: string;
  alias?: string | null;
};

export type FinancialInstitutionListResponse = {
  items: FinancialInstitution[];
  next_cursor: string | null;
  has_more: boolean;
};

export type FinancialAccountKind = 'cash' | 'checking' | 'savings' | 'digital_wallet';

export type FinancialAccount = {
  id: number;
  institution_id: number | null;
  name: string;
  kind: FinancialAccountKind;
  currency: CurrencyCode;
  opening_amount: string;
  opening_on: string;
  /** Bank line of credit: how far below zero the account may go. */
  overdraft_limit: string;
  created_at: string;
  updated_at: string;
  archived_at: string | null;
};

export type FinancialAccountCreateRequest = {
  institution_id?: number | null;
  name: string;
  kind: FinancialAccountKind;
  currency: CurrencyCode;
  opening_amount: string;
  opening_on: string;
  overdraft_limit?: string;
};

export type FinancialAccountUpdateRequest = Partial<FinancialAccountCreateRequest>;

export type FinancialAccountListResponse = {
  items: FinancialAccount[];
  next_cursor: string | null;
  has_more: boolean;
};

// ── Cards and billing cycles ──────────────────────────────────────────────────

export type FinancialCardType = 'debit' | 'credit' | 'prepaid';

export type FinancialCard = {
  id: number;
  institution_id: number;
  linked_account_id: number | null;
  alias: string;
  type: FinancialCardType;
  network: string | null;
  last_four: string | null;
  expiration_month: number | null;
  expiration_year: number | null;
  created_at: string;
  updated_at: string;
  archived_at: string | null;
};

export type FinancialCardCreateRequest = {
  institution_id: number;
  linked_account_id?: number | null;
  alias: string;
  type: FinancialCardType;
  network?: string | null;
  last_four?: string | null;
  expiration_month?: number | null;
  expiration_year?: number | null;
};

export type FinancialCardUpdateRequest = Partial<FinancialCardCreateRequest>;

export type FinancialCardListResponse = {
  items: FinancialCard[];
  next_cursor: string | null;
  has_more: boolean;
};

export type CardBookType = 'credit' | 'prepaid';

export type CardCurrencyBook = {
  id: number;
  card_id: number;
  currency: CurrencyCode;
  book_type: CardBookType;
  credit_limit: string | null;
  closing_day: number | null;
  due_day: number | null;
  created_at: string;
  updated_at: string;
  archived_at: string | null;
};

export type CardCurrencyBookCreateRequest = {
  currency: CurrencyCode;
  credit_limit?: string | null;
  closing_day?: number | null;
  due_day?: number | null;
};

export type CardCurrencyBookUpdateRequest = {
  credit_limit?: string | null;
  closing_day?: number | null;
  due_day?: number | null;
};

export type CardCurrencyBookListResponse = {
  items: CardCurrencyBook[];
};

export type BillingCycleStatus = 'open' | 'closed' | 'paid';

export type CardBillingCycle = {
  id: number;
  card_currency_book_id: number;
  period_start: string;
  period_end: string;
  closing_on: string;
  due_on: string;
  status: BillingCycleStatus;
  closed_at: string | null;
  paid_at: string | null;
  created_at: string;
  updated_at: string;
};

export type CardBillingCycleUpdateRequest = {
  period_start?: string;
  closing_on?: string;
  due_on?: string;
};

export type CardBillingCycleListResponse = {
  items: CardBillingCycle[];
  next_cursor: string | null;
  has_more: boolean;
};

// Loans and obligations

export type LoanDirection = 'borrowed' | 'lent';
export type LoanAmortizationMethod = 'none' | 'fixed_payment';
export type LoanRatePeriod = 'monthly' | 'annual_effective';
export type LoanStatus = 'draft' | 'active' | 'paid' | 'cancelled';
export type LoanInstallmentStatus =
  | 'scheduled'
  | 'partially_paid'
  | 'paid'
  | 'overdue'
  | 'cancelled';
export type LoanPrepaymentStrategy = 'reduce_term' | 'reduce_payment';

export type FinancialCounterparty = {
  id: number;
  alias: string;
  created_at: string;
  updated_at: string;
  archived_at: string | null;
};

export type FinancialCounterpartyListResponse = {
  items: FinancialCounterparty[];
  next_cursor: string | null;
  has_more: boolean;
};

export type LoanObligation = {
  id: number;
  direction: LoanDirection;
  counterparty_id: number | null;
  institution_id: number | null;
  name: string;
  currency: CurrencyCode;
  principal: string;
  amortization_method: LoanAmortizationMethod;
  rate: string;
  rate_period: LoanRatePeriod | null;
  cae: string | null;
  installment_count: number;
  started_on: string;
  first_due_on: string | null;
  insurance_amount: string;
  fee_amount: string;
  other_cost_amount: string;
  day_count_convention: string;
  status: LoanStatus;
  outstanding_principal: string;
  is_overdue: boolean;
  /** Unpaid installments due by the end of this month, overdue ones included. */
  due_this_month: string;
  overdue_amount: string;
  paid_installment_count: number;
  next_installment: {
    id: number;
    sequence: number;
    due_on: string | null;
    remaining_amount: string;
    status: Extract<LoanInstallmentStatus, 'scheduled' | 'partially_paid' | 'overdue'>;
  } | null;
  created_at: string;
  updated_at: string;
  archived_at: string | null;
};

export type LoanCreateRequest = {
  direction: LoanDirection;
  counterparty_id: number | null;
  institution_id: number | null;
  name: string;
  currency: CurrencyCode;
  principal: string;
  amortization_method: LoanAmortizationMethod;
  rate: string;
  rate_period: LoanRatePeriod | null;
  cae: string | null;
  installment_count: number;
  started_on: string;
  first_due_on: string | null;
  insurance_amount: string;
  fee_amount: string;
  other_cost_amount: string;
};

export type LoanListResponse = {
  items: LoanObligation[];
  next_cursor: string | null;
  has_more: boolean;
};

export type LoanInstallment = {
  id: number | null;
  sequence: number;
  due_on: string | null;
  principal_amount: string;
  interest_amount: string;
  insurance_amount: string;
  fee_amount: string;
  other_cost_amount: string;
  total_amount: string;
  status: LoanInstallmentStatus;
  paid_amount: string;
  created_at: string | null;
  updated_at: string | null;
};

export type LoanSchedule = {
  loan_id: number;
  currency: CurrencyCode;
  installments: LoanInstallment[];
  principal_total: string;
  interest_total: string;
  insurance_total: string;
  fee_total: string;
  other_cost_total: string;
  total: string;
};

export type LoanInstallmentListResponse = {
  items: LoanInstallment[];
  next_cursor: string | null;
  has_more: boolean;
};

export type LoanPrepaymentPreviewRequest = {
  after_installment_sequence: number;
  effective_on: string;
  prepayment_amount: string;
  prepayment_fee_amount: string;
  strategy: LoanPrepaymentStrategy;
};

export type LoanPrepaymentPreview = {
  loan_id: number;
  currency: CurrencyCode;
  strategy: LoanPrepaymentStrategy;
  remaining_principal_before: string;
  prepayment_amount: string;
  accrued_interest_estimate: string;
  prepayment_fee_amount: string;
  estimated_cash_required: string;
  remaining_principal_after: string;
  installments: LoanInstallment[];
  assumption: string;
  disclaimer: string;
};

export type LoanPaymentRequest = {
  account_id: number;
  installment_id: number | null;
  principal_amount: string;
  interest_amount?: string;
  insurance_amount?: string;
  fee_amount?: string;
  other_cost_amount?: string;
  /** What moved in the account, in its own currency; only when it differs from the loan's. */
  account_amount?: string;
  result_category_id: number | null;
  occurred_on: string;
  description: string;
  idempotency_key: string;
};

export type LoanDisbursementMode = 'cash' | 'purchase' | 'opening';

export type LoanDisbursementRequest = {
  mode?: LoanDisbursementMode;
  account_id: number | null;
  category_id?: number | null;
  /** Only with mode `opening`: installments paid before the debt was recorded here. */
  paid_installments?: number;
  next_due_on?: string | null;
  occurred_on: string;
  description: string;
  idempotency_key: string;
};

export type LoanPrepaymentRequest = {
  account_id: number;
  after_installment_sequence: number;
  effective_on: string;
  prepayment_amount: string;
  accrued_interest_amount?: string;
  prepayment_fee_amount?: string;
  strategy: LoanPrepaymentStrategy;
  result_category_id: number | null;
  description: string;
  idempotency_key: string;
};

// Financial events and ledger

export type FinancialEventKind =
  | 'manual_income'
  | 'manual_expense'
  | 'account_transfer'
  | 'card_purchase'
  | 'card_cash_advance'
  | 'card_payment'
  | 'loan_disbursement'
  | 'loan_payment'
  | 'opening_debt'
  | 'refund'
  | 'reversal'
  | 'adjustment';

export type ReconciliationStatus = 'unreconciled' | 'reconciled';

export type AccountPosting = {
  id: number;
  account_id: number;
  direction: 'inflow' | 'outflow';
  amount: string;
  currency: CurrencyCode;
};

export type ResultPosting = {
  id: number;
  category_id: number;
  type: FinancialCategoryType;
  direction: 'increase' | 'decrease';
  component: string;
  amount: string;
  currency: CurrencyCode;
};

export type CardPosting = {
  id: number;
  card_currency_book_id: number;
  billing_cycle_id: number | null;
  direction: 'increase' | 'decrease';
  amount: string;
  currency: CurrencyCode;
};

export type LoanPosting = {
  id: number;
  loan_id: number;
  installment_id: number | null;
  direction: 'increase' | 'decrease';
  principal_amount: string;
  currency: CurrencyCode;
};

/** How an expense was paid when its card is not recorded here; it only labels the expense. */
export type PaymentMethod = 'debit' | 'credit';

export type FinancialEvent = {
  id: number;
  kind: FinancialEventKind;
  occurred_on: string;
  occurred_at: string | null;
  posted_on: string | null;
  description: string;
  note: string | null;
  payment_method: PaymentMethod | null;
  original_event_id: number | null;
  reconciliation_status: ReconciliationStatus;
  reconciled_at: string | null;
  reconciliation_reference: string | null;
  original_amount: string | null;
  original_currency: CurrencyCode | null;
  exchange_rate: string | null;
  rate_source: string | null;
  rate_observed_at: string | null;
  converted_at: string | null;
  duplicate_warning: boolean;
  account_postings: AccountPosting[];
  result_postings: ResultPosting[];
  card_postings: CardPosting[];
  loan_postings: LoanPosting[];
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
};

export type FinancialEventListResponse = {
  items: FinancialEvent[];
  next_cursor: string | null;
  has_more: boolean;
};

export type FinancialSummaryGroup = {
  currency: CurrencyCode;
  income: string;
  expense: string;
  cash_inflow: string;
  cash_outflow: string;
  result_net: string;
  cash_variation: string;
  opening_position: string;
  current_position: string;
  event_count: number;
};

export type FinancialMonthlySummary = {
  month: string;
  currency: CurrencyCode;
  income: string;
  expense: string;
  cash_inflow: string;
  cash_outflow: string;
};

export type FinancialCategorySummary = {
  category_id: number;
  currency: CurrencyCode;
  amount: string;
};

export type FinancialTransactionSummary = {
  groups: FinancialSummaryGroup[];
  monthly: FinancialMonthlySummary[];
  expenses_by_category: FinancialCategorySummary[];
};

export type AccountPosition = {
  account_id: number;
  currency: CurrencyCode;
  cutoff_on: string;
  opening_position: string;
  inflow: string;
  outflow: string;
  variation: string;
  position: string;
  source: string;
};

/** The part of an expense that someone else will pay back. */
export type SharedPart = { person: string; amount: string };

/** `paid_installments`: how many that person already paid back before recording the purchase. */
export type CardSharedPart = SharedPart & { paid_installments?: number };

export type CardOpeningDebtRequest = {
  card_currency_book_id: number;
  /** The statement that bills it; without one, the current period. */
  billing_cycle_id?: number;
  amount: string;
  description?: string;
  idempotency_key: string;
};

export type CardPurchaseRequest = {
  card_currency_book_id: number;
  billing_cycle_id: number;
  category_id: number;
  financial_cost_category_id?: number | null;
  billed_amount: string;
  interest_amount?: string | null;
  fee_amount?: string | null;
  installments: number;
  paid_installments?: number;
  occurred_on: string;
  description: string;
  idempotency_key: string;
  original_amount?: string | null;
  original_currency?: CurrencyCode | null;
  exchange_rate?: string | null;
  rate_source?: string | null;
  rate_observed_at?: string | null;
  converted_at?: string | null;
  shared?: CardSharedPart;
};

export type CardCashAdvanceRequest = {
  card_currency_book_id: number;
  billing_cycle_id: number;
  account_id: number;
  amount: string;
  interest_amount?: string | null;
  fee_amount?: string | null;
  financial_cost_category_id?: number | null;
  installments: number;
  occurred_on: string;
  description: string;
  idempotency_key: string;
};

export type CardPaymentRequest = {
  account_id: number;
  amount: string;
  /** What left the account, in its own currency; only when it differs from the card's. */
  account_amount?: string;
  occurred_on: string;
  description: string;
  idempotency_key: string;
};

export type CardObligation = {
  card_id: number;
  book_id: number;
  cycle_id: number | null;
  currency: CurrencyCode;
  cutoff_on: string;
  increases: string;
  decreases: string;
  obligation: string;
  source: string;
};

export type DashboardNextInstallment = {
  loan_id: number;
  loan_name: string;
  installment_id: number;
  due_on: string;
  remaining_amount: string;
  overdue: boolean;
};

export type FinancialDashboard = {
  generated_at: string;
  cutoff_on: string;
  from_date: string;
  to_date: string;
  timezone: string;
  locale: string;
  default_currency: CurrencyCode;
  accounts: { currency: CurrencyCode; position: string; account_count: number }[] | null;
  cards:
    | {
        currency: CurrencyCode;
        obligation: string;
        credit_balance: string;
        book_count: number;
        next_due_on: string | null;
        next_due_obligation: string | null;
      }[]
    | null;
  loans:
    | {
        currency: CurrencyCode;
        payable_principal: string;
        receivable_principal: string;
        loan_count: number;
        next_payable: DashboardNextInstallment | null;
        next_receivable: DashboardNextInstallment | null;
      }[]
    | null;
  /** Pending parts of shared subscriptions. Optional: the web can be deployed before the API. */
  shared?: { currency: CurrencyCode; amount: string }[] | null;
  activity: FinancialTransactionSummary | null;
  errors: Partial<Record<'accounts' | 'cards' | 'loans' | 'shared' | 'activity', string>>;
  schedule_basis: string;
};

export type ManualFinancialEventCreateRequest = {
  kind: 'manual_income' | 'manual_expense';
  account_id: number;
  category_id: number;
  amount: string;
  currency: CurrencyCode;
  occurred_on: string;
  description: string;
  note?: string | null;
  payment_method?: PaymentMethod | null;
  shared?: SharedPart;
};

export type AccountTransferCreateRequest = {
  kind: 'account_transfer';
  source_account_id: number;
  target_account_id: number;
  amount: string;
  currency: CurrencyCode;
  occurred_on: string;
  description: string;
  note?: string | null;
};

export type CreateFinancialEventRequest =
  | ManualFinancialEventCreateRequest
  | AccountTransferCreateRequest;

export type ManualFinancialEventUpdateRequest = Partial<
  Omit<ManualFinancialEventCreateRequest, 'kind'> &
    Pick<AccountTransferCreateRequest, 'source_account_id' | 'target_account_id'>
>;

export type FinancialEventCorrectionRequest = {
  occurred_on: string;
  description: string;
  idempotency_key: string;
};

export type AuthUser = {
  id: number;
  email: string;
  full_name: string | null;
  is_active: boolean;
  email_verified: boolean;
  /** Relative to the API root ("/auth/avatars/<key>"); null without a picture. */
  avatar_url?: string | null;
  /** False until the user finishes or skips the first-login guide. */
  onboarding_completed?: boolean;
};

export type ProfileUpdateRequest = {
  full_name: string | null;
};

export type PersonalDataExportRequest = {
  confirmation: string;
};

export type AccountDeletionRequest = {
  current_password: string;
  confirmation: string;
  /** Suspends for this many days before the deletion, instead of the standard grace period. */
  suspend_days?: number;
};

export type AccountDeletionPolicy = {
  enabled: boolean;
  grace_period_days: number;
  suspension_days: number[];
};

export type AccountDeletionResponse = {
  message: string;
  deletion_requested_at: string;
  deletion_scheduled_for: string;
  grace_period_days: number;
  revoked_sessions: number;
};

export type AuthResponse = {
  access_token: string;
  token_type: 'bearer';
  expires_at: string;
  session_expires_at: string;
  absolute_expires_at: string;
  user: AuthUser;
};

export type LoginRequest = {
  email: string;
  password: string;
  reactivate_account?: boolean;
  remember_me?: boolean;
};

export type RegisterRequest = {
  email: string;
  password: string;
  password_confirmation: string;
  full_name?: string;
};

export type PasswordRecoveryRequest = {
  email: string;
};

export type PasswordRecoveryResponse = {
  message: string;
  recovery_code?: string;
  email_sent: boolean;
};

export type PasswordResetConfirmRequest = {
  email: string;
  code: string;
  new_password: string;
  new_password_confirmation: string;
};

export type PasswordResetConfirmResponse = {
  message: string;
};

export type PasswordChangeRequest = {
  current_password: string;
  new_password: string;
  new_password_confirmation: string;
};

export type PasswordChangeResponse = {
  message: string;
  revoked_sessions: number;
};

export type RevokeOtherSessionsResponse = {
  message: string;
  revoked_sessions: number;
};

export type RegisterResponse = {
  access_token: string;
  token_type: 'bearer';
  expires_at: string;
  session_expires_at: string;
  absolute_expires_at: string;
  user: AuthUser;
  verification_code?: string;
  email_sent: boolean;
};

export type EmailVerificationConfirmRequest = {
  email: string;
  code: string;
};

export type EmailVerificationResendRequest = {
  email: string;
};

export type EmailVerificationResendResponse = {
  message: string;
  verification_code?: string;
  email_sent: boolean;
};

export type GoalStatus = 'active' | 'achieved' | 'archived';
export type GoalPace = 'on_track' | 'behind' | 'overdue';
export type GoalContributionKind = 'deposit' | 'withdrawal';

export type Goal = {
  id: number;
  name: string;
  target_amount: string;
  currency: CurrencyCode;
  target_on: string | null;
  /** Where the savings are kept, when they have an account of their own. */
  account_id: number | null;
  status: GoalStatus;
  saved_amount: string;
  remaining_amount: string;
  has_contributions: boolean;
  /** Only for goals with a date that are still in progress. */
  monthly_amount: string | null;
  expected_amount: string | null;
  pace: GoalPace | null;
  created_at: string;
  updated_at: string;
  archived_at: string | null;
};

export type GoalListResponse = {
  items: Goal[];
  /** Goals that are not archived. */
  totals: { currency: CurrencyCode; saved_amount: string; target_amount: string }[];
};

export type GoalCreate = {
  name: string;
  target_amount: string;
  currency: CurrencyCode;
  target_on?: string | null;
  account_id?: number | null;
};

export type GoalUpdate = Partial<GoalCreate>;

export type GoalContribution = {
  id: number;
  goal_id: number;
  kind: GoalContributionKind;
  amount: string;
  occurred_on: string;
  note: string | null;
  /** Set, with both accounts, when the money moved between accounts. */
  event_id: number | null;
  from_account_id: number | null;
  to_account_id: number | null;
  created_at: string;
};

export type GoalContributionCreate = {
  kind: GoalContributionKind;
  amount: string;
  occurred_on: string;
  note?: string;
  /** The other account: where a deposit comes from or where a withdrawal goes. */
  account_id?: number;
  idempotency_key: string;
};

export type GoalContributionListResponse = {
  items: GoalContribution[];
  has_more: boolean;
};

export type GoalContributionResult = {
  contribution: GoalContribution;
  goal: Goal;
};

export type SubscriptionFrequency = 'weekly' | 'monthly' | 'yearly';
export type SubscriptionStatus = 'active' | 'paused' | 'cancelled';
export type RenewalStatus = 'pending' | 'paid' | 'skipped';

export type Subscription = {
  id: number;
  name: string;
  amount: string;
  currency: CurrencyCode;
  frequency: SubscriptionFrequency;
  interval_count: number;
  anchor_on: string;
  next_renewal_on: string | null;
  is_overdue: boolean;
  status: SubscriptionStatus;
  account_id: number | null;
  card_id: number | null;
  category_id: number | null;
  /** The user's own part when the cost is shared (participants' weights are in the split rule). */
  owner_weight: number;
  paid_renewal_count: number;
  last_paid_on: string | null;
  paused_at: string | null;
  cancelled_at: string | null;
  created_at: string;
  updated_at: string;
  archived_at: string | null;
};

export type SubscriptionCreate = {
  name: string;
  amount: string;
  currency: CurrencyCode;
  frequency: SubscriptionFrequency;
  interval_count?: number;
  anchor_on: string;
  account_id?: number | null;
  card_id?: number | null;
  category_id?: number | null;
};

export type SubscriptionUpdate = Partial<SubscriptionCreate>;

export type SubscriptionListResponse = {
  items: Subscription[];
  next_cursor: string | null;
  has_more: boolean;
};

export type SubscriptionRenewal = {
  id: number | null;
  subscription_id: number;
  due_on: string;
  status: RenewalStatus;
  amount: string | null;
  currency: CurrencyCode;
  event_id: number | null;
};

export type SubscriptionRenewalList = {
  recorded: SubscriptionRenewal[];
  upcoming: SubscriptionRenewal[];
  /** Earlier charges not recorded yet. Optional: the web can be deployed before the API. */
  past_due_on?: string[];
};

export type RenewalPayRequest = {
  due_on: string;
  idempotency_key: string;
  event_id?: number;
  account_id?: number;
  category_id?: number;
  amount?: string;
  occurred_on?: string;
  description?: string;
};

export type RenewalSkipRequest = {
  due_on: string;
  idempotency_key: string;
};

export type RenewalActionResponse = {
  renewal: SubscriptionRenewal;
  subscription: Subscription;
};

export type ReportInstallmentStatus = {
  currency: CurrencyCode;
  /** borrowed: you owe it; lent: they owe you. */
  direction: 'borrowed' | 'lent';
  overdue_count: number;
  overdue_amount: string;
  /** Due in the 30 days after the cutoff. */
  upcoming_count: number;
  upcoming_amount: string;
};

/** Observed facts only: flow and result in the period, positions and obligations at the cutoff. */
export type ObservedReport = {
  generated_at: string;
  timezone: string;
  default_currency: CurrencyCode;
  from_date: string;
  to_date: string;
  cutoff_on: string;
  is_partial: boolean;
  comparison_from: string;
  comparison_to: string;
  activity: FinancialTransactionSummary | null;
  comparison: FinancialTransactionSummary | null;
  positions: FinancialDashboard['accounts'];
  cards: FinancialDashboard['cards'];
  loans: FinancialDashboard['loans'];
  installments: ReportInstallmentStatus[] | null;
  errors: Partial<
    Record<'activity' | 'comparison' | 'positions' | 'cards' | 'loans' | 'installments', string>
  >;
};

/** Someone the user splits costs with: only an alias, no account or contact data. */
export type SubscriptionParticipant = {
  id: number;
  alias: string;
  created_at: string;
  updated_at: string;
  archived_at: string | null;
  /** Only in the list: active subscriptions they share, and what they owe you now. */
  subscriptions?: string[];
  owes?: Array<{ currency: CurrencyCode; amount: string }>;
};

export type SubscriptionShareRule = {
  subscription_id: number;
  owner_weight: number;
  shares: { participant_id: number; alias: string; weight: number }[];
};

/** Applies to future paid renewals; an empty list means the user pays it all. */
export type SubscriptionShareRuleUpdate = {
  owner_weight: number;
  shares: { participant_id: number; weight: number }[];
};

/** What one participant owes for one paid renewal. */
export type SubscriptionResponsibility = {
  id: number;
  subscription_id: number;
  subscription_name: string;
  renewal_id: number;
  due_on: string;
  participant_id: number;
  participant_alias: string;
  amount: string;
  reimbursed_amount: string;
  pending_amount: string;
  currency: CurrencyCode;
  status: 'pending' | 'settled';
  created_at: string;
};

export type SubscriptionReimbursementRequest = {
  account_id: number;
  amount: string;
  /** What reached the account, in its own currency; only when it differs from the debt's. */
  account_amount?: string;
  occurred_on: string;
  idempotency_key: string;
  description?: string | null;
};

export type SubscriptionReimbursement = {
  id: number;
  event_id: number;
  amount: string;
  responsibility: SubscriptionResponsibility;
};

/** One known future amount, traceable to its source record. */
export type ProjectedCommitment = {
  source: 'loan_installment' | 'card_cycle' | 'subscription_renewal';
  source_id: number;
  parent_id: number;
  label: string;
  due_on: string;
  amount: string;
  currency: CurrencyCode;
  /** payable: you pay it; receivable: someone pays you. */
  direction: 'payable' | 'receivable';
  overdue: boolean;
  /**
   * The loan, card or subscription on its own, without the installment number. This and the
   * fields below are optional because the web can be deployed before the API that sends them.
   */
  name?: string;
  installment_number?: number | null;
  installment_count?: number | null;
  /** Account or card a subscription is charged to. */
  charged_to?: string | null;
  charged_to_kind?: 'account' | 'card' | null;
  shared_with?: string[];
};

export type ProjectedTotals = { currency: CurrencyCode; payable: string; receivable: string };

/** Known commitments only: no averages, estimates, conversions or future balances. */
export type ProjectionReport = {
  generated_at: string;
  timezone: string;
  cutoff_on: string;
  horizon_months: number;
  horizon_end: string;
  sources: Array<'loans' | 'cards' | 'subscriptions'>;
  errors: Partial<Record<'loans' | 'cards' | 'subscriptions', string>>;
  items: ProjectedCommitment[];
  overdue: ProjectedTotals[];
  months: Array<
    ProjectedTotals & {
      month: string;
      /** Payable per source; only sources with an amount. */
      payable_by_source: Partial<Record<ProjectedCommitment['source'], string>>;
    }
  >;
  limitations: string[];
};

/** Monthly cost of active subscriptions in one currency (weekly and yearly plans converted). */
export type SubscriptionCostSummary = {
  currency: CurrencyCode;
  active_count: number;
  monthly_cost: string;
  my_monthly_part: string;
  owed_to_me: string;
  approximate: boolean;
};

export type SubscriptionSummary = {
  items: SubscriptionCostSummary[];
  /** Everything in pesos at the official rate; null when there is only CLP or no rate. */
  in_clp: {
    monthly_cost: string;
    my_monthly_part: string;
    rates: Array<{ currency: CurrencyCode; rate: string; as_of: string }>;
  } | null;
  /** Subscription id -> how many people share it now. */
  shared_with: Record<string, number>;
  /** Next charge of each active shared subscription, with what each person will owe. */
  upcoming_shared: Array<{
    subscription_id: number;
    name: string;
    currency: CurrencyCode;
    due_on: string;
    parts: Array<{ alias: string; amount: string }>;
  }>;
};
