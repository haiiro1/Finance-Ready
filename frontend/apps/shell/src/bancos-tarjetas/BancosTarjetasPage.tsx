import { usePageTitle } from '../seo/usePageTitle';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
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
  listAllAccounts,
  listAllInstitutions,
  restoreAccount,
  restoreInstitution,
  updateAccount,
  updateInstitution,
} from '../banks/banksApi';
import { BankLogo } from '../banks/BankLogo';
import { CardsPanel } from '../cards/CardsPanel';
import type { CardsView } from '../cards/CardsPanel';
import { DialogShell } from '../shell/DialogShell';
import { DisclosureIcon } from '../shell/DisclosureIcon';
import { Mascot } from '../shell/Mascot';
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
import { AddProductDialog, ProductChoices } from './AddProductDialog';
import type { AddedProduct, AddStep } from './AddProductDialog';
import { mascotLine, totalsLine, totalsByCurrency } from './summary';

type FormMode = 'closed' | 'edit';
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
  checking: 'Cuenta corriente o vista',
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
  openingOn: '',
  submitting: false,
  fieldError: null,
};

function validateAmount(amount: string, currency: CurrencyCode): string | null {
  return canonicalMoney(amount, currency, true).error;
}

function mutationMessage(error: BanksApiError): string {
  if (error.code === 'institution_name_conflict') {
    return 'Ya tienes un banco con ese nombre.';
  }
  if (error.code === 'account_name_conflict') return 'Ya existe una cuenta con ese nombre.';
  if (error.code === 'institution_has_active_accounts') {
    return 'Archiva primero las cuentas de este banco.';
  }
  if (error.code === 'institution_has_active_cards') {
    return 'Archiva primero las tarjetas de este banco.';
  }
  if (error.code === 'institution_has_active_loans') {
    return 'Este banco tiene préstamos activos. Termínalos o archívalos antes.';
  }
  if (error.code === 'institution_archived') {
    return 'Ese banco está archivado. Restáuralo antes de continuar.';
  }
  return error.message;
}

