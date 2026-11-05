import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  CardCurrencyBook,
  CurrencyCode,
  FinancialAccount,
  FinancialAccountKind,
  FinancialCard,
  FinancialInstitution,
} from '@finance-ready/shared-types';
import { Card } from '@finance-ready/ui-kit';
import { useAuth } from '../auth/useAuth';
import type { BanksApiError } from '../banks/banksApi';
import {
  archiveAccount,
  archiveInstitution,
  createAccount,
  createInstitution,
  listAllAccounts,
  listAllInstitutions,
  restoreAccount,
  restoreInstitution,
  updateAccount,
  updateInstitution,
} from '../banks/banksApi';
import { CardsPanel } from '../cards/CardsPanel';
import {
  canonicalMoney,
  formatCanonicalMoneyInput,
  formatMoneyInput,
  normalizeMoneyInput,
  reformatMoneyInput,
} from '../transactions/money';

type TabId = 'overview' | 'accounts' | 'institutions' | 'cards';
type FormMode = 'closed' | 'create' | 'edit';
type LoadPhase = 'loading' | 'loaded' | 'load_error';

type InstitutionFormState = {
  mode: FormMode;
  id: number | null;
  name: string;
  alias: string;
  submitting: boolean;
  fieldError: string | null;
};

type AccountFormState = {
  mode: FormMode;
  id: number | null;
  name: string;
  kind: FinancialAccountKind;
  currency: CurrencyCode;
  institutionId: string;
  openingAmount: string;
  openingOn: string;
  submitting: boolean;
  fieldError: string | null;
};

type ArchiveTarget = {
  resource: 'account' | 'institution';
  id: number;
  name: string;
} | null;

const TABS: Array<{ id: TabId; label: string }> = [
  { id: 'overview', label: 'Resumen' },
  { id: 'accounts', label: 'Cuentas' },
  { id: 'institutions', label: 'Bancos' },
  { id: 'cards', label: 'Tarjetas' },
];

const KIND_LABELS: Record<FinancialAccountKind, string> = {
  cash: 'Efectivo',
  checking: 'Cuenta corriente',
  savings: 'Cuenta de ahorro',
  digital_wallet: 'Billetera digital',
};

const CARD_TYPE_LABELS: Record<FinancialCard['type'], string> = {
  debit: 'Débito',
  credit: 'Crédito',
  prepaid: 'Prepago',
};

const KIND_DESCRIPTIONS: Record<FinancialAccountKind, string> = {
  cash: 'Dinero físico que mantienes fuera de un banco.',
  checking: 'Para pagos cotidianos, transferencias y débitos.',
  savings: 'Para mantener dinero separado y cumplir metas de ahorro.',
  digital_wallet: 'Saldo guardado en una aplicación o servicio digital.',
};

const CURRENCIES: CurrencyCode[] = ['CLP', 'USD', 'EUR'];

type BankBrand =
  | 'banco_chile'
  | 'banco_estado'
  | 'santander'
  | 'bci'
  | 'itau'
  | 'scotiabank'
  | 'falabella'
  | 'ripley'
  | 'security'
  | 'bice'
  | 'mercado_pago'
  | 'mach'
  | 'tenpo'
  | 'generic';

const BANK_LOGOS: Partial<Record<BankBrand, { src: string; alt: string }>> = {
  banco_chile: {
    src: '/bank-logos/banco-de-chile.svg',
    alt: 'Logo Banco de Chile',
  },
  banco_estado: {
    src: '/bank-logos/bancoestado.webp',
    alt: 'Logo BancoEstado',
  },
  santander: {
    src: '/bank-logos/santander.svg',
    alt: 'Logo Santander',
  },
  bci: {
    src: '/bank-logos/bci.svg',
    alt: 'Logo BCI',
  },
  itau: {
    src: '/bank-logos/itau.webp',
    alt: 'Logo Itaú',
  },
  scotiabank: {
    src: '/bank-logos/scotiabank.svg',
    alt: 'Logo Scotiabank',
  },
  falabella: {
    src: '/bank-logos/banco-falabella.svg',
    alt: 'Logo Banco Falabella',
  },
  mercado_pago: {
    src: '/bank-logos/mercado-pago.jpeg',
    alt: 'Logo Mercado Pago',
  },
  mach: {
    src: '/bank-logos/mach.png',
    alt: 'Logo MACH',
  },
  tenpo: {
    src: '/bank-logos/tenpo.jpg',
    alt: 'Logo Tenpo',
  },
};

