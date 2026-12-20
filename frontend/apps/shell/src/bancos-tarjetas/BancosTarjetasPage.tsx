import { usePageTitle } from '../seo/usePageTitle';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  CurrencyCode,
  FinancialAccount,
  FinancialAccountKind,
  FinancialCard,
  FinancialInstitution,
} from '@finance-ready/shared-types';
import { Card } from '@finance-ready/ui-kit';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '../auth/useAuth';
import type { BanksApiError } from '../banks/banksApi';
import {
  getAccountPosition,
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
import { sumAmounts } from '../cards/cardReadings';
import { DialogShell } from '../shell/DialogShell';
import { SetupSteps } from '../onboarding/SetupSteps';
import { nextSetupStep, parseSetupStep } from '../onboarding/setupSteps';
import type { SetupStep } from '../onboarding/setupSteps';
import {
  canonicalMoney,
  formatCanonicalMoneyInput,
  formatMoney,
  formatMoneyInput,
  normalizeMoneyInput,
  reformatMoneyInput,
} from '../transactions/money';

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

const KIND_LABELS: Record<FinancialAccountKind, string> = {
  cash: 'Efectivo',
  checking: 'Cuenta corriente',
  savings: 'Cuenta de ahorro',
  digital_wallet: 'Billetera digital',
};

const KIND_DESCRIPTIONS: Record<FinancialAccountKind, string> = {
  cash: 'Dinero físico que mantienes fuera de un banco.',
  checking: 'Para pagos cotidianos, transferencias y débitos.',
  savings: 'Para mantener dinero separado y cumplir metas de ahorro.',
  digital_wallet: 'Saldo guardado en una aplicación o servicio digital.',
};

const CURRENCIES: CurrencyCode[] = ['CLP', 'USD', 'EUR'];

const CURRENCY_NAMES: Record<CurrencyCode, string> = {
  CLP: 'en pesos',
  USD: 'en dólares',
  EUR: 'en euros',
};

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
  if (error.code === 'institution_has_active_cards') {
    return 'Archiva primero las tarjetas activas de este banco.';
  }
  if (error.code === 'institution_has_active_loans') {
    return 'Este banco tiene préstamos activos. Termínalos o archívalos antes.';
  }
  if (error.code === 'institution_archived') {
    return 'La institución está archivada. Restáurala antes de continuar.';
  }
  return error.message;
}