export function BancosTarjetasPage() {
  usePageTitle('Cuentas y tarjetas', { noindex: true });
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
  // Guided setup from the welcome guide (?configurar=cuenta|tarjeta|movimiento).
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
  // Inicio links here with ?agregar=1 to open the add dialog; the parameter leaves the URL at once.
  const addRequested = useRef(searchParams.has('agregar'));
  useEffect(() => {
    if (!searchParams.has('agregar')) return;
    setSearchParams(
      (current) => {
        current.delete('agregar');
        return current;
      },
      { replace: true },
    );
  }, [searchParams, setSearchParams]);
  const [phase, setPhase] = useState<LoadPhase>('loading');
  const [accounts, setAccounts] = useState<FinancialAccount[]>([]);
  const [institutions, setInstitutions] = useState<FinancialInstitution[]>([]);
  const [positions, setPositions] = useState<Record<number, string | 'error'>>({});
  // Bank whose "Editar" is open; 'cash' is the group without a bank.
  const [openGroup, setOpenGroup] = useState<number | 'cash' | null>(null);
  const [adding, setAdding] = useState<{ step: AddStep; institutionId: number | null } | null>(
    null,
  );
  const [cardsRefreshId, setCardsRefreshId] = useState(0);
  const [balancesId, setBalancesId] = useState(0);
  const refreshBalances = useCallback(() => setBalancesId((current) => current + 1), []);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [mutationError, setMutationError] = useState<string | null>(null);
  const showCardNotice = useCallback((notice: { text: string; error: boolean } | null) => {
    setSuccessMessage(notice && !notice.error ? notice.text : null);
    setMutationError(notice?.error ? notice.text : null);
  }, []);
  const [institutionForm, setInstitutionForm] =
    useState<InstitutionFormState>(EMPTY_INSTITUTION_FORM);
  const [accountForm, setAccountForm] = useState<AccountFormState>(EMPTY_ACCOUNT_FORM);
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
        if (requested === 'cuenta') setAdding({ step: 'account', institutionId: null });
        else if (requested === 'tarjeta') setAdding({ step: 'card', institutionId: null });
        else if (addRequested.current) setAdding({ step: 'choose', institutionId: null });
        addRequested.current = false;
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
  // Card payments move account balances, so `balancesId` asks for them again.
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
  }, [token, logout, activeAccounts, balancesId]);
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

  function openAdd(step: AddStep = 'choose', institutionId: number | null = null) {
    resetTransientState();
    setAdding({ step, institutionId });
  }

  async function handleAdded(product: AddedProduct) {
    setAdding(null);
    setSuccessMessage(product.kind === 'card' ? 'Tarjeta guardada.' : 'Cuenta guardada.');
    if (product.kind === 'card') {
      setCardsRefreshId((current) => current + 1);
      if (setupStep === 'tarjeta') goToSetupStep('movimiento');
    }
    // A new card can bring a new bank with it, so banks reload in both cases.
    await reload(false);
    if (product.kind === 'account' && setupStep === 'cuenta') {
      goToSetupStep('tarjeta');
      setAdding({ step: 'card', institutionId: product.institutionId });
    }
  }

  function closeAdd(changed: boolean) {
    setAdding(null);
    if (!changed) return;
    setCardsRefreshId((current) => current + 1);
    void reload(false);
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

  function runSetupStep(step: SetupStep) {
    if (step === 'cuenta') openAdd('account');
    else if (step === 'tarjeta') openAdd('card');
    else navigate('/finanzas?registrar=1');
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
      if (institutionForm.id !== null) {
        await updateInstitution(token, institutionForm.id, payload);
        setSuccessMessage('Banco actualizado.');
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
      fieldError = 'Elige el banco de esta cuenta.';
    }
    if (!fieldError && !accountForm.openingOn) fieldError = 'Elige la fecha de ese monto.';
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
      if (accountForm.id !== null) {
        await updateAccount(token, accountForm.id, payload);
        setSuccessMessage('Cuenta actualizada.');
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
        setSuccessMessage('Cuenta archivada. Puedes restaurarla abajo cuando quieras.');
      } else {
        await archiveInstitution(token, archiveTarget.id);
        setSuccessMessage('Banco archivado. Puedes restaurarlo abajo cuando quieras.');
      }
      setArchiveTarget(null);
      await reload(false);
    } catch (error) {
      const apiError = error as BanksApiError;
      if (apiError.status === 401) return logout();
      if (apiError.status === 404) {
        setArchiveTarget(null);
        setSuccessMessage('Eso ya estaba archivado. Actualizamos la lista.');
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
        setSuccessMessage('Banco restaurado.');
      }
      await reload(false);
    } catch (error) {
      const apiError = error as BanksApiError;
      if (apiError.status === 401) return logout();
      if (apiError.status === 404) {
        setSuccessMessage('Eso ya no está disponible. Actualizamos la lista.');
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

  const renderPage = (view: CardsView) => {
    const cards = view.cards.filter((card) => card.archived_at === null);
    const archivedCards = view.cards.filter((card) => card.archived_at !== null);
    const cashAccounts = activeAccounts.filter((account) => account.institution_id === null);
    const emptyCashAccount =
      activeAccounts.find((account) => {
        const position = positions[account.id];
        return (
          account.kind === 'cash' &&
          Number(account.opening_amount) === 0 &&
          position !== undefined &&
          position !== 'error' &&
          Number(position) === 0
        );
      }) ?? null;
    // Every user starts with an empty cash account, so that alone still counts as nothing added.
    const isEmpty =
      activeAccounts.every((account) => account === emptyCashAccount) &&
      activeInstitutions.length === 0 &&
      cards.length === 0 &&
      view.phase === 'loaded';
    const totals = totalsByCurrency(activeAccounts, positions, view.owed);
    const cardsMessage =
      view.phase === 'loading' ? (
        <p role="status" className="text-muted-foreground">
          Cargando tus tarjetas…
        </p>
      ) : view.phase === 'error' ? (
        <p role="alert" className="flex flex-wrap items-center gap-3 text-foreground">
          No pudimos cargar tus tarjetas.
          <ActionButton onClick={view.onRetry}>Reintentar</ActionButton>
        </p>
      ) : null;
    const renderAccount = (account: FinancialAccount) => (
      <AccountRow
        key={account.id}
        account={account}
        position={positions[account.id]}
        debitCards={cards.filter((card) => card.linked_account_id === account.id)}
        onRetry={() => retryPosition(account.id)}
      />
    );
    const editing =
      openGroup === 'cash'
        ? {
            institution: null,
            name: cashGroupName(cashAccounts),
            accounts: cashAccounts,
            cards: [],
          }
        : (() => {
            const institution = activeInstitutions.find((item) => item.id === openGroup);
            return institution
              ? {
                  institution,
                  name: institution.alias || institution.name,
                  accounts: activeAccounts.filter((item) => item.institution_id === institution.id),
                  cards: cards.filter((item) => item.institution_id === institution.id),
                }
              : null;
          })();
    const closeGroupAnd = (action: () => void) => () => {
      setOpenGroup(null);
      action();
    };
    return (
      <div className="mx-auto flex w-full max-w-260 flex-col gap-6 lg:gap-8">
        <header className="flex flex-wrap items-center gap-x-6 gap-y-4">
          <div className="min-w-0 flex-1 basis-80">
            <h1 className="text-3xl font-semibold tracking-tight text-foreground lg:text-4xl">
              Cuentas y tarjetas
            </h1>
            <p className="mt-2 text-[17px] text-muted-foreground">
              {isEmpty
                ? 'Aquí verás cuánto tienes y cuánto debes.'
                : totalsLine(totals, view.phase === 'loading')}
            </p>
          </div>
          <Mascot
            text={
              isEmpty
                ? 'Parte por la cuenta que más usas.'
                : mascotLine(totals, view.nextBill, view.today, view.phase === 'loaded')
            }
          />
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

        {isEmpty ? (
          <ProductChoices onChoose={openAdd} />
        ) : (
          <>
            <div className="flex flex-wrap gap-3">
              <ActionButton
                primary
                disabled={isSubmitting}
                onClick={() => openAdd()}
                className="h-12 px-6"
              >
                Agregar cuenta o tarjeta
              </ActionButton>
              {activeAccounts.length > 1 && (
                <ActionButton
                  disabled={isSubmitting}
                  onClick={() => navigate('/finanzas?registrar=transferencia')}
                  className="h-12 px-6"
                >
                  Mover plata entre cuentas
                </ActionButton>
              )}
            </div>

            {activeInstitutions.map((institution) => {
              const bankAccounts = activeAccounts.filter(
                (account) => account.institution_id === institution.id,
              );
              // Debit cards show on the account they use, not as another product.
              const bankCards = cards.filter(
                (card) =>
                  card.institution_id === institution.id &&
                  !bankAccounts.some((account) => account.id === card.linked_account_id),
              );
              const name = institution.alias || institution.name;
              return (
                <ProductGroup
                  key={institution.id}
                  name={name}
                  logo={<BankLogo name={institution.name} className="h-10 w-10" />}
                  onEdit={() => {
                    resetTransientState();
                    setOpenGroup(institution.id);
                  }}
                >
                  {bankAccounts.map(renderAccount)}
                  {bankCards.map(view.renderCard)}
                  {bankAccounts.length + bankCards.length === 0 && view.phase === 'loaded' && (
                    <li className="flex flex-wrap items-center justify-between gap-3 py-4 text-muted-foreground">
                      Todavía no tiene cuentas ni tarjetas.
                      <ActionButton onClick={() => openAdd('account', institution.id)}>
                        Agregar una
                      </ActionButton>
                    </li>
                  )}
                </ProductGroup>
              );
            })}

            {cashAccounts.length > 0 && (
              <ProductGroup
                name={cashGroupName(cashAccounts)}
                logo={
                  <span className="grid h-10 w-10 shrink-0 place-items-center text-primary dark:text-teal-300">
                    <WalletIcon className="h-7 w-7" aria-hidden="true" />
                  </span>
                }
                onEdit={() => {
                  resetTransientState();
                  setOpenGroup('cash');
                }}
              >
                {cashAccounts.map(renderAccount)}
              </ProductGroup>
            )}
            {cardsMessage}
          </>
        )}

        {archivedAccounts.length + archivedInstitutions.length + archivedCards.length > 0 && (
          <Archived>
            {archivedInstitutions.map((institution) => (
              <ArchivedRow
                key={`bank-${institution.id}`}
                name={institution.alias || institution.name}
                detail="Banco"
                restoring={restoringKey === `institution-${institution.id}`}
                onRestore={() => void handleRestore('institution', institution.id)}
              />
            ))}
            {archivedAccounts.map((account) => (
              <ArchivedRow
                key={`account-${account.id}`}
                name={account.name}
                detail={
                  account.institution_id === null
                    ? KIND_LABELS[account.kind]
                    : `Cuenta de ${institutionById.get(account.institution_id)?.name ?? 'un banco'}`
                }
                restoring={restoringKey === `account-${account.id}`}
                onRestore={() => void handleRestore('account', account.id)}
              />
            ))}
            {archivedCards.map((card) => (
              <ArchivedRow
                key={`card-${card.id}`}
                name={card.alias}
                detail={`Tarjeta de ${institutionById.get(card.institution_id)?.name ?? 'un banco'}`}
                restoring={view.restoringId === card.id}
                onRestore={() => {
                  resetTransientState();
                  view.onRestore(card);
                }}
              />
            ))}
          </Archived>
        )}

        {adding && token && (
          <AddProductDialog
            token={token}
            initialStep={adding.step}
            initialInstitutionId={adding.institutionId}
            institutions={institutions}
            accounts={accounts}
            cards={view.cards}
            emptyCashAccount={emptyCashAccount}
            onUnauthorized={logout}
            onClose={closeAdd}
            onSaved={(product) => void handleAdded(product)}
          />
        )}

        {editing && (
          <DialogShell
            title={editing.name}
            description="Corrige lo que cambió o archiva lo que ya no usas. Nada se borra."
            onClose={() => setOpenGroup(null)}
            wide
          >
            <ul className="divide-y">
              {editing.accounts.map((account) => (
                <EditRow
                  key={`account-${account.id}`}
                  name={account.name}
                  onEdit={closeGroupAnd(() => openEditAccount(account))}
                  onArchive={closeGroupAnd(() =>
                    setArchiveTarget({ resource: 'account', id: account.id, name: account.name }),
                  )}
                />
              ))}
              {editing.cards.map((card) => (
                <EditRow
                  key={`card-${card.id}`}
                  name={
                    card.last_four ? `${card.alias} terminada en ${card.last_four}` : card.alias
                  }
                  onManage={
                    card.type === 'debit' ? undefined : closeGroupAnd(() => view.onManage(card))
                  }
                  manageLabel={card.type === 'credit' ? 'Cupo y fechas' : 'Monedas'}
                  onEdit={closeGroupAnd(() => view.onEdit(card))}
                  onArchive={closeGroupAnd(() => view.onArchive(card))}
                />
              ))}
            </ul>
            {editing.institution && (
              <div className="mt-4 flex flex-wrap gap-2 border-t pt-5">
                <ActionButton
                  onClick={closeGroupAnd(() => openEditInstitution(editing.institution!))}
                >
                  Cambiar nombre del banco
                </ActionButton>
                {editing.accounts.length + editing.cards.length === 0 && (
                  <ActionButton
                    onClick={closeGroupAnd(() =>
                      setArchiveTarget({
                        resource: 'institution',
                        id: editing.institution!.id,
                        name: editing.name,
                      }),
                    )}
                  >
                    Archivar banco
                  </ActionButton>
                )}
              </div>
            )}
          </DialogShell>
        )}
      </div>
    );
  };

  return (
    <>
      {token && (
        <CardsPanel
          token={token}
          logout={logout}
          institutions={institutions}
          accounts={accounts}
          refreshId={cardsRefreshId}
          onNotice={showCardNotice}
          onBalancesChange={refreshBalances}
          payCurrency={searchParams.get('pagar')}
          onPayRequestHandled={clearPayRequest}
        >
          {renderPage}
        </CardsPanel>
      )}

      {accountForm.mode !== 'closed' && (
        <DialogShell
          title="Editar cuenta"
          description="Los movimientos que ya anotaste no cambian."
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
          title="Cambiar nombre del banco"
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

      {archiveTarget && (
        <ArchiveConfirmation
          target={archiveTarget}
          submitting={archiving}
          error={mutationError}
          onCancel={cancelArchive}
          onConfirm={() => void confirmArchive()}
        />
      )}
    </>
  );
}

function cashGroupName(accounts: FinancialAccount[]): string {
  const cash = accounts.some((account) => account.kind === 'cash');
  const wallets = accounts.some((account) => account.kind !== 'cash');
  return cash && wallets ? 'Efectivo y billeteras' : wallets ? 'Billeteras' : 'Efectivo';
}

function ProductGroup({
  name,
  logo,
  onEdit,
  children,
}: {
  name: string;
  logo: ReactNode;
  onEdit: () => void;
  children: ReactNode;
}) {
  return (
    <section aria-label={name} className="rounded-2xl bg-card px-5 pb-1 pt-4 sm:px-8 sm:pt-5">
      <div className="flex items-center gap-3 pb-3">
        {logo}
        <h2 className="min-w-0 flex-1 truncate text-xl font-semibold text-card-foreground">
          {name}
        </h2>
        <button
          type="button"
          onClick={onEdit}
          aria-label={`Editar ${name}`}
          className="-mr-3 h-11 rounded-lg px-3 text-[15px] font-semibold text-primary hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:text-teal-300"
        >
          Editar
        </button>
      </div>
      <ul className="divide-y border-t">{children}</ul>
    </section>
  );
}

function AccountRow({
  account,
  position,
  debitCards,
  onRetry,
}: {
  account: FinancialAccount;
  position: string | 'error' | undefined;
  debitCards: FinancialCard[];
  onRetry: () => void;
}) {
  const debitCard = debitCards[0];
  const detail = debitCard
    ? debitCards.length > 1
      ? `Con ${debitCards.length} tarjetas de débito`
      : `Con tarjeta de débito${debitCard.last_four ? ` terminada en ${debitCard.last_four}` : ''}`
    : account.kind === 'savings' && !/ahorro/i.test(account.name)
      ? KIND_LABELS.savings
      : account.kind === 'digital_wallet' && !/billetera/i.test(account.name)
        ? KIND_LABELS.digital_wallet
        : null;
  return (
    <li className="flex flex-wrap items-center gap-x-5 gap-y-1 py-4">
      <div className="min-w-0 flex-1 basis-40">
        <p className="font-semibold text-foreground sm:text-[17px]">{account.name}</p>
        {detail && <p className="mt-0.5 text-[15px] text-muted-foreground">{detail}</p>}
      </div>
      {position === undefined ? (
        <p role="status" className="text-muted-foreground">
          Sumando…
        </p>
      ) : position === 'error' ? (
        <p className="text-muted-foreground">
          No pudimos sumar tu saldo.{' '}
          <button
            type="button"
            onClick={onRetry}
            aria-label={`Reintentar saldo de ${account.name}`}
            className="min-h-11 rounded font-semibold text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:text-teal-300"
          >
            Reintentar
          </button>
        </p>
      ) : (
        <p className="whitespace-nowrap text-lg font-semibold tabular-nums text-foreground">
          {formatMoney(position, account.currency)}
        </p>
      )}
    </li>
  );
}

function EditRow({
  name,
  manageLabel,
  onManage,
  onEdit,
  onArchive,
}: {
  name: string;
  manageLabel?: string;
  onManage?: () => void;
  onEdit: () => void;
  onArchive: () => void;
}) {
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3 first:pt-0">
      <p className="min-w-0 flex-1 basis-40 font-semibold text-foreground">{name}</p>
      <div className="flex flex-wrap gap-2">
        {onManage && <ActionButton onClick={onManage}>{manageLabel}</ActionButton>}
        <ActionButton onClick={onEdit} aria-label={`Editar ${name}`}>
          Editar
        </ActionButton>
        <ActionButton onClick={onArchive} aria-label={`Archivar ${name}`}>
          Archivar
        </ActionButton>
      </div>
    </li>
  );
}

function LoadingState() {
  return (
    <Card className="flex min-h-56 items-center justify-center p-6">
      <p className="text-sm text-muted-foreground" role="status" aria-live="polite">
        Cargando tus cuentas y tarjetas…
      </p>
    </Card>
  );
}

function LoadError({ message, onRetry }: { message: string | null; onRetry: () => void }) {
  return (
    <Card className="p-5">
      <h2 className="text-xl font-semibold text-foreground">No pudimos cargar tus cuentas</h2>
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
          submitLabel="Guardar cambios"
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
          label={institutionRequired ? 'Banco' : 'Banco (opcional)'}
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
              {institutionDisabled ? 'El efectivo no lleva banco' : 'Sin banco'}
            </option>
            {institutions.map((institution) => (
              <option key={institution.id} value={institution.id}>
                {institution.alias || institution.name}
              </option>
            ))}
          </select>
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
          submitLabel="Guardar cambios"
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

function Archived({ children }: { children: ReactNode }) {
  return (
    <details className="group rounded-2xl bg-card">
      <summary className="flex h-14 cursor-pointer items-center rounded-2xl px-5 font-semibold text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:px-8">
        Lo que archivaste
        <DisclosureIcon />
      </summary>
      <ul className="divide-y border-t px-5 sm:px-8">{children}</ul>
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
    <li className="flex items-center gap-3 py-3">
      <div className="min-w-0 flex-1">
        <p className="truncate font-semibold text-foreground">{name}</p>
        <p className="text-sm text-muted-foreground">{detail}</p>
      </div>
      <ActionButton disabled={restoring} onClick={onRestore} aria-label={`Restaurar ${name}`}>
        {restoring ? 'Restaurando…' : 'Restaurar'}
      </ActionButton>
    </li>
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
      description="No podrás usarlo en movimientos nuevos. Su historial se conserva y puedes restaurarlo cuando quieras."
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

function ActionButton({
  primary = false,
  className = '',
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { primary?: boolean }) {
  return (
    <button
      type="button"
      className={`inline-flex h-11 items-center justify-center gap-2 rounded-[10px] px-4 font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50 ${
        primary
          ? 'bg-primary text-primary-foreground hover:bg-primary/90'
          : 'border border-input bg-card text-foreground hover:bg-muted'
      } ${className}`}
      {...props}
    />
  );
}