function normalizeBankName(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function detectBankBrand(name: string, alias = ''): BankBrand {
  const value = normalizeBankName(`${name} ${alias}`);
  if (value.includes('banco estado') || value.includes('bancoestado')) return 'banco_estado';
  if (value.includes('banco de chile') || value.includes('edwards')) return 'banco_chile';
  if (value.includes('santander')) return 'santander';
  if (/\bbci\b/.test(value) || value.includes('credito e inversiones')) return 'bci';
  if (value.includes('itau')) return 'itau';
  if (value.includes('scotiabank') || value.includes('scotia')) return 'scotiabank';
  if (value.includes('falabella')) return 'falabella';
  if (value.includes('ripley')) return 'ripley';
  if (value.includes('security')) return 'security';
  if (/\bbice\b/.test(value)) return 'bice';
  if (value.includes('mercado pago')) return 'mercado_pago';
  if (value.includes('mach')) return 'mach';
  if (/\btenpo\b/.test(value)) return 'tenpo';
  return 'generic';
}

function institutionInitials(name: string): string {
  const words = normalizeBankName(name)
    .split(' ')
    .filter((word) => word && !['banco', 'de', 'del', 'the'].includes(word));
  return (
    words.length > 1 ? `${words[0][0]}${words[1][0]}` : words[0]?.slice(0, 2) || 'FR'
  ).toUpperCase();
}

function localToday(): string {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

const EMPTY_INSTITUTION_FORM: InstitutionFormState = {
  mode: 'closed',
  id: null,
  name: '',
  alias: '',
  submitting: false,
  fieldError: null,
};

const EMPTY_ACCOUNT_FORM: AccountFormState = {
  mode: 'closed',
  id: null,
  name: '',
  kind: 'checking',
  currency: 'CLP',
  institutionId: '',
  openingAmount: '0',
  openingOn: localToday(),
  submitting: false,
  fieldError: null,
};

function formatAmount(amount: string): string {
  const [whole, fraction] = amount.split('.');
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return fraction ? `${grouped},${fraction}` : grouped;
}

function formatFinancialDate(value: string): string {
  const [year, month, day] = value.split('-');
  return year && month && day ? `${day}-${month}-${year}` : value;
}

function validateAmount(amount: string, currency: CurrencyCode): string | null {
  return canonicalMoney(amount, currency, true).error;
}

function mutationMessage(error: BanksApiError): string {
  if (error.code === 'institution_name_conflict') {
    return 'Ya existe una institución con ese nombre.';
  }
  if (error.code === 'account_name_conflict') return 'Ya existe una cuenta con ese nombre.';
  if (error.code === 'institution_has_active_accounts') {
    return 'Archiva primero las cuentas activas de esta institución.';
  }
  if (error.code === 'institution_archived') {
    return 'La institución está archivada. Restáurala antes de continuar.';
  }
  return error.message;
}

export function BancosTarjetasPage() {
  const { token, logout } = useAuth();
  const [activeTab, setActiveTab] = useState<TabId>('overview');
  const [phase, setPhase] = useState<LoadPhase>('loading');
  const [accounts, setAccounts] = useState<FinancialAccount[]>([]);
  const [institutions, setInstitutions] = useState<FinancialInstitution[]>([]);
  const [cards, setCards] = useState<FinancialCard[]>([]);
  const [cardBooks, setCardBooks] = useState<Record<number, CardCurrencyBook[]>>({});
  const [cardInstitutionFilterId, setCardInstitutionFilterId] = useState<number | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [mutationError, setMutationError] = useState<string | null>(null);
  const [institutionForm, setInstitutionForm] =
    useState<InstitutionFormState>(EMPTY_INSTITUTION_FORM);
  const [accountForm, setAccountForm] = useState<AccountFormState>(EMPTY_ACCOUNT_FORM);
  const [cardCreateRequestId, setCardCreateRequestId] = useState(0);
  const [archiveTarget, setArchiveTarget] = useState<ArchiveTarget>(null);
  const [archiving, setArchiving] = useState(false);
  const [restoringKey, setRestoringKey] = useState<string | null>(null);
  const institutionNameRef = useRef<HTMLInputElement>(null);
  const accountNameRef = useRef<HTMLInputElement>(null);

  const activeInstitutions = useMemo(
    () => institutions.filter((item) => item.archived_at === null),
    [institutions],
  );
  const archivedInstitutions = useMemo(
    () => institutions.filter((item) => item.archived_at !== null),
    [institutions],
  );
  const activeAccounts = useMemo(
    () => accounts.filter((item) => item.archived_at === null),
    [accounts],
  );
  const archivedAccounts = useMemo(
    () => accounts.filter((item) => item.archived_at !== null),
    [accounts],
  );
  const institutionById = useMemo(
    () => new Map(institutions.map((item) => [item.id, item])),
    [institutions],
  );
  const accountById = useMemo(() => new Map(accounts.map((item) => [item.id, item])), [accounts]);
  const activeCards = useMemo(() => cards.filter((item) => item.archived_at === null), [cards]);
  const handleCardData = useCallback(
    (nextCards: FinancialCard[], nextBooks: Record<number, CardCurrencyBook[]>) => {
      setCards(nextCards);
      setCardBooks(nextBooks);
    },
    [],
  );

  const reload = useCallback(
    async (showLoading = true) => {
      if (!token) return;
      if (showLoading) setPhase('loading');
      try {
        const [nextInstitutions, nextAccounts] = await Promise.all([
          listAllInstitutions(token),
          listAllAccounts(token),
        ]);
        setInstitutions(nextInstitutions);
        setAccounts(nextAccounts);
        setLoadError(null);
        setPhase('loaded');
      } catch (error) {
        const apiError = error as BanksApiError;
        if (apiError.status === 401) {
          logout();
          return;
        }
        setLoadError(apiError.message);
        setPhase('load_error');
      }
    },
    [token, logout],
  );

  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    Promise.all([listAllInstitutions(token), listAllAccounts(token)])
      .then(([nextInstitutions, nextAccounts]) => {
        if (cancelled) return;
        setInstitutions(nextInstitutions);
        setAccounts(nextAccounts);
        setLoadError(null);
        setPhase('loaded');
      })
      .catch((error: BanksApiError) => {
        if (cancelled) return;
        if (error.status === 401) {
          logout();
          return;
        }
        setLoadError(error.message);
        setPhase('load_error');
      });
    return () => {
      cancelled = true;
    };
  }, [token, logout]);
  useEffect(() => {
    if (institutionForm.mode !== 'closed') institutionNameRef.current?.focus();
  }, [institutionForm.mode]);
  useEffect(() => {
    if (accountForm.mode !== 'closed') accountNameRef.current?.focus();
  }, [accountForm.mode]);

  function resetTransientState() {
    setSuccessMessage(null);
    setMutationError(null);
    setArchiveTarget(null);
  }

  function openCreateInstitution() {
    resetTransientState();
    setAccountForm(EMPTY_ACCOUNT_FORM);
    setInstitutionForm({ ...EMPTY_INSTITUTION_FORM, mode: 'create' });
    setActiveTab('institutions');
  }

  function openEditInstitution(institution: FinancialInstitution) {
    resetTransientState();
    setAccountForm(EMPTY_ACCOUNT_FORM);
    setInstitutionForm({
      mode: 'edit',
      id: institution.id,
      name: institution.name,
      alias: institution.alias ?? '',
      submitting: false,
      fieldError: null,
    });
  }

  function openCreateAccount() {
    resetTransientState();
    setInstitutionForm(EMPTY_INSTITUTION_FORM);
    setAccountForm({ ...EMPTY_ACCOUNT_FORM, mode: 'create', openingOn: localToday() });
    setActiveTab('accounts');
  }

  function openCreateCard() {
    resetTransientState();
    setInstitutionForm(EMPTY_INSTITUTION_FORM);
    setAccountForm(EMPTY_ACCOUNT_FORM);
    setCardInstitutionFilterId(null);
    setActiveTab('cards');
    setCardCreateRequestId((current) => current + 1);
  }

  function showAllCards() {
    setCardInstitutionFilterId(null);
    setActiveTab('cards');
  }

  function showInstitutionCards(institutionId: number) {
    resetTransientState();
    setCardInstitutionFilterId(institutionId);
    setActiveTab('cards');
  }

  function openEditAccount(account: FinancialAccount) {
    resetTransientState();
    setInstitutionForm(EMPTY_INSTITUTION_FORM);
    setAccountForm({
      mode: 'edit',
      id: account.id,
      name: account.name,
      kind: account.kind,
      currency: account.currency,
      institutionId: account.institution_id === null ? '' : String(account.institution_id),
      openingAmount: formatCanonicalMoneyInput(account.opening_amount, account.currency),
      openingOn: account.opening_on,
      submitting: false,
      fieldError: null,
    });
  }

  async function submitInstitution(event: React.FormEvent) {
    event.preventDefault();
    if (!token) return;
    const name = institutionForm.name.trim();
    if (!name) {
      setInstitutionForm((current) => ({ ...current, fieldError: 'El nombre es obligatorio.' }));
      return;
    }
    setInstitutionForm((current) => ({ ...current, submitting: true, fieldError: null }));
    setMutationError(null);
    try {
      const payload = { name, alias: institutionForm.alias.trim() || null };
      if (institutionForm.mode === 'create') {
        await createInstitution(token, payload);
        setSuccessMessage('Institución creada correctamente.');
      } else if (institutionForm.id !== null) {
        await updateInstitution(token, institutionForm.id, payload);
        setSuccessMessage('Institución actualizada correctamente.');
      }
      setInstitutionForm(EMPTY_INSTITUTION_FORM);
      await reload(false);
    } catch (error) {
      const apiError = error as BanksApiError;
      if (apiError.status === 401) return logout();
      const message = mutationMessage(apiError);
      if (apiError.field === 'name' || apiError.code === 'institution_name_conflict') {
        setInstitutionForm((current) => ({ ...current, submitting: false, fieldError: message }));
      } else {
        setInstitutionForm((current) => ({ ...current, submitting: false }));
        setMutationError(message);
      }
    }
  }

  async function submitAccount(event: React.FormEvent) {
    event.preventDefault();
    if (!token) return;
    const name = accountForm.name.trim();
    let fieldError = !name ? 'El nombre es obligatorio.' : null;
    if (!fieldError) fieldError = validateAmount(accountForm.openingAmount, accountForm.currency);
    const requiresInstitution = accountForm.kind === 'checking' || accountForm.kind === 'savings';
    if (!fieldError && requiresInstitution && !accountForm.institutionId) {
      fieldError = 'Selecciona una institución activa para este tipo de cuenta.';
    }
    if (!fieldError && !accountForm.openingOn) fieldError = 'La fecha de apertura es obligatoria.';
    if (fieldError) {
      setAccountForm((current) => ({ ...current, fieldError }));
      return;
    }

    const institutionId =
      accountForm.kind === 'cash' || !accountForm.institutionId
        ? null
        : Number.parseInt(accountForm.institutionId, 10);
    const openingAmount = canonicalMoney(
      accountForm.openingAmount,
      accountForm.currency,
      true,
    ).value!;
    const payload = {
      name,
      kind: accountForm.kind,
      currency: accountForm.currency,
      institution_id: institutionId,
      opening_amount: openingAmount,
      opening_on: accountForm.openingOn,
    };
    setAccountForm((current) => ({ ...current, submitting: true, fieldError: null }));
    setMutationError(null);
    try {
      if (accountForm.mode === 'create') {
        await createAccount(token, payload);
        setSuccessMessage('Cuenta creada correctamente.');
      } else if (accountForm.id !== null) {
        await updateAccount(token, accountForm.id, payload);
        setSuccessMessage('Cuenta actualizada correctamente.');
      }
      setAccountForm(EMPTY_ACCOUNT_FORM);
      await reload(false);
    } catch (error) {
      const apiError = error as BanksApiError;
      if (apiError.status === 401) return logout();
      const message = mutationMessage(apiError);
      if (apiError.field || apiError.code === 'account_name_conflict') {
        setAccountForm((current) => ({ ...current, submitting: false, fieldError: message }));
      } else {
        setAccountForm((current) => ({ ...current, submitting: false }));
        setMutationError(message);
      }
    }
  }

  async function confirmArchive() {
    if (!token || !archiveTarget) return;
    setArchiving(true);
    setMutationError(null);
    try {
      if (archiveTarget.resource === 'account') {
        await archiveAccount(token, archiveTarget.id);
        setSuccessMessage('Cuenta archivada. Su identidad y saldo inicial se conservaron.');
      } else {
        await archiveInstitution(token, archiveTarget.id);
        setSuccessMessage('Institución archivada.');
      }
      setArchiveTarget(null);
      await reload(false);
    } catch (error) {
      const apiError = error as BanksApiError;
      if (apiError.status === 401) return logout();
      if (apiError.status === 404) {
        setArchiveTarget(null);
        setSuccessMessage('El recurso ya no estaba activo. La lista fue actualizada.');
        await reload(false);
        return;
      }
      setMutationError(mutationMessage(apiError));
    } finally {
      setArchiving(false);
    }
  }

  async function handleRestore(resource: 'account' | 'institution', id: number) {
    if (!token) return;
    const key = `${resource}-${id}`;
    setRestoringKey(key);
    setMutationError(null);
    setSuccessMessage(null);
    try {
      if (resource === 'account') {
        await restoreAccount(token, id);
        setSuccessMessage('Cuenta restaurada.');
      } else {
        await restoreInstitution(token, id);
        setSuccessMessage('Institución restaurada.');
      }
      await reload(false);
    } catch (error) {
      const apiError = error as BanksApiError;
      if (apiError.status === 401) return logout();
      if (apiError.status === 404) {
        setSuccessMessage('El recurso ya no está disponible. La lista fue actualizada.');
        await reload(false);
      } else {
        setMutationError(mutationMessage(apiError));
      }
    } finally {
      setRestoringKey(null);
    }
  }

  if (phase === 'loading') return <LoadingState />;
  if (phase === 'load_error') {
    return <LoadError message={loadError} onRetry={() => void reload()} />;
  }

  const isSubmitting =
    institutionForm.submitting || accountForm.submitting || archiving || restoringKey !== null;
  return (
    <div className="mx-auto flex w-full max-w-260 flex-col gap-5">
      <header className="flex flex-col items-start justify-between gap-4 sm:flex-row">
        <div className="max-w-2xl">
          <h1 className="text-2xl font-bold tracking-tight text-foreground">
            Bancos, cuentas y tarjetas
          </h1>
          <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
            Organiza dónde guardas tu dinero y qué usas para pagar. Nunca pedimos credenciales
            bancarias.
          </p>
        </div>
        <AddProductMenu
          disabled={isSubmitting}
          canCreateCard={activeInstitutions.length > 0}
          onCreateInstitution={openCreateInstitution}
          onCreateAccount={openCreateAccount}
          onCreateCard={openCreateCard}
        />
      </header>

      <StatusMessages success={successMessage} error={mutationError} />
      {archiveTarget && (
        <ArchiveConfirmation
          target={archiveTarget}
          submitting={archiving}
          onCancel={() => setArchiveTarget(null)}
          onConfirm={() => void confirmArchive()}
        />
      )}
      <TabList
        active={activeTab}
        counts={{
          accounts: activeAccounts.length,
          institutions: activeInstitutions.length,
          cards: activeCards.length,
        }}
        onChange={(tab) => {
          if (tab === 'cards') setCardInstitutionFilterId(null);
          setActiveTab(tab);
        }}
      />

      <section
        id="panel-overview"
        role="tabpanel"
        aria-labelledby="tab-overview"
        hidden={activeTab !== 'overview'}
      >
        <OverviewPanel
          accounts={activeAccounts}
          institutions={activeInstitutions}
          institutionById={institutionById}
          accountById={accountById}
          cards={activeCards}
          cardBooks={cardBooks}
          onCreateAccount={openCreateAccount}
          onViewAccounts={() => setActiveTab('accounts')}
          onViewCards={showAllCards}
        />
      </section>

      <section
        id="panel-accounts"
        role="tabpanel"
        aria-labelledby="tab-accounts"
        hidden={activeTab !== 'accounts'}
        className="flex flex-col gap-4"
      >
        {accountForm.mode !== 'closed' && (
          <AccountForm
            form={accountForm}
            institutions={activeInstitutions}
            nameRef={accountNameRef}
            onChange={setAccountForm}
            onCancel={() => setAccountForm(EMPTY_ACCOUNT_FORM)}
            onSubmit={submitAccount}
          />
        )}
        <AccountsPanel
          accounts={activeAccounts}
          institutions={institutionById}
          onCreate={openCreateAccount}
          onEdit={openEditAccount}
          onArchive={(account) => {
            resetTransientState();
            setArchiveTarget({ resource: 'account', id: account.id, name: account.name });
          }}
        />
        {archivedAccounts.length > 0 && (
          <ArchivedAccounts
            accounts={archivedAccounts}
            institutions={institutionById}
            restoringKey={restoringKey}
            onRestore={(id) => void handleRestore('account', id)}
          />
        )}
      </section>

      <section
        id="panel-institutions"
        role="tabpanel"
        aria-labelledby="tab-institutions"
        hidden={activeTab !== 'institutions'}
        className="flex flex-col gap-4"
      >
        {institutionForm.mode !== 'closed' && (
          <InstitutionForm
            form={institutionForm}
            nameRef={institutionNameRef}
            onChange={setInstitutionForm}
            onCancel={() => setInstitutionForm(EMPTY_INSTITUTION_FORM)}
            onSubmit={submitInstitution}
          />
        )}
        <InstitutionsPanel
          institutions={activeInstitutions}
          accounts={activeAccounts}
          cards={activeCards}
          onCreate={openCreateInstitution}
          onViewCards={showInstitutionCards}
          onEdit={openEditInstitution}
          onArchive={(institution) => {
            resetTransientState();
            setArchiveTarget({
              resource: 'institution',
              id: institution.id,
              name: institution.name,
            });
          }}
        />
        {archivedInstitutions.length > 0 && (
          <ArchivedInstitutions
            institutions={archivedInstitutions}
            restoringKey={restoringKey}
            onRestore={(id) => void handleRestore('institution', id)}
          />
        )}
      </section>

      <section
        id="panel-cards"
        role="tabpanel"
        aria-labelledby="tab-cards"
        hidden={activeTab !== 'cards'}
      >
        {token && (
          <CardsPanel
            token={token}
            logout={logout}
            institutions={institutions}
            accounts={accounts}
            createRequestId={cardCreateRequestId}
            institutionFilterId={cardInstitutionFilterId}
            onDataChange={handleCardData}
            onClearInstitutionFilter={showAllCards}
          />
        )}
      </section>
    </div>
  );
}