export function BancosTarjetasPage() {
  usePageTitle('Bancos y tarjetas', { noindex: true });
  const { token, logout } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const clearPayRequest = useCallback(
    () =>
      setSearchParams(
        (current) => {
          current.delete('pagar');
          return current;
        },
        { replace: true },
      ),
    [setSearchParams],
  );
  const navigate = useNavigate();
  // Guided setup from the welcome guide (?configurar=banco|cuenta|tarjeta|movimiento).
  const setupStep = parseSetupStep(searchParams.get('configurar'));
  const goToSetupStep = useCallback(
    (step: SetupStep | null) =>
      setSearchParams(
        (current) => {
          if (step) current.set('configurar', step);
          else current.delete('configurar');
          return current;
        },
        { replace: true },
      ),
    [setSearchParams],
  );
  // The form of the step the page opens with appears once the first load ends.
  const initialSetupStep = useRef(setupStep);
  const [phase, setPhase] = useState<LoadPhase>('loading');
  const [accounts, setAccounts] = useState<FinancialAccount[]>([]);
  const [institutions, setInstitutions] = useState<FinancialInstitution[]>([]);
  const [cards, setCards] = useState<FinancialCard[]>([]);
  const [positions, setPositions] = useState<Record<number, string | 'error'>>({});
  const [banksOpen, setBanksOpen] = useState(false);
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
  const activeCards = useMemo(() => cards.filter((item) => item.archived_at === null), [cards]);
  const cardsLoaded = useRef(false);
  const handleCardData = useCallback((nextCards: FinancialCard[]) => {
    cardsLoaded.current = true;
    setCards(nextCards);
  }, []);
  // A card created during the card step moves the guided setup on to the first movement.
  const loadedCardCount = useRef<number | null>(null);
  useEffect(() => {
    if (!cardsLoaded.current) return;
    const previous = loadedCardCount.current;
    loadedCardCount.current = activeCards.length;
    if (setupStep === 'tarjeta' && previous !== null && activeCards.length > previous) {
      goToSetupStep('movimiento');
    }
  }, [activeCards.length, setupStep, goToSetupStep]);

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
        const requested = initialSetupStep.current;
        initialSetupStep.current = null;
        // A card needs its issuing bank, so without one the bank form comes first.
        const hasBank = nextInstitutions.some((item) => item.archived_at === null);
        if (requested === 'banco' || (requested === 'tarjeta' && !hasBank)) {
          setInstitutionForm({ ...EMPTY_INSTITUTION_FORM, mode: 'create' });
        } else if (requested === 'cuenta') {
          setAccountForm({ ...EMPTY_ACCOUNT_FORM, mode: 'create', openingOn: localToday() });
        } else if (requested === 'tarjeta') {
          setCardCreateRequestId((current) => current + 1);
        }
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
  // Card payments move account balances, so positions reload whenever card data reloads too.
  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    for (const account of activeAccounts) {
      getAccountPosition(token, account.id).then(
        (result) => {
          if (!cancelled)
            setPositions((current) => ({ ...current, [account.id]: result.position }));
        },
        (error: BanksApiError) => {
          if (cancelled) return;
          if (error.status === 401) return logout();
          setPositions((current) => ({ ...current, [account.id]: 'error' }));
        },
      );
    }
    return () => {
      cancelled = true;
    };
  }, [token, logout, activeAccounts, cards]);
  const retryPosition = (accountId: number) => {
    if (!token) return;
    setPositions((current) => {
      const next = { ...current };
      delete next[accountId];
      return next;
    });
    getAccountPosition(token, accountId).then(
      (result) => setPositions((current) => ({ ...current, [accountId]: result.position })),
      (error: BanksApiError) => {
        if (error.status === 401) return logout();
        setPositions((current) => ({ ...current, [accountId]: 'error' }));
      },
    );
  };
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
  }

  function openCreateCard() {
    resetTransientState();
    setInstitutionForm(EMPTY_INSTITUTION_FORM);
    setAccountForm(EMPTY_ACCOUNT_FORM);
    setCardCreateRequestId((current) => current + 1);
  }

  function runSetupStep(step: SetupStep) {
    if (step === 'banco') openCreateInstitution();
    else if (step === 'cuenta') openCreateAccount();
    else if (step === 'tarjeta') {
      if (activeInstitutions.length === 0) openCreateInstitution();
      else openCreateCard();
    } else {
      navigate('/finanzas?registrar=1');
    }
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
        const created = await createInstitution(token, payload);
        setSuccessMessage('Institución creada correctamente.');
        if (setupStep === 'banco') {
          setInstitutionForm(EMPTY_INSTITUTION_FORM);
          await reload(false);
          goToSetupStep('cuenta');
          setAccountForm({
            ...EMPTY_ACCOUNT_FORM,
            mode: 'create',
            institutionId: String(created.id),
            openingOn: localToday(),
          });
          return;
        }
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
        if (setupStep === 'cuenta') {
          setAccountForm(EMPTY_ACCOUNT_FORM);
          await reload(false);
          goToSetupStep('tarjeta');
          setCardCreateRequestId((current) => current + 1);
          return;
        }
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
  const closeAccountForm = () => setAccountForm(EMPTY_ACCOUNT_FORM);
  const closeInstitutionForm = () => setInstitutionForm(EMPTY_INSTITUTION_FORM);
  const cancelArchive = () => {
    setArchiveTarget(null);
    setMutationError(null);
  };
  return (
    <div className="mx-auto flex w-full max-w-260 flex-col gap-8">
      <header className="flex flex-col items-start justify-between gap-4 sm:flex-row sm:items-center">
        <div className="max-w-2xl">
          <h1 className="text-2xl font-bold tracking-tight text-foreground">Bancos y tarjetas</h1>
          <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
            Cuánto tienes en tus cuentas y cuánto debes en tus tarjetas. Nunca pedimos claves
            bancarias.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <ActionButton
            disabled={isSubmitting}
            onClick={() => {
              resetTransientState();
              setBanksOpen(true);
            }}
          >
            Administrar bancos
          </ActionButton>
          <AddProductMenu
            disabled={isSubmitting}
            canCreateCard={activeInstitutions.length > 0}
            onCreateInstitution={openCreateInstitution}
            onCreateAccount={openCreateAccount}
            onCreateCard={openCreateCard}
          />
        </div>
      </header>

      {setupStep && (
        <SetupSteps
          step={setupStep}
          disabled={isSubmitting}
          onAction={() => runSetupStep(setupStep)}
          onSkip={() => goToSetupStep(nextSetupStep(setupStep))}
          onExit={() => goToSetupStep(null)}
        />
      )}

      {!archiveTarget && <StatusMessages success={successMessage} error={mutationError} />}

      <AccountsSection
        accounts={activeAccounts}
        institutions={institutionById}
        positions={positions}
        onRetryPosition={retryPosition}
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

      {token && (
        <CardsPanel
          token={token}
          logout={logout}
          institutions={institutions}
          accounts={accounts}
          createRequestId={cardCreateRequestId}
          onDataChange={handleCardData}
          payCurrency={searchParams.get('pagar')}
          onPayRequestHandled={clearPayRequest}
        />
      )}

      {accountForm.mode !== 'closed' && (
        <DialogShell
          title={accountForm.mode === 'create' ? 'Agregar cuenta' : 'Editar cuenta'}
          description="Indica dónde guardas tu dinero para ordenar tus movimientos."
          onClose={closeAccountForm}
          closeDisabled={accountForm.submitting}
          wide
        >
          <AccountForm
            form={accountForm}
            institutions={activeInstitutions}
            nameRef={accountNameRef}
            onChange={setAccountForm}
            onCancel={closeAccountForm}
            onSubmit={submitAccount}
          />
        </DialogShell>
      )}

      {institutionForm.mode !== 'closed' && (
        <DialogShell
          title={institutionForm.mode === 'create' ? 'Agregar banco' : 'Editar banco'}
          description="Solo guardamos el nombre y un alias, nunca tus claves."
          onClose={closeInstitutionForm}
          closeDisabled={institutionForm.submitting}
        >
          <InstitutionForm
            form={institutionForm}
            nameRef={institutionNameRef}
            onChange={setInstitutionForm}
            onCancel={closeInstitutionForm}
            onSubmit={submitInstitution}
          />
        </DialogShell>
      )}

      {/* The bank list steps aside while its own edit or archive dialog is open. */}
      {banksOpen && institutionForm.mode === 'closed' && !archiveTarget && (
        <DialogShell
          title="Administrar bancos"
          description="Bancos y emisores donde tienes cuentas o tarjetas."
          onClose={() => setBanksOpen(false)}
          wide
        >
          <div className="flex flex-col gap-4">
            <StatusMessages success={successMessage} error={mutationError} />
            <InstitutionsPanel
              institutions={activeInstitutions}
              accounts={activeAccounts}
              cards={activeCards}
              onCreate={openCreateInstitution}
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
          </div>
        </DialogShell>
      )}

      {archiveTarget && (
        <ArchiveConfirmation
          target={archiveTarget}
          submitting={archiving}
          error={mutationError}
          onCancel={cancelArchive}
          onConfirm={() => void confirmArchive()}
        />
      )}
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
    <>
      <form onSubmit={onSubmit} noValidate className="grid gap-4 md:grid-cols-2">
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
    </>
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
    <>
      <form onSubmit={onSubmit} noValidate className="grid gap-4 md:grid-cols-2">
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
                openingAmount: normalizeMoneyInput(current.openingAmount, current.currency, true),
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
    </>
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

function AccountsSection({
  accounts,
  institutions,
  positions,
  onRetryPosition,
  onCreate,
  onEdit,
  onArchive,
}: {
  accounts: FinancialAccount[];
  institutions: Map<number, FinancialInstitution>;
  positions: Record<number, string | 'error'>;
  onRetryPosition: (accountId: number) => void;
  onCreate: () => void;
  onEdit: (account: FinancialAccount) => void;
  onArchive: (account: FinancialAccount) => void;
}) {
  const currencies = CURRENCIES.filter((currency) =>
    accounts.some((account) => account.currency === currency),
  );
  return (
    <section aria-labelledby="accounts-title" className="flex flex-col gap-3">
      <h2 id="accounts-title" className="text-lg font-bold text-foreground">
        Cuentas
      </h2>
      {accounts.length === 0 ? (
        <EmptyState
          title="Aún no tienes cuentas activas"
          description="Agrega efectivo, una cuenta bancaria o una billetera digital."
          action="Agregar cuenta"
          onAction={onCreate}
        />
      ) : (
        <>
          <ul className="flex flex-wrap gap-x-8 gap-y-2" aria-label="Total por moneda">
            {currencies.map((currency) => {
              const values = accounts
                .filter((account) => account.currency === currency)
                .map((account) => positions[account.id]);
              const total = values.includes('error')
                ? 'No disponible'
                : values.some((value) => value === undefined)
                  ? 'Calculando…'
                  : formatMoney(sumAmounts(values as string[]), currency);
              return (
                <li key={currency} className="text-sm text-muted-foreground">
                  Tienes{' '}
                  <span className="text-2xl font-bold tabular-nums text-foreground">{total}</span>{' '}
                  {CURRENCY_NAMES[currency]}
                </li>
              );
            })}
          </ul>
          <ul className="divide-y rounded-xl border border-border bg-card shadow-sm">
            {accounts.map((account) => {
              const institution =
                account.institution_id === null
                  ? null
                  : (institutions.get(account.institution_id) ?? null);
              const position = positions[account.id];
              return (
                <li key={account.id} className="flex items-center gap-3 px-4 py-3 sm:px-6">
                  {institution ? (
                    <BankLogo name={institution.name} alias={institution.alias} size="sm" />
                  ) : (
                    <ProductIcon kind={account.kind} />
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold text-foreground">{account.name}</p>
                    <p className="truncate text-xs text-muted-foreground">
                      {KIND_LABELS[account.kind]}
                      {institution ? `, ${institution.alias || institution.name}` : ''}
                    </p>
                  </div>
                  <p className="shrink-0 text-right text-sm font-bold tabular-nums text-foreground">
                    {position === undefined ? (
                      <span className="font-normal text-muted-foreground">Calculando…</span>
                    ) : position === 'error' ? (
                      <span className="flex flex-col items-end font-normal text-muted-foreground">
                        No disponible
                        <button
                          type="button"
                          onClick={() => onRetryPosition(account.id)}
                          aria-label={`Reintentar saldo de ${account.name}`}
                          className="min-h-11 text-sm font-semibold text-primary hover:underline sm:min-h-0"
                        >
                          Reintentar
                        </button>
                      </span>
                    ) : (
                      formatMoney(position, account.currency)
                    )}
                  </p>
                  <OverflowActions
                    onEdit={() => onEdit(account)}
                    onArchive={() => onArchive(account)}
                  />
                </li>
              );
            })}
          </ul>
        </>
      )}
    </section>
  );
}

function InstitutionsPanel({
  institutions,
  accounts,
  cards,
  onCreate,
  onEdit,
  onArchive,
}: {
  institutions: FinancialInstitution[];
  accounts: FinancialAccount[];
  cards: FinancialCard[];
  onCreate: () => void;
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
        <div className="grid gap-3 sm:grid-cols-2">
          {institutions.map((institution) => {
            const count = accounts.filter((item) => item.institution_id === institution.id).length;
            const cardCount = cards.filter((item) => item.institution_id === institution.id).length;
            return (
              <article
                key={institution.id}
                className="relative rounded-xl border border-border/80 bg-card focus-within:z-50"
              >
                <div className="relative flex items-start gap-3 p-4 pr-20">
                  <BankLogo name={institution.name} alias={institution.alias} size="sm" />
                  <div className="min-w-0 flex-1">
                    <h4 className="truncate text-base font-bold text-foreground">
                      {institution.alias || institution.name}
                    </h4>
                    {institution.alias && (
                      <p className="truncate text-xs text-muted-foreground">{institution.name}</p>
                    )}
                    <p className="mt-2 text-xs font-semibold text-muted-foreground">
                      {count} {count === 1 ? 'cuenta' : 'cuentas'} y {cardCount}{' '}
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
        <MenuButton
          className="block w-full rounded-lg px-3 py-2 text-left text-sm font-semibold text-destructive hover:bg-destructive/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          onClick={() => select(onArchive)}
        >
          Archivar
        </MenuButton>
      </div>
    </details>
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
            detail={`${KIND_LABELS[account.kind]}, ${institution?.name || 'sin banco'}`}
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
    <details className="rounded-xl border border-border bg-card">
      <summary className="cursor-pointer px-4 py-3 text-sm font-semibold text-muted-foreground sm:px-6">
        {title}
      </summary>
      <div className="flex flex-col gap-2 border-t p-4 sm:px-6">
        <p className="text-xs text-muted-foreground">
          Inactivos, pero conservan identidad y referencias históricas.
        </p>
        {children}
      </div>
    </details>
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
  error,
  onCancel,
  onConfirm,
}: {
  target: NonNullable<ArchiveTarget>;
  submitting: boolean;
  error: string | null;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <DialogShell
      title={`¿Archivar ${target.name}?`}
      description="Dejará de estar disponible para nuevas operaciones, pero conservará su identidad e historial. Podrás restaurarlo después."
      onClose={onCancel}
      closeDisabled={submitting}
    >
      {error && (
        <p
          role="alert"
          className="mb-4 rounded-lg border border-rose-300 bg-rose-50 px-3 py-2 text-sm text-rose-800 dark:border-rose-800 dark:bg-rose-950/30 dark:text-rose-300"
        >
          {error}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <ActionButton disabled={submitting} onClick={onCancel}>
          Cancelar
        </ActionButton>
        <button
          type="button"
          disabled={submitting}
          onClick={onConfirm}
          className="h-10 rounded-lg bg-destructive px-4 text-sm font-bold text-white hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {submitting ? 'Archivando…' : 'Archivar'}
        </button>
      </div>
    </DialogShell>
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