function LoadingState() {
  return (
    <Card className="flex min-h-56 items-center justify-center p-6">
      <p className="text-sm text-muted-foreground" role="status" aria-live="polite">
        Cargando instituciones, cuentas y tarjetas…
      </p>
    </Card>
  );
}

function LoadError({ message, onRetry }: { message: string | null; onRetry: () => void }) {
  return (
    <Card className="p-5">
      <h2 className="text-lg font-bold text-foreground">No pudimos cargar tus productos</h2>
      <p className="mt-1 text-sm text-muted-foreground" role="alert">
        {message}
      </p>
      <ActionButton primary onClick={onRetry} className="mt-4">
        Reintentar
      </ActionButton>
    </Card>
  );
}

function OverviewPanel({
  accounts,
  institutions,
  institutionById,
  accountById,
  cards,
  cardBooks,
  onCreateAccount,
  onViewAccounts,
  onViewCards,
}: {
  accounts: FinancialAccount[];
  institutions: FinancialInstitution[];
  institutionById: Map<number, FinancialInstitution>;
  accountById: Map<number, FinancialAccount>;
  cards: FinancialCard[];
  cardBooks: Record<number, CardCurrencyBook[]>;
  onCreateAccount: () => void;
  onViewAccounts: () => void;
  onViewCards: () => void;
}) {
  return (
    <div className="flex flex-col gap-5">
      <SummaryCards
        accountCount={accounts.length}
        institutionCount={institutions.length}
        cardCount={cards.length}
      />

      <div className="grid items-start gap-5 lg:grid-cols-2">
        <Card className="overflow-hidden border-border/80">
          <div className="flex items-center justify-between gap-3 border-b px-4 py-3.5">
            <h2 className="text-base font-bold text-foreground">Cuentas</h2>
            <button
              type="button"
              onClick={onViewAccounts}
              className="text-xs font-bold text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              Ver todas
            </button>
          </div>
          {accounts.length === 0 ? (
            <CompactEmpty
              icon={<WalletIcon className="h-5 w-5" />}
              text="Crea tu primera cuenta para comenzar."
              action="Nueva cuenta"
              onAction={onCreateAccount}
            />
          ) : (
            <div className="divide-y">
              {accounts.slice(0, 4).map((account) => {
                const institution =
                  account.institution_id === null
                    ? null
                    : institutionById.get(account.institution_id);
                return (
                  <div key={account.id} className="flex items-center gap-3 px-4 py-3">
                    {institution ? (
                      <BankLogo name={institution.name} alias={institution.alias} size="sm" />
                    ) : (
                      <ProductIcon kind={account.kind} />
                    )}
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-bold text-foreground">{account.name}</p>
                      <p className="truncate text-xs text-muted-foreground">
                        {KIND_LABELS[account.kind]} ·{' '}
                        {institution?.alias || institution?.name || 'Sin banco asociado'}
                      </p>
                    </div>
                    <div className="shrink-0 text-right">
                      <p className="text-sm font-bold tabular-nums text-foreground">
                        {formatAmount(account.opening_amount)}
                      </p>
                      <p className="text-[11px] font-semibold text-muted-foreground">
                        {account.currency} · Punto de partida
                      </p>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </Card>

        <Card className="overflow-hidden border-border/80">
          <div className="flex items-center justify-between gap-3 border-b px-4 py-3.5">
            <h2 className="text-base font-bold text-foreground">Tarjetas</h2>
            <button
              type="button"
              onClick={onViewCards}
              className="text-xs font-bold text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              Ver todas
            </button>
          </div>
          {cards.length === 0 ? (
            <CompactEmpty
              icon={<CreditCardIcon className="h-5 w-5" />}
              text="Registra tu primera tarjeta para comenzar."
              action="Ver tarjetas"
              onAction={onViewCards}
            />
          ) : (
            <div className="divide-y">
              {cards.slice(0, 4).map((card) => {
                const institution = institutionById.get(card.institution_id);
                const linkedAccount = card.linked_account_id
                  ? accountById.get(card.linked_account_id)
                  : null;
                const currencies =
                  card.type === 'debit'
                    ? linkedAccount
                      ? [linkedAccount.currency]
                      : []
                    : (cardBooks[card.id] ?? [])
                        .filter((book) => book.archived_at === null)
                        .map((book) => book.currency);
                return (
                  <div key={card.id} className="flex items-center gap-3 px-4 py-3">
                    <BankLogo
                      name={institution?.name ?? 'Institución'}
                      alias={institution?.alias}
                      size="sm"
                    />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-bold text-foreground">{card.alias}</p>
                      <p className="truncate text-xs text-muted-foreground">
                        {CARD_TYPE_LABELS[card.type]} · •••• {card.last_four || '••••'}
                      </p>
                    </div>
                    <span className="rounded-md bg-muted px-2 py-1 text-[11px] font-bold text-muted-foreground">
                      {currencies.length > 0 ? currencies.join(' · ') : 'Sin moneda'}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}

function CompactEmpty({
  icon,
  text,
  action,
  onAction,
}: {
  icon: React.ReactNode;
  text: string;
  action: string;
  onAction: () => void;
}) {
  return (
    <div className="flex min-h-48 flex-col items-center justify-center px-5 py-8 text-center">
      <span className="flex h-10 w-10 items-center justify-center rounded-lg bg-teal-50 text-primary dark:bg-teal-950/40">
        {icon}
      </span>
      <p className="mt-3 text-sm text-muted-foreground">{text}</p>
      <button
        type="button"
        onClick={onAction}
        className="mt-3 text-xs font-bold text-primary hover:underline"
      >
        {action}
      </button>
    </div>
  );
}

function SummaryCards({
  accountCount,
  institutionCount,
  cardCount,
}: {
  accountCount: number;
  institutionCount: number;
  cardCount: number;
}) {
  return (
    <div className="grid gap-3 sm:grid-cols-3">
      <SummaryMetric
        label="Cuentas activas"
        value={String(accountCount)}
        note="Lugares donde organizas tu dinero"
      />
      <SummaryMetric
        label="Bancos y emisores"
        value={String(institutionCount)}
        note="Instituciones vinculadas"
      />
      <SummaryMetric
        label="Tarjetas activas"
        value={String(cardCount)}
        note="Medios de pago registrados"
      />
    </div>
  );
}

function SummaryMetric({
  label,
  value,
  note,
}: {
  label: string;
  value: string;
  note?: string;
}) {
  return (
    <Card className="border-border/80 p-4">
      <p className="text-xs font-semibold text-muted-foreground">{label}</p>
      <p className="mt-0.5 text-xl font-bold tracking-tight text-foreground">{value}</p>
      {note && <p className="mt-0.5 text-[11px] text-muted-foreground">{note}</p>}
    </Card>
  );
}

function StatusMessages({ success, error }: { success: string | null; error: string | null }) {
  return (
    <>
      {success && (
        <p
          role="status"
          aria-live="polite"
          className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm font-semibold text-emerald-700 dark:border-emerald-800/60 dark:bg-emerald-950/25 dark:text-emerald-400"
        >
          {success}
        </p>
      )}
      {error && (
        <p
          role="alert"
          className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm font-semibold text-destructive"
        >
          {error}
        </p>
      )}
    </>
  );
}

function AddProductMenu({
  disabled,
  canCreateCard,
  onCreateInstitution,
  onCreateAccount,
  onCreateCard,
}: {
  disabled: boolean;
  canCreateCard: boolean;
  onCreateInstitution: () => void;
  onCreateAccount: () => void;
  onCreateCard: () => void;
}) {
  const detailsRef = useRef<HTMLDetailsElement>(null);
  function select(action: () => void) {
    if (detailsRef.current) detailsRef.current.open = false;
    action();
  }
  return (
    <details
      ref={detailsRef}
      className="relative shrink-0"
      onKeyDown={(event) => {
        if (event.key === 'Escape' && detailsRef.current) detailsRef.current.open = false;
      }}
    >
      <summary
        aria-haspopup="menu"
        aria-disabled={disabled}
        onClick={(event) => disabled && event.preventDefault()}
        className="inline-flex h-10 cursor-pointer list-none items-center justify-center gap-2 rounded-lg bg-primary px-4 text-sm font-bold text-primary-foreground transition-colors hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
      >
        <PlusIcon className="h-4 w-4" />
        Agregar
        <span aria-hidden="true">⌄</span>
      </summary>
      <div
        role="menu"
        className="absolute right-0 top-full z-50 mt-1.5 w-44 rounded-xl border bg-popover p-1.5 text-popover-foreground shadow-lg"
      >
        <MenuButton onClick={() => select(onCreateInstitution)}>Banco</MenuButton>
        <MenuButton onClick={() => select(onCreateAccount)}>Cuenta</MenuButton>
        <MenuButton
          disabled={!canCreateCard}
          title={!canCreateCard ? 'Agrega un banco antes de crear una tarjeta.' : undefined}
          onClick={() => select(onCreateCard)}
        >
          Tarjeta
        </MenuButton>
      </div>
    </details>
  );
}

function MenuButton(props: React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type="button"
      role="menuitem"
      className="block w-full rounded-lg px-3 py-2 text-left text-sm font-semibold hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50"
      {...props}
    />
  );
}

function TabList({
  active,
  counts,
  onChange,
}: {
  active: TabId;
  counts: Partial<Record<TabId, number>>;
  onChange: (tab: TabId) => void;
}) {
  const refs = useRef<Partial<Record<TabId, HTMLButtonElement>>>({});
  function handleKeyDown(event: React.KeyboardEvent<HTMLButtonElement>, current: TabId) {
    const ids = TABS.map((tab) => tab.id);
    const index = ids.indexOf(current);
    let next: TabId | undefined;
    if (event.key === 'ArrowRight') next = ids[(index + 1) % ids.length];
    if (event.key === 'ArrowLeft') next = ids[(index - 1 + ids.length) % ids.length];
    if (event.key === 'Home') next = ids[0];
    if (event.key === 'End') next = ids.at(-1);
    if (!next) return;
    event.preventDefault();
    onChange(next);
    refs.current[next]?.focus();
  }
  return (
    <div
      role="tablist"
      aria-label="Productos financieros"
      className="flex w-full overflow-x-auto border-b"
    >
      {TABS.map((tab) => (
        <button
          key={tab.id}
          ref={(element) => {
            refs.current[tab.id] = element ?? undefined;
          }}
          id={`tab-${tab.id}`}
          role="tab"
          aria-selected={active === tab.id}
          aria-controls={`panel-${tab.id}`}
          tabIndex={active === tab.id ? 0 : -1}
          type="button"
          onClick={() => onChange(tab.id)}
          onKeyDown={(event) => handleKeyDown(event, tab.id)}
          className={`h-10 shrink-0 border-b-2 px-4 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
            active === tab.id
              ? 'border-primary text-primary'
              : 'border-transparent text-muted-foreground hover:border-border hover:text-foreground'
          }`}
        >
          {tab.label}
          {counts[tab.id] !== undefined && (
            <span className="ml-2 rounded-full bg-muted px-2 py-0.5 text-[11px] text-muted-foreground">
              {counts[tab.id]}
            </span>
          )}
        </button>
      ))}
    </div>
  );
}

function InstitutionForm({
  form,
  nameRef,
  onChange,
  onCancel,
  onSubmit,
}: {
  form: InstitutionFormState;
  nameRef: React.RefObject<HTMLInputElement | null>;
  onChange: React.Dispatch<React.SetStateAction<InstitutionFormState>>;
  onCancel: () => void;
  onSubmit: (event: React.FormEvent) => void;
}) {
  return (
    <Card
      className="border-primary/20 p-4 shadow-sm lg:p-5"
      onKeyDown={(event) => event.key === 'Escape' && onCancel()}
    >
      <div className="flex items-center gap-3">
        <BankLogo name={form.name || 'Banco'} alias={form.alias} size="sm" />
        <div>
          <h3 className="text-base font-bold text-foreground">
            {form.mode === 'create' ? 'Agregar banco o emisor' : 'Editar banco o emisor'}
          </h3>
          <p className="text-xs text-muted-foreground">
            Identifica el banco o emisor de tus productos.
          </p>
        </div>
      </div>
      <form onSubmit={onSubmit} noValidate className="mt-4 grid gap-4 md:grid-cols-2">
        <Field label="Nombre" htmlFor="institution-name" required error={form.fieldError}>
          <input
            ref={nameRef}
            id="institution-name"
            value={form.name}
            maxLength={120}
            disabled={form.submitting}
            aria-invalid={form.fieldError !== null}
            aria-describedby={form.fieldError ? 'institution-name-error' : undefined}
            onChange={(event) =>
              onChange((current) => ({ ...current, name: event.target.value, fieldError: null }))
            }
            className="h-10 rounded-lg border bg-background px-3 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-ring disabled:opacity-50"
            placeholder="Ej: Banco Estado"
          />
        </Field>
        <Field label="Alias opcional" htmlFor="institution-alias">
          <input
            id="institution-alias"
            value={form.alias}
            maxLength={80}
            disabled={form.submitting}
            onChange={(event) => onChange((current) => ({ ...current, alias: event.target.value }))}
            className="h-10 rounded-lg border bg-background px-3 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-ring disabled:opacity-50"
            placeholder="Ej: Banco principal"
          />
        </Field>
        <FormActions
          submitting={form.submitting}
          submitLabel={form.mode === 'create' ? 'Agregar' : 'Guardar cambios'}
          onCancel={onCancel}
        />
      </form>
    </Card>
  );
}

function AccountForm({
  form,
  institutions,
  nameRef,
  onChange,
  onCancel,
  onSubmit,
}: {
  form: AccountFormState;
  institutions: FinancialInstitution[];
  nameRef: React.RefObject<HTMLInputElement | null>;
  onChange: React.Dispatch<React.SetStateAction<AccountFormState>>;
  onCancel: () => void;
  onSubmit: (event: React.FormEvent) => void;
}) {
  const institutionRequired = form.kind === 'checking' || form.kind === 'savings';
  const institutionDisabled = form.kind === 'cash';

  function selectKind(kind: FinancialAccountKind) {
    onChange((current) => ({
      ...current,
      kind,
      institutionId: kind === 'cash' ? '' : current.institutionId,
      fieldError: null,
    }));
  }

  return (
    <Card
      className="border-primary/20 p-4 shadow-sm lg:p-5"
      onKeyDown={(event) => event.key === 'Escape' && onCancel()}
    >
      <div className="flex items-center gap-3">
        <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-teal-50 text-primary dark:bg-teal-950/40">
          <WalletIcon className="h-4 w-4" />
        </span>
        <div>
          <h3 className="text-base font-bold text-foreground">
            {form.mode === 'create' ? 'Nueva cuenta' : 'Editar cuenta'}
          </h3>
          <p className="text-xs text-muted-foreground">
            Indica dónde guardas tu dinero para ordenar tus movimientos.
          </p>
        </div>
      </div>
      <form onSubmit={onSubmit} noValidate className="mt-4 grid gap-4 md:grid-cols-2">
        <div className="md:col-span-2">
          <Field label="Nombre" htmlFor="account-name" required>
            <input
              ref={nameRef}
              id="account-name"
              value={form.name}
              maxLength={120}
              disabled={form.submitting}
              onChange={(event) =>
                onChange((current) => ({ ...current, name: event.target.value, fieldError: null }))
              }
              className="h-10 rounded-lg border bg-background px-3 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-ring disabled:opacity-50"
              placeholder="Ej: Cuenta principal"
            />
          </Field>
        </div>
        <fieldset className="md:col-span-2">
          <legend className="text-xs font-bold text-foreground">
            ¿Qué tipo de cuenta es? <span aria-hidden="true">*</span>
          </legend>
          <div className="mt-1.5 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
            {(Object.keys(KIND_LABELS) as FinancialAccountKind[]).map((kind) => {
              const selected = form.kind === kind;
              return (
                <button
                  key={kind}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  disabled={form.submitting}
                  onClick={() => selectKind(kind)}
                  className={`flex min-h-24 items-start gap-3 rounded-lg border p-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 ${
                    selected
                      ? 'border-primary bg-primary/5 ring-1 ring-primary/20'
                      : 'border-border bg-background hover:border-primary/40 hover:bg-muted/30'
                  }`}
                >
                  <ProductIcon kind={kind} compact />
                  <span>
                    <span className="block text-sm font-bold text-foreground">
                      {KIND_LABELS[kind]}
                    </span>
                    <span className="mt-1 block text-xs leading-relaxed text-muted-foreground">
                      {KIND_DESCRIPTIONS[kind]}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
        </fieldset>
        <Field
          label={`Institución${institutionRequired ? '' : ' opcional'}`}
          htmlFor="account-institution"
          required={institutionRequired}
        >
          <select
            id="account-institution"
            value={form.institutionId}
            disabled={form.submitting || institutionDisabled}
            onChange={(event) =>
              onChange((current) => ({
                ...current,
                institutionId: event.target.value,
                fieldError: null,
              }))
            }
            className="h-10 rounded-lg border bg-background px-3 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-ring disabled:cursor-not-allowed disabled:opacity-50"
          >
            <option value="">
              {institutionDisabled ? 'Efectivo no usa institución' : 'Sin institución'}
            </option>
            {institutions.map((institution) => (
              <option key={institution.id} value={institution.id}>
                {institution.alias || institution.name}
              </option>
            ))}
          </select>
          {!institutionDisabled && institutions.length === 0 && (
            <p className="text-xs text-amber-700 dark:text-amber-400">
              Crea una institución para cuentas corrientes o de ahorro.
            </p>
          )}
        </Field>
        <Field label="Moneda" htmlFor="account-currency" required>
          <select
            id="account-currency"
            value={form.currency}
            disabled={form.submitting}
            onChange={(event) =>
              onChange((current) => ({
                ...current,
                currency: event.target.value as CurrencyCode,
                openingAmount: reformatMoneyInput(
                  current.openingAmount,
                  current.currency,
                  event.target.value as CurrencyCode,
                  true,
                ),
                fieldError: null,
              }))
            }
            className="h-10 rounded-lg border bg-background px-3 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-ring disabled:opacity-50"
          >
            {CURRENCIES.map((currency) => (
              <option key={currency}>{currency}</option>
            ))}
          </select>
        </Field>
        <Field label="Dinero al comenzar" htmlFor="account-opening-amount" required>
          <input
            id="account-opening-amount"
            type="text"
            inputMode="decimal"
            value={form.openingAmount}
            disabled={form.submitting}
            onChange={(event) =>
              onChange((current) => ({
                ...current,
                openingAmount: formatMoneyInput(event.target.value, current.currency),
                fieldError: null,
              }))
            }
            onBlur={() =>
              onChange((current) => ({
                ...current,
                openingAmount: normalizeMoneyInput(
                  current.openingAmount,
                  current.currency,
                  true,
                ),
              }))
            }
            className="h-10 rounded-lg border bg-background px-3 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-ring disabled:opacity-50"
            placeholder={form.currency === 'CLP' ? '150.000' : '1.250,50'}
          />
          <p className="text-xs leading-relaxed text-muted-foreground">
            Una foto del dinero disponible antes de registrar movimientos. No cuenta como ingreso.
          </p>
        </Field>
        <Field label="Fecha de ese monto" htmlFor="account-opening-on" required>
          <input
            id="account-opening-on"
            type="date"
            value={form.openingOn}
            disabled={form.submitting}
            onChange={(event) =>
              onChange((current) => ({
                ...current,
                openingOn: event.target.value,
                fieldError: null,
              }))
            }
            className="h-10 rounded-lg border bg-background px-3 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-ring disabled:opacity-50"
          />
          <p className="text-xs leading-relaxed text-muted-foreground">
            Desde esta fecha Finance Ready usará ese monto como punto de partida.
          </p>
        </Field>
        {form.fieldError && (
          <p role="alert" className="text-xs font-semibold text-destructive md:col-span-2">
            {form.fieldError}
          </p>
        )}
        <FormActions
          submitting={form.submitting}
          submitLabel={form.mode === 'create' ? 'Crear cuenta' : 'Guardar cambios'}
          onCancel={onCancel}
        />
      </form>
    </Card>
  );
}

function Field({
  label,
  htmlFor,
  required = false,
  error,
  children,
}: {
  label: string;
  htmlFor: string;
  required?: boolean;
  error?: string | null;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={htmlFor} className="text-xs font-bold text-foreground">
        {label} {required && <span aria-hidden="true">*</span>}
      </label>
      {children}
      {error && (
        <p id={`${htmlFor}-error`} role="alert" className="text-xs font-semibold text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}

function FormActions({
  submitting,
  submitLabel,
  onCancel,
}: {
  submitting: boolean;
  submitLabel: string;
  onCancel: () => void;
}) {
  return (
    <div className="flex gap-2 border-t pt-4 md:col-span-2">
      <ActionButton primary type="submit" disabled={submitting}>
        {submitting ? 'Guardando…' : submitLabel}
      </ActionButton>
      <ActionButton type="button" disabled={submitting} onClick={onCancel}>
        Cancelar
      </ActionButton>
    </div>
  );
}

function AccountsPanel({
  accounts,
  institutions,
  onCreate,
  onEdit,
  onArchive,
}: {
  accounts: FinancialAccount[];
  institutions: Map<number, FinancialInstitution>;
  onCreate: () => void;
  onEdit: (account: FinancialAccount) => void;
  onArchive: (account: FinancialAccount) => void;
}) {
  return (
    <section>
      {accounts.length === 0 ? (
        <EmptyState
          title="Aún no tienes cuentas activas"
          description="Crea efectivo, una cuenta bancaria o una billetera digital."
          action="Crear cuenta"
          onAction={onCreate}
        />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {accounts.map((account) => (
            <AccountCard
              key={account.id}
              account={account}
              institution={
                account.institution_id === null
                  ? null
                  : (institutions.get(account.institution_id) ?? null)
              }
              onEdit={() => onEdit(account)}
              onArchive={() => onArchive(account)}
            />
          ))}
        </div>
      )}
    </section>
  );
}

function AccountCard({
  account,
  institution,
  onEdit,
  onArchive,
}: {
  account: FinancialAccount;
  institution: FinancialInstitution | null;
  onEdit: () => void;
  onArchive: () => void;
}) {
  return (
    <article className="group rounded-xl border border-border/80 bg-card p-4 transition-colors hover:border-primary/30">
      <div className="flex items-start gap-3">
        {institution ? (
          <BankLogo name={institution.name} alias={institution.alias} size="sm" />
        ) : (
          <ProductIcon kind={account.kind} />
        )}
        <div className="min-w-0 flex-1">
          <h4 className="truncate text-sm font-bold text-foreground">{account.name}</h4>
          <p className="text-xs font-medium text-muted-foreground">{KIND_LABELS[account.kind]}</p>
        </div>
        <div className="flex shrink-0 items-start gap-1">
          <span className="rounded-md bg-muted px-2 py-1 text-[10px] font-bold text-muted-foreground">
            {account.currency}
          </span>
          <OverflowActions onEdit={onEdit} onArchive={onArchive} />
        </div>
      </div>
      <p className="mt-3 min-h-10 text-xs leading-relaxed text-muted-foreground">
        {KIND_DESCRIPTIONS[account.kind]}
      </p>
      <dl className="mt-3 border-t border-border/70 pt-3">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <dt className="flex items-center gap-1 text-[11px] font-semibold text-muted-foreground">
              Punto de partida <OpeningPositionHelp accountId={account.id} />
            </dt>
            <dd className="mt-1 text-lg font-bold tracking-tight text-foreground">
              {formatAmount(account.opening_amount)} {account.currency}
            </dd>
          </div>
          <div className="text-right">
            <dt className="text-[11px] font-semibold text-muted-foreground">Registrado desde</dt>
            <dd className="mt-1 text-sm font-semibold text-foreground">
              {formatFinancialDate(account.opening_on)}
            </dd>
          </div>
        </div>
      </dl>
      <p className="mt-3 truncate text-xs text-muted-foreground">
        {institution?.alias || institution?.name || 'Sin banco asociado'}
      </p>
    </article>
  );
}

function InstitutionsPanel({
  institutions,
  accounts,
  cards,
  onCreate,
  onViewCards,
  onEdit,
  onArchive,
}: {
  institutions: FinancialInstitution[];
  accounts: FinancialAccount[];
  cards: FinancialCard[];
  onCreate: () => void;
  onViewCards: (institutionId: number) => void;
  onEdit: (institution: FinancialInstitution) => void;
  onArchive: (institution: FinancialInstitution) => void;
}) {
  return (
    <section>
      {institutions.length === 0 ? (
        <EmptyState
          title="Aún no tienes instituciones"
          description="Agrégalas antes de crear cuentas corrientes o de ahorro."
          action="Agregar banco"
          onAction={onCreate}
        />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {institutions.map((institution) => {
            const count = accounts.filter((item) => item.institution_id === institution.id).length;
            const cardCount = cards.filter(
              (item) => item.institution_id === institution.id,
            ).length;
            return (
              <article
                key={institution.id}
                className="group relative rounded-xl border border-border/80 bg-card transition-colors hover:border-primary/30 focus-within:z-50"
              >
                <button
                  type="button"
                  aria-label={`Ver tarjetas de ${institution.alias || institution.name}`}
                  onClick={() => onViewCards(institution.id)}
                  className="absolute inset-0 z-0 cursor-pointer rounded-xl hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                />
                <div className="pointer-events-none relative flex items-start gap-3 p-4 pr-20">
                  <BankLogo name={institution.name} alias={institution.alias} size="sm" />
                  <div className="min-w-0 flex-1">
                    <h4 className="truncate text-base font-bold text-foreground">
                      {institution.alias || institution.name}
                    </h4>
                    {institution.alias && (
                      <p className="truncate text-xs text-muted-foreground">{institution.name}</p>
                    )}
                    <p className="mt-2 text-xs font-semibold text-muted-foreground">
                      {count} {count === 1 ? 'cuenta' : 'cuentas'} · {cardCount}{' '}
                      {cardCount === 1 ? 'tarjeta' : 'tarjetas'}
                    </p>
                  </div>
                </div>
                <div className="absolute right-3 top-3 z-10 flex items-center gap-1">
                  <InstitutionHelp institutionId={institution.id} />
                  <OverflowActions
                    onEdit={() => onEdit(institution)}
                    onArchive={() => onArchive(institution)}
                  />
                </div>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}

function OverflowActions({ onEdit, onArchive }: { onEdit: () => void; onArchive: () => void }) {
  const detailsRef = useRef<HTMLDetailsElement>(null);
  function select(action: () => void) {
    if (detailsRef.current) detailsRef.current.open = false;
    action();
  }
  return (
    <details ref={detailsRef} className="relative">
      <summary
        aria-label="Más acciones"
        aria-haspopup="menu"
        className="grid h-8 w-8 cursor-pointer list-none place-items-center rounded-lg text-lg font-bold leading-none text-muted-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        ···
      </summary>
      <div className="absolute right-0 top-full z-50 mt-1 w-36 rounded-xl border bg-popover p-1.5 text-popover-foreground shadow-lg">
        <MenuButton onClick={() => select(onEdit)}>Editar</MenuButton>
        <MenuButton className="block w-full rounded-lg px-3 py-2 text-left text-sm font-semibold text-destructive hover:bg-destructive/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" onClick={() => select(onArchive)}>
          Archivar
        </MenuButton>
      </div>
    </details>
  );
}

function OpeningPositionHelp({ accountId }: { accountId: number }) {
  return (
    <ContextHelp
      id={`opening-position-help-${accountId}`}
      label="¿Qué es el punto de partida?"
      description="Es el dinero que había en la cuenta en esa fecha, antes de comenzar a registrar movimientos. Sirve como base y no cuenta como ingreso."
    />
  );
}

function InstitutionHelp({ institutionId }: { institutionId: number }) {
  return (
    <ContextHelp
      id={`institution-help-${institutionId}`}
      label="¿Qué es una institución?"
      description="Es el banco o emisor que agrupa tus cuentas. Solo guardamos su nombre y alias; nunca credenciales bancarias."
    />
  );
}

function ContextHelp({
  id,
  label,
  description,
}: {
  id: string;
  label: string;
  description: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <span
      className="relative z-40 inline-flex"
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
        onClick={() => setOpen(true)}
        className="inline-flex h-4 w-4 items-center justify-center rounded-full border border-muted-foreground/40 text-[10px] font-bold normal-case leading-none text-muted-foreground transition-colors hover:border-primary hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        ?
      </button>
      <span
        id={id}
        role="tooltip"
        className={`pointer-events-none absolute bottom-full left-1/2 z-[100] mb-2 w-64 -translate-x-1/2 rounded-lg border bg-popover px-3 py-2 text-left text-xs font-normal normal-case leading-relaxed tracking-normal text-popover-foreground shadow-xl transition-all ${
          open ? 'visible translate-y-0 opacity-100' : 'invisible translate-y-1 opacity-0'
        }`}
      >
        {description}
      </span>
    </span>
  );
}

function ArchivedAccounts({
  accounts,
  institutions,
  restoringKey,
  onRestore,
}: {
  accounts: FinancialAccount[];
  institutions: Map<number, FinancialInstitution>;
  restoringKey: string | null;
  onRestore: (id: number) => void;
}) {
  return (
    <ArchivedSection title="Cuentas archivadas">
      {accounts.map((account) => {
        const institution =
          account.institution_id === null ? null : institutions.get(account.institution_id);
        return (
          <ArchivedRow
            key={account.id}
            name={account.name}
            detail={`${KIND_LABELS[account.kind]} · ${institution?.name || 'Sin institución'}`}
            restoring={restoringKey === `account-${account.id}`}
            onRestore={() => onRestore(account.id)}
          />
        );
      })}
    </ArchivedSection>
  );
}

function ArchivedInstitutions({
  institutions,
  restoringKey,
  onRestore,
}: {
  institutions: FinancialInstitution[];
  restoringKey: string | null;
  onRestore: (id: number) => void;
}) {
  return (
    <ArchivedSection title="Bancos y emisores archivados">
      {institutions.map((institution) => (
        <ArchivedRow
          key={institution.id}
          name={institution.name}
          detail={institution.alias || 'Sin alias'}
          restoring={restoringKey === `institution-${institution.id}`}
          onRestore={() => onRestore(institution.id)}
        />
      ))}
    </ArchivedSection>
  );
}

function ArchivedSection({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <Card className="p-4 opacity-80 lg:p-5">
      <h3 className="text-sm font-bold text-muted-foreground">{title}</h3>
      <p className="mt-1 text-xs text-muted-foreground">
        Inactivos, pero conservan identidad y referencias históricas.
      </p>
      <div className="mt-3 flex flex-col gap-2">{children}</div>
    </Card>
  );
}

function ArchivedRow({
  name,
  detail,
  restoring,
  onRestore,
}: {
  name: string;
  detail: string;
  restoring: boolean;
  onRestore: () => void;
}) {
  return (
    <div className="flex items-center gap-3 rounded-lg border border-dashed p-3">
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-bold text-muted-foreground line-through">{name}</p>
        <p className="text-xs text-muted-foreground">{detail}</p>
      </div>
      <ActionButton disabled={restoring} onClick={onRestore} className="h-8 px-3 text-xs">
        {restoring ? 'Restaurando…' : 'Restaurar'}
      </ActionButton>
    </div>
  );
}

function ArchiveConfirmation({
  target,
  submitting,
  onCancel,
  onConfirm,
}: {
  target: NonNullable<ArchiveTarget>;
  submitting: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const confirmRef = useRef<HTMLButtonElement>(null);
  useEffect(() => confirmRef.current?.focus(), []);
  return (
    <div
      role="alertdialog"
      aria-labelledby="archive-title"
      aria-describedby="archive-description"
      className="rounded-lg border border-amber-300 bg-amber-50 p-4 dark:border-amber-800 dark:bg-amber-950/25"
      onKeyDown={(event) => event.key === 'Escape' && onCancel()}
    >
      <h3 id="archive-title" className="text-sm font-bold text-foreground">
        ¿Archivar {target.name}?
      </h3>
      <p id="archive-description" className="mt-1 text-xs text-muted-foreground">
        Dejará de estar disponible para nuevas operaciones, pero conservará su identidad e
        historial. Podrás restaurarlo posteriormente.
      </p>
      <div className="mt-3 flex gap-2">
        <button
          ref={confirmRef}
          type="button"
          disabled={submitting}
          onClick={onConfirm}
          className="h-8 rounded-lg bg-destructive px-3 text-xs font-bold text-white hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {submitting ? 'Archivando…' : 'Confirmar archivo'}
        </button>
        <ActionButton disabled={submitting} onClick={onCancel} className="h-8 px-3 text-xs">
          Cancelar
        </ActionButton>
      </div>
    </div>
  );
}

function EmptyState({
  title,
  description,
  action,
  onAction,
}: {
  title: string;
  description: string;
  action: string;
  onAction: () => void;
}) {
  return (
    <div className="mt-4 rounded-lg border border-dashed p-8 text-center">
      <h4 className="text-sm font-bold text-foreground">{title}</h4>
      <p className="mx-auto mt-1 max-w-md text-xs text-muted-foreground">{description}</p>
      <ActionButton primary onClick={onAction} className="mt-4">
        {action}
      </ActionButton>
    </div>
  );
}

function BankLogo({
  name,
  alias,
  size = 'md',
}: {
  name: string;
  alias?: string | null;
  size?: 'sm' | 'md';
}) {
  const brand = detectBankBrand(name, alias ?? '');
  const logo = BANK_LOGOS[brand];
  const [failedLogoSrc, setFailedLogoSrc] = useState<string | null>(null);
  const sizeClass = size === 'sm' ? 'h-9 w-14 rounded-lg' : 'h-14 w-20 rounded-xl';
  if (logo && failedLogoSrc !== logo.src) {
    return (
      <span
        className={`${sizeClass} flex shrink-0 items-center justify-center border border-slate-200 bg-white p-1.5 shadow-sm`}
      >
        <img
          src={logo.src}
          alt={logo.alt}
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          onError={() => setFailedLogoSrc(logo.src)}
          className="max-h-full max-w-full object-contain"
        />
      </span>
    );
  }
  return (
    <span
      role="img"
      aria-label={`Identificador de ${name}`}
      className={`${sizeClass} flex shrink-0 items-center justify-center bg-slate-800 font-black text-white`}
    >
      {institutionInitials(name)}
    </span>
  );
}

function ProductIcon({ kind, compact = false }: { kind: FinancialAccountKind; compact?: boolean }) {
  const icon =
    kind === 'cash' ? (
      <WalletIcon className="h-5 w-5" />
    ) : kind === 'digital_wallet' ? (
      <LayersIcon className="h-5 w-5" />
    ) : (
      <BuildingIcon className="h-5 w-5" />
    );
  return (
    <span
      className={`flex shrink-0 items-center justify-center rounded-lg bg-teal-50 text-primary dark:bg-teal-950/40 ${
        compact ? 'h-8 w-8' : 'h-10 w-10'
      }`}
    >
      {icon}
    </span>
  );
}

type IconProps = React.SVGProps<SVGSVGElement>;

function BuildingIcon(props: IconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" {...props}>
      <path d="M3 21h18M5 21V9l7-5 7 5v12M9 13h1M14 13h1M9 17h1M14 17h1" />
    </svg>
  );
}

function WalletIcon(props: IconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" {...props}>
      <path d="M4 7.5A2.5 2.5 0 0 1 6.5 5H19a1 1 0 0 1 1 1v13H6.5A2.5 2.5 0 0 1 4 16.5v-9Z" />
      <path d="M4 8h14M16 12h4v4h-4a2 2 0 1 1 0-4Z" />
    </svg>
  );
}

function LayersIcon(props: IconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" {...props}>
      <path d="m12 3 9 5-9 5-9-5 9-5Z" />
      <path d="m3 12 9 5 9-5M3 16l9 5 9-5" />
    </svg>
  );
}

function CreditCardIcon(props: IconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" {...props}>
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <path d="M3 10h18M7 15h3" />
    </svg>
  );
}

function PlusIcon(props: IconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" {...props}>
      <path d="M12 5v14M5 12h14" />
    </svg>
  );
}

function ActionButton({
  primary = false,
  className = '',
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { primary?: boolean }) {
  return (
    <button
      type="button"
      className={`inline-flex h-9 items-center justify-center gap-2 rounded-lg px-4 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50 ${
        primary
          ? 'bg-primary font-bold text-primary-foreground hover:bg-primary/90'
          : 'border text-foreground hover:bg-muted'
      } ${className}`}
      {...props}
    />
  );
}
