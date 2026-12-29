import { usePageTitle } from '../seo/usePageTitle';
import { useEffect, useId, useRef, useState } from 'react';
import type { FormEvent, ReactNode, SVGProps } from 'react';
import type {
  CardCurrencyBook,
  CreateFinancialEventRequest,
  CurrencyCode,
  FinancialAccount,
  FinancialCard,
  FinancialCounterparty,
  FinancialCategory,
  FinancialEvent,
  FinancialEventKind,
  FinancialTransactionSummary,
  LoanObligation,
  ManualFinancialEventCreateRequest,
  ManualFinancialEventUpdateRequest,
} from '@finance-ready/shared-types';
import { Card } from '@finance-ready/ui-kit';
import { Link, useSearchParams } from 'react-router-dom';
import { useAuth } from '../auth/useAuth';
import { listAllAccounts } from '../banks/banksApi';
import { listAllCards, listCurrencyBooks } from '../cards/cardsApi';
import { CardPurchaseForm } from '../cards/CardPurchaseForm';
import { isPositiveAmount, sumAmounts } from '../cards/cardReadings';
import type { CreditBookOption } from '../cards/creditBooks';
import { listAllCounterparties, listAllLoans } from '../loans/loansApi';
import { ChoicePills } from '../shell/ChoicePills';
import {
  BUTTON_PRIMARY,
  BUTTON_SECONDARY,
  BUTTON_TEXT,
  INPUT,
  INPUT_AMOUNT,
  PAGE,
} from '../shell/classes';
import { DialogActions, DialogShell } from '../shell/DialogShell';
import { FormField as BaseField } from '../shell/FormField';
import { Mascot } from '../shell/Mascot';
import { ExpenseCategories, MonthlyEvolution } from './AnalysisCards';
import { getFinancialPreferences } from '../settings/settingsApi';
import { listAllCategories } from '../transactions/categoriesApi';
import { NewCategoryInline } from '../transactions/NewCategoryInline';
import { SharedPartFields } from '../transactions/SharedPartFields';
import { clearDraft, readDraft, saveDraft } from '../transactions/drafts';
import {
  EMPTY_SHARED_PART,
  parseSharedPart,
  type SharedPartDraft,
} from '../transactions/sharedPart';
import {
  canonicalMoney,
  formatCanonicalMoneyInput,
  formatMoney,
  formatMoneyInput,
  normalizeMoneyInput,
  reformatMoneyInput,
} from '../transactions/money';
import {
  correctFinancialEvent,
  createManualFinancialEvent,
  getFinancialEvent,
  getFinancialSummary,
  listFinancialEvents,
  reconcileFinancialEvent,
  updateManualFinancialEvent,
  type FinancialEventFilters,
  type FinancialSummaryFilters,
  type TransactionsApiError,
} from '../transactions/transactionsApi';

type References = {
  accounts: FinancialAccount[];
  categories: FinancialCategory[];
  cards: FinancialCard[];
  books: CardCurrencyBook[];
  loans: LoanObligation[];
  people: FinancialCounterparty[];
};

type Filters = {
  from: string;
  to: string;
  kind: '' | FinancialEventKind;
  result: '' | 'income' | 'expense' | 'loans';
  currency: '' | CurrencyCode;
  categoryId: string;
  product: string;
  reconciled: '' | 'true' | 'false';
  /** Text searched in the description. */
  q: string;
};

type NewEntry = 'income' | 'expense' | 'transfer';

type CorrectionAction = 'reverse' | 'refund' | 'adjust';

const EMPTY_REFERENCES: References = {
  accounts: [],
  categories: [],
  cards: [],
  books: [],
  loans: [],
  people: [],
};

const EMPTY_FILTERS: Filters = {
  from: '',
  to: '',
  kind: '',
  result: '',
  currency: '',
  categoryId: '',
  product: '',
  reconciled: '',
  q: '',
};

const KIND_LABELS: Record<FinancialEventKind, string> = {
  manual_income: 'Ingreso manual',
  manual_expense: 'Gasto manual',
  account_transfer: 'Transferencia',
  card_purchase: 'Compra con tarjeta',
  card_cash_advance: 'Avance de tarjeta',
  card_payment: 'Pago de tarjeta',
  loan_disbursement: 'Desembolso de préstamo',
  loan_payment: 'Pago de préstamo',
  opening_debt: 'Deuda anterior',
  refund: 'Devolución',
  reversal: 'Reverso',
  adjustment: 'Ajuste',
};

type Showing = Filters['result'] | 'transfer';

const SHOWING: { value: Showing; label: string }[] = [
  { value: '', label: 'Todo' },
  { value: 'expense', label: 'Gastos' },
  { value: 'income', label: 'Ingresos' },
  { value: 'transfer', label: 'Entre tus cuentas' },
  { value: 'loans', label: 'Deudas' },
];

const MONTH_ARROW =
  'grid h-11 w-11 flex-none place-items-center rounded-[10px] border border-input bg-card text-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 dark:border-white/25';

const FIELD_CLASS =
  'h-10 w-full rounded-lg border border-input bg-background px-3 text-sm text-foreground shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-60';

function asApiError(error: unknown): TransactionsApiError {
  if (error !== null && typeof error === 'object' && 'message' in error) {
    return error as TransactionsApiError;
  }
  return {
    status: null,
    code: 'unexpected_error',
    message: 'No se pudo completar la operación.',
    field: null,
  };
}

function filtersToApi(filters: Filters, cursor?: string): FinancialEventFilters {
  const result: FinancialEventFilters = { limit: 25 };
  if (filters.from) result.from = filters.from;
  if (filters.to) result.to = filters.to;
  if (filters.kind) result.kind = filters.kind;
  if (filters.result === 'loans') result.loans_only = true;
  else if (filters.result) result.result = filters.result;
  if (filters.currency) result.currency = filters.currency;
  if (filters.categoryId) result.category_id = Number(filters.categoryId);
  if (filters.reconciled) result.reconciled = filters.reconciled === 'true';
  if (filters.product) {
    const [type, rawId] = filters.product.split(':');
    const id = Number(rawId);
    if (type === 'account') result.account_id = id;
    if (type === 'card') result.card_id = id;
    if (type === 'loan') result.loan_id = id;
  }
  if (filters.q) result.q = filters.q;
  if (cursor) result.cursor = cursor;
  return result;
}

// The totals are the period's: searching or switching the pills only changes the list below them.
function filtersToSummaryApi(filters: Filters): FinancialSummaryFilters {
  const result = filtersToApi({
    ...filters,
    result: '',
    q: '',
    kind: filters.kind === 'account_transfer' ? '' : filters.kind,
  });
  delete result.limit;
  delete result.cursor;
  return result;
}

// The period lives in the month selector, so it does not count as a "more filters" item.
function detailedFilterCount(filters: Filters): number {
  return Object.entries(filters).filter(
    ([key, value]) =>
      !['result', 'from', 'to', 'q'].includes(key) &&
      // Shown by its own pill.
      value !== 'account_transfer' &&
      Boolean(value),
  ).length;
}

function localToday(timeZone?: string): string {
  // Built from parts: locale formats (even en-CA) are not guaranteed to be YYYY-MM-DD.
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const part = (type: string) => parts.find((item) => item.type === type)?.value ?? '';
  return `${part('year')}-${part('month')}-${part('day')}`;
}

function monthRange(month: string): Pick<Filters, 'from' | 'to'> {
  const [year, monthNumber] = month.split('-').map(Number);
  const lastDay = new Date(year, monthNumber, 0).getDate();
  return { from: `${month}-01`, to: `${month}-${String(lastDay).padStart(2, '0')}` };
}

function shiftMonth(month: string, delta: number): string {
  const [year, monthNumber] = month.split('-').map(Number);
  const date = new Date(year, monthNumber - 1 + delta, 1);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
}

function selectedMonth(filters: Filters): string | null {
  const month = filters.from.slice(0, 7);
  const range = month ? monthRange(month) : null;
  return range && range.from === filters.from && range.to === filters.to ? month : null;
}

async function loadReferences(token: string): Promise<References> {
  const [accounts, categories, cards, loans, people] = await Promise.all([
    listAllAccounts(token),
    listAllCategories(token),
    listAllCards(token),
    listAllLoans(token),
    listAllCounterparties(token),
  ]);
  const bookPages = await Promise.all(cards.map((card) => listCurrencyBooks(token, card.id)));
  return {
    accounts,
    categories,
    cards,
    loans,
    people,
    books: bookPages.flatMap((page) => page.items),
  };
}

function createRequestKey(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') return globalThis.crypto.randomUUID();
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

export function FinanzasPage() {
  usePageTitle('Movimientos', { noindex: true });
  const { token, logout } = useAuth();
  const [references, setReferences] = useState<References>(EMPTY_REFERENCES);
  const [referencesLoading, setReferencesLoading] = useState(true);
  const [referencesError, setReferencesError] = useState<string | null>(null);
  const [events, setEvents] = useState<FinancialEvent[]>([]);
  const [eventsLoading, setEventsLoading] = useState(true);
  const [eventsError, setEventsError] = useState<string | null>(null);
  const [summary, setSummary] = useState<FinancialTransactionSummary | null>(null);
  const [summaryLoading, setSummaryLoading] = useState(true);
  const [summaryError, setSummaryError] = useState<string | null>(null);
  const [summaryReloadKey, setSummaryReloadKey] = useState(0);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [filters, setFilters] = useState<Filters>(() => ({
    ...EMPTY_FILTERS,
    ...monthRange(localToday().slice(0, 7)),
  }));
  const [preferences, setPreferences] = useState<{
    currentMonth: string;
    currency: CurrencyCode;
  } | null>(null);
  const [analysisOpen, setAnalysisOpen] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [editor, setEditor] = useState<NewEntry | FinancialEvent | null>(null);
  const [selectedEvent, setSelectedEvent] = useState<FinancialEvent | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const createTriggerRef = useRef<HTMLButtonElement>(null);

  const filterKey = JSON.stringify(filters);

  // Wait for a pause in the typing before asking the server.
  const [search, setSearch] = useState('');
  useEffect(() => {
    const timer = setTimeout(
      () =>
        setFilters((current) =>
          current.q === search.trim() ? current : { ...current, q: search.trim() },
        ),
      350,
    );
    return () => clearTimeout(timer);
  }, [search]);

  // The setup guide (?registrar=1), Inicio (?registrar=ingreso or gasto) and Cuentas y tarjetas
  // (?registrar=transferencia) link here to open the movement form once the references load; the
  // parameter leaves the URL right away.
  const [searchParams, setSearchParams] = useSearchParams();
  const createRequest = useRef(searchParams.get('registrar'));
  useEffect(() => {
    if (!searchParams.has('registrar')) return;
    setSearchParams(
      (current) => {
        current.delete('registrar');
        return current;
      },
      { replace: true },
    );
  }, [searchParams, setSearchParams]);

  const [referencesAttempt, setReferencesAttempt] = useState(0);
  useEffect(() => {
    if (!token) return;
    let active = true;
    loadReferences(token)
      .then((loaded) => {
        if (!active) return;
        setReferences(loaded);
        const requested = createRequest.current;
        createRequest.current = null;
        if (requested && loaded.accounts.some((account) => account.archived_at === null)) {
          setEditor(
            requested === 'transferencia'
              ? 'transfer'
              : requested === 'ingreso'
                ? 'income'
                : 'expense',
          );
        }
      })
      .catch((caught: unknown) => {
        if (!active) return;
        const error = asApiError(caught);
        if (error.status === 401) return logout();
        setReferencesError(error.message);
      })
      .finally(() => {
        if (active) setReferencesLoading(false);
      });
    return () => {
      active = false;
    };
  }, [token, logout, referencesAttempt]);

  useEffect(() => {
    if (!token) return;
    const controller = new AbortController();
    getFinancialPreferences(token, controller.signal)
      .then((loaded) => {
        const browserMonth = localToday().slice(0, 7);
        const currentMonth = localToday(loaded.timezone).slice(0, 7);
        setPreferences({ currentMonth, currency: loaded.default_currency });
        // Near month boundaries the financial timezone can be in another month than the browser.
        if (currentMonth !== browserMonth) {
          setFilters((current) =>
            selectedMonth(current) === browserMonth
              ? { ...current, ...monthRange(currentMonth) }
              : current,
          );
        }
      })
      // Preferences only refine the default month; the browser month is a safe fallback.
      .catch(() => undefined);
    return () => controller.abort();
  }, [token]);

  // A new filter or reload starts from an empty page; reset while rendering, not in the effect.
  const eventsRequest = `${filterKey}|${reloadKey}`;
  const [eventsRequestShown, setEventsRequestShown] = useState(eventsRequest);
  if (eventsRequestShown !== eventsRequest) {
    setEventsRequestShown(eventsRequest);
    setEventsLoading(true);
    setEventsError(null);
    setEvents([]);
    setNextCursor(null);
    setHasMore(false);
  }

  useEffect(() => {
    if (!token) return;
    let active = true;
    // filterKey is the stable form of filters; reading it back keeps the request in sync with the deps.
    void listFinancialEvents(token, filtersToApi(JSON.parse(filterKey) as Filters))
      .then((page) => {
        if (!active) return;
        setEvents(page.items);
        setNextCursor(page.next_cursor);
        setHasMore(page.has_more);
      })
      .catch((caught: unknown) => {
        if (!active) return;
        const error = asApiError(caught);
        if (error.status === 401) return logout();
        setEventsError(error.message);
      })
      .finally(() => {
        if (active) setEventsLoading(false);
      });
    return () => {
      active = false;
    };
  }, [token, logout, filterKey, reloadKey]);

  const summaryKey = JSON.stringify(filtersToSummaryApi(filters));
  const summaryRequest = `${summaryKey}|${reloadKey}|${summaryReloadKey}`;
  const [summaryRequestShown, setSummaryRequestShown] = useState(summaryRequest);
  if (summaryRequestShown !== summaryRequest) {
    setSummaryRequestShown(summaryRequest);
    setSummaryLoading(true);
    setSummaryError(null);
    setSummary(null);
  }

  useEffect(() => {
    if (!token) return;
    let active = true;
    void getFinancialSummary(token, JSON.parse(summaryKey) as FinancialSummaryFilters)
      .then((nextSummary) => {
        if (active) setSummary(nextSummary);
      })
      .catch((caught: unknown) => {
        if (!active) return;
        const error = asApiError(caught);
        if (error.status === 401) return logout();
        setSummaryError(error.message);
      })
      .finally(() => {
        if (active) setSummaryLoading(false);
      });
    return () => {
      active = false;
    };
  }, [token, logout, summaryKey, reloadKey, summaryReloadKey]);

  const loadMore = async () => {
    if (!token || !nextCursor || loadingMore) return;
    setLoadingMore(true);
    setEventsError(null);
    try {
      const page = await listFinancialEvents(token, filtersToApi(filters, nextCursor));
      setEvents((current) => {
        const ids = new Set(current.map((event) => event.id));
        return [...current, ...page.items.filter((event) => !ids.has(event.id))];
      });
      setNextCursor(page.next_cursor);
      setHasMore(page.has_more);
    } catch (caught) {
      const error = asApiError(caught);
      if (error.status === 401) return logout();
      setEventsError(error.message);
    } finally {
      setLoadingMore(false);
    }
  };

  const refreshAfterMutation = (message: string) => {
    setFeedback(message);
    setReloadKey((value) => value + 1);
  };

  // Retrying the same new movement reuses its key, so a lost response cannot create it twice.
  const createAttemptRef = useRef<{ payload: string; key: string } | null>(null);
  const createKeyFor = (data: object) => {
    const payload = JSON.stringify(data);
    if (createAttemptRef.current?.payload !== payload) {
      createAttemptRef.current = { payload, key: createRequestKey() };
    }
    return createAttemptRef.current.key;
  };

  const saveManualEvent = async (
    data: CreateFinancialEventRequest | ManualFinancialEventUpdateRequest,
    eventId: number | null,
  ) => {
    if (!token) throw new Error('Missing token');
    try {
      const saved = eventId
        ? await updateManualFinancialEvent(
            token,
            eventId,
            data as ManualFinancialEventUpdateRequest,
          )
        : await createManualFinancialEvent(
            token,
            data as CreateFinancialEventRequest,
            createKeyFor(data),
          );
      createAttemptRef.current = null;
      setEditor(null);
      if (sharedDebt(saved)) setReferencesAttempt((value) => value + 1);
      refreshAfterMutation(
        saved.duplicate_warning
          ? 'Movimiento guardado. El servidor detectó otro posible duplicado; revisa ambos registros.'
          : eventId
            ? 'Movimiento actualizado correctamente.'
            : 'Movimiento registrado correctamente.',
      );
      requestAnimationFrame(() => createTriggerRef.current?.focus());
      return saved;
    } catch (caught) {
      const error = asApiError(caught);
      if (error.status === 401) logout();
      throw error;
    }
  };

  const hasPotentialDuplicate = async (
    data: ManualFinancialEventCreateRequest,
    excludedEventId: number | null,
  ): Promise<boolean> => {
    if (!token) throw new Error('Missing token');
    let cursor: string | undefined;
    try {
      do {
        const page = await listFinancialEvents(token, {
          from: data.occurred_on,
          to: data.occurred_on,
          kind: data.kind,
          account_id: data.account_id,
          limit: 100,
          cursor,
        });
        if (
          page.items.some(
            (candidate) =>
              candidate.id !== excludedEventId &&
              candidate.description === data.description &&
              candidate.account_postings.some(
                (posting) =>
                  posting.account_id === data.account_id &&
                  posting.amount === data.amount &&
                  posting.currency === data.currency,
              ) &&
              candidate.result_postings.some(
                (posting) =>
                  posting.category_id === data.category_id &&
                  posting.amount === data.amount &&
                  posting.currency === data.currency,
              ),
          )
        ) {
          return true;
        }
        cursor = page.has_more && page.next_cursor ? page.next_cursor : undefined;
      } while (cursor);
      return false;
    } catch (caught) {
      const error = asApiError(caught);
      if (error.status === 401) logout();
      throw error;
    }
  };

  const mutateSelected = async (
    action: 'reconcile' | CorrectionAction,
    data: {
      reference?: string | null;
      occurred_on?: string;
      description?: string;
      idempotency_key?: string;
    },
  ) => {
    if (!token || !selectedEvent) throw new Error('Missing event');
    try {
      const result =
        action === 'reconcile'
          ? await reconcileFinancialEvent(token, selectedEvent.id, data.reference?.trim() || null)
          : await correctFinancialEvent(token, selectedEvent.id, action, {
              occurred_on: data.occurred_on ?? localToday(),
              description: data.description?.trim() ?? '',
              idempotency_key: data.idempotency_key ?? createRequestKey(),
            });
      setSelectedEvent(null);
      if (result.loan_postings.length) setReferencesAttempt((value) => value + 1);
      refreshAfterMutation(
        action === 'reconcile'
          ? 'Movimiento marcado como revisado.'
          : `${KIND_LABELS[result.kind]} registrado y vinculado al movimiento original.`,
      );
      return result;
    } catch (caught) {
      const error = asApiError(caught);
      if (error.status === 401) logout();
      if (error.status === 404) {
        setSelectedEvent(null);
        refreshAfterMutation('El movimiento ya no está disponible. Se actualizó el historial.');
      }
      throw error;
    }
  };

  const openEvent = async (eventId: number) => {
    const local = events.find((event) => event.id === eventId);
    if (local) {
      setSelectedEvent(local);
      return;
    }
    if (!token) return;
    setDetailLoading(true);
    try {
      setSelectedEvent(await getFinancialEvent(token, eventId));
    } catch (caught) {
      const error = asApiError(caught);
      if (error.status === 401) return logout();
      setFeedback(
        error.status === 404 ? 'El movimiento relacionado ya no está disponible.' : error.message,
      );
    } finally {
      setDetailLoading(false);
    }
  };

  // Transfers need no categories, so accounts alone unlock the dialog.
  const canCreate = references.accounts.some((account) => account.archived_at === null);
  const activeDetailedFilters = detailedFilterCount(filters);
  const month = selectedMonth(filters);
  const currentMonth = preferences?.currentMonth ?? localToday().slice(0, 7);
  const listBusy = eventsLoading || loadingMore;
  const allHistory = !filters.from && !filters.to;
  const toggleAllHistory = () =>
    setFilters((current) => ({
      ...current,
      ...(allHistory ? monthRange(currentMonth) : { from: '', to: '' }),
    }));
  const goToMonth = (delta: number) =>
    setFilters((current) => ({
      ...current,
      ...monthRange(shiftMonth(selectedMonth(current) ?? currentMonth, delta)),
    }));

  const showing: Showing = filters.kind === 'account_transfer' ? 'transfer' : filters.result;
  const canAnalyze = Boolean(summary?.monthly.length || summary?.expenses_by_category.length);

  return (
    <div className={PAGE}>
      <header className="flex flex-wrap items-center gap-x-6 gap-y-4 max-sm:empty:hidden">
        <div className="min-w-0 flex-1 basis-80 max-sm:sr-only">
          <h1 className="text-3xl font-semibold tracking-tight text-foreground lg:text-4xl">
            Movimientos
          </h1>
          <p className="mt-2 text-muted-foreground lg:text-[17px]">
            Todo lo que entró y salió, día por día.
          </p>
        </div>
        {month && activeDetailedFilters === 0 && !summaryLoading && (
          <MonthMascot
            text={monthLine(summary, preferences?.currency ?? 'CLP', month, currentMonth)}
          />
        )}
      </header>

      <div className="flex gap-3 max-sm:order-last sm:flex-wrap">
        <button
          ref={createTriggerRef}
          type="button"
          onClick={() => setEditor('expense')}
          disabled={referencesLoading || !canCreate}
          className={`${BUTTON_PRIMARY} max-sm:flex-1 max-sm:px-3`}
        >
          Anotar un gasto
        </button>
        <button
          type="button"
          onClick={() => setEditor('income')}
          disabled={referencesLoading || !canCreate}
          className={`${BUTTON_SECONDARY} max-sm:flex-1 max-sm:px-3`}
        >
          Anotar un ingreso
        </button>
      </div>
      {!canCreate && !referencesLoading && !referencesError && (
        <p className="text-muted-foreground">
          Para anotar necesitas una cuenta activa.{' '}
          <Link to="/bancos-tarjetas?agregar=1" className={BUTTON_TEXT}>
            Agregar una cuenta
          </Link>
        </p>
      )}

      {feedback && (
        <div
          role="status"
          className="flex items-start justify-between gap-3 rounded-lg border border-teal-200 bg-teal-50 px-4 py-3 text-teal-800 dark:border-teal-800 dark:bg-teal-950/30 dark:text-teal-300"
        >
          <span>{feedback}</span>
          <button type="button" onClick={() => setFeedback(null)} aria-label="Cerrar mensaje">
            <XIcon className="h-5 w-5" />
          </button>
        </div>
      )}

      {referencesError && (
        <p
          role="alert"
          className="rounded-lg border border-rose-300 bg-rose-50 px-4 py-2 text-rose-800 dark:border-rose-800 dark:bg-rose-950/30 dark:text-rose-300"
        >
          No pudimos cargar tus cuentas y categorías. {referencesError}{' '}
          <button
            type="button"
            onClick={() => {
              setReferencesLoading(true);
              setReferencesError(null);
              setReferencesAttempt((value) => value + 1);
            }}
            className="min-h-11 font-bold underline"
          >
            Reintentar
          </button>
        </p>
      )}

      <div className="flex flex-wrap items-center justify-between gap-x-8 gap-y-4">
        <div role="group" aria-label="Período" className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => goToMonth(-1)}
            disabled={listBusy}
            aria-label="Mes anterior"
            className={MONTH_ARROW}
          >
            <ChevronRightIcon className="h-5 w-5 rotate-180" aria-hidden="true" />
          </button>
          <h2
            aria-live="polite"
            className="min-w-36 px-1 text-center text-3xl font-semibold tracking-tight text-foreground sm:text-2xl"
          >
            {month ? monthName(month, currentMonth) : allHistory ? 'Todo' : 'Entre fechas'}
          </h2>
          <button
            type="button"
            onClick={() => goToMonth(1)}
            disabled={listBusy}
            aria-label="Mes siguiente"
            className={MONTH_ARROW}
          >
            <ChevronRightIcon className="h-5 w-5" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={toggleAllHistory}
            disabled={listBusy}
            className={`${BUTTON_TEXT} px-2`}
          >
            {allHistory ? 'Ver este mes' : 'Ver todo'}
          </button>
        </div>
        <PeriodTotals
          summary={summary}
          primaryCurrency={preferences?.currency ?? 'CLP'}
          loading={summaryLoading}
          error={summaryError}
          onRetry={() => setSummaryReloadKey((value) => value + 1)}
        />
      </div>

      <section
        aria-label="Lista de movimientos"
        className="rounded-2xl bg-card px-5 pb-1 pt-4 sm:px-8 sm:pb-2 sm:pt-6"
      >
        <div className="flex flex-wrap items-center gap-x-4 gap-y-3 pb-4">
          <ChoicePills
            label="Filtrar movimientos"
            options={SHOWING}
            value={showing}
            onChange={(value) =>
              setFilters((current) => ({
                ...current,
                result: value === 'transfer' ? '' : value,
                kind:
                  value === 'transfer'
                    ? 'account_transfer'
                    : current.kind === 'account_transfer'
                      ? ''
                      : current.kind,
              }))
            }
          />
          <input
            type="search"
            aria-label="Buscar por descripción"
            placeholder="Buscar"
            value={search}
            maxLength={100}
            onChange={(input) => setSearch(input.target.value)}
            className={`${INPUT} h-11 sm:ml-auto sm:w-50`}
          />
          <div className="flex w-full flex-wrap gap-x-6">
            <button
              type="button"
              onClick={() => setFiltersOpen((current) => !current)}
              aria-expanded={filtersOpen}
              aria-controls="financial-filters-panel"
              className={BUTTON_TEXT}
            >
              {filtersOpen
                ? 'Ocultar filtros'
                : activeDetailedFilters > 0
                  ? `Más filtros (${activeDetailedFilters})`
                  : 'Más filtros'}
            </button>
            {canAnalyze && (
              <button
                type="button"
                onClick={() => setAnalysisOpen((open) => !open)}
                aria-expanded={analysisOpen}
                aria-controls="financial-analysis"
                className={BUTTON_TEXT}
              >
                {analysisOpen ? 'Ocultar análisis' : 'Ver análisis'}
              </button>
            )}
          </div>
        </div>

        {filtersOpen && (
          <div className="pb-4">
            <FiltersPanel
              id="financial-filters-panel"
              filters={filters}
              references={references}
              disabled={listBusy}
              onChange={setFilters}
              onClose={() => setFiltersOpen(false)}
            />
          </div>
        )}
        {analysisOpen && canAnalyze && (
          <div id="financial-analysis" className="grid grid-cols-1 gap-4 pb-4 xl:grid-cols-2">
            <MonthlyEvolution items={summary?.monthly ?? []} />
            <ExpenseCategories
              items={summary?.expenses_by_category ?? []}
              categories={references.categories}
            />
          </div>
        )}

        {eventsLoading ? (
          <p role="status" className="border-t py-8 text-center text-muted-foreground">
            Cargando movimientos…
          </p>
        ) : eventsError && events.length === 0 ? (
          <p role="alert" className="border-t py-6">
            {eventsError}{' '}
            <button
              type="button"
              onClick={() => setReloadKey((value) => value + 1)}
              className={BUTTON_TEXT}
            >
              Reintentar
            </button>
          </p>
        ) : events.length === 0 ? (
          <p className="border-t py-8 text-muted-foreground">
            {filters.q
              ? `No encontramos "${filters.q}" en este período.`
              : showing || activeDetailedFilters
                ? 'No hay movimientos con estos filtros.'
                : 'Todavía no hay movimientos en este período.'}
          </p>
        ) : (
          <EventList events={events} references={references} onOpen={setSelectedEvent} />
        )}

        {events.length > 0 && (hasMore || loadingMore) && (
          <div className="border-t py-2 text-center">
            <button
              type="button"
              disabled={loadingMore}
              onClick={() => void loadMore()}
              className={BUTTON_TEXT}
            >
              {loadingMore ? 'Cargando…' : 'Ver más'}
            </button>
            {eventsError && (
              <p role="alert" className="text-sm text-rose-700 dark:text-rose-300">
                {eventsError}
              </p>
            )}
          </div>
        )}
      </section>

      {editor && (
        <ManualEventDialog
          event={typeof editor === 'string' ? null : editor}
          start={typeof editor === 'string' ? editor : 'expense'}
          references={references}
          onClose={() => {
            setEditor(null);
            requestAnimationFrame(() => createTriggerRef.current?.focus());
          }}
          onCheckDuplicate={hasPotentialDuplicate}
          onSave={saveManualEvent}
          onCategoryCreated={(category) =>
            setReferences((current) => ({
              ...current,
              categories: [...current.categories, category],
            }))
          }
          onCardPurchaseSaved={(saved) => {
            setEditor(null);
            if (sharedDebt(saved)) setReferencesAttempt((value) => value + 1);
            refreshAfterMutation('Compra con tarjeta registrada. Aumenta la deuda de la tarjeta.');
          }}
        />
      )}

      {selectedEvent && (
        <EventDetailDialog
          key={selectedEvent.id}
          event={selectedEvent}
          references={references}
          onClose={() => setSelectedEvent(null)}
          onEdit={() => {
            setEditor(selectedEvent);
            setSelectedEvent(null);
          }}
          onOpenRelated={(id) => void openEvent(id)}
          onMutate={mutateSelected}
        />
      )}

      {detailLoading && (
        <div
          role="status"
          className="fixed bottom-4 right-4 rounded-lg border border-border bg-popover px-4 py-3 text-sm text-popover-foreground shadow-sm"
        >
          Cargando detalle…
        </div>
      )}
    </div>
  );
}

function FiltersPanel({
  id,
  filters,
  references,
  disabled,
  onChange,
  onClose,
}: {
  id: string;
  filters: Filters;
  references: References;
  disabled: boolean;
  onChange: (filters: Filters) => void;
  onClose: () => void;
}) {
  const [showAdvanced, setShowAdvanced] = useState(() =>
    Boolean(filters.currency || filters.categoryId || filters.product),
  );
  const panelId = useId();
  const activeCount = detailedFilterCount(filters);
  const advancedCount = [filters.currency, filters.categoryId, filters.product].filter(
    Boolean,
  ).length;
  const update = (field: keyof Filters, value: string) => onChange({ ...filters, [field]: value });

  return (
    <Card id={id} className="overflow-hidden">
      <div className="flex flex-col gap-3 px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-5">
        <div className="flex items-center gap-3">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
            <FilterIcon className="h-4 w-4" aria-hidden="true" />
          </span>
          <div>
            <div className="flex items-center gap-2">
              <h3 className="text-sm font-bold text-foreground">Filtrar movimientos</h3>
              {activeCount > 0 && (
                <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[11px] font-bold text-primary">
                  {activeCount} {activeCount === 1 ? 'activo' : 'activos'}
                </span>
              )}
            </div>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Acota el historial por fecha, tipo o estado.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1">
          {activeCount > 0 && (
            <button
              type="button"
              onClick={() =>
                onChange({
                  ...EMPTY_FILTERS,
                  from: filters.from,
                  to: filters.to,
                  result: filters.result,
                  q: filters.q,
                })
              }
              disabled={disabled}
              className="rounded-lg px-2.5 py-1.5 text-xs font-semibold text-primary transition-colors hover:bg-primary/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50"
            >
              Limpiar filtros
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar filtros"
            className="flex h-8 w-8 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <XIcon className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </div>

      <div className="border-t border-border bg-muted/20 px-4 py-4 sm:px-5">
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-4">
          <fieldset className="lg:col-span-2">
            <legend className="mb-1.5 text-xs font-semibold text-foreground">Período</legend>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <FilterField label="Desde" subtle>
                <input
                  type="date"
                  value={filters.from}
                  max={filters.to || undefined}
                  onChange={(event) => update('from', event.target.value)}
                  disabled={disabled}
                  className={FIELD_CLASS}
                />
              </FilterField>
              <FilterField label="Hasta" subtle>
                <input
                  type="date"
                  value={filters.to}
                  min={filters.from || undefined}
                  onChange={(event) => update('to', event.target.value)}
                  disabled={disabled}
                  className={FIELD_CLASS}
                />
              </FilterField>
            </div>
            <p className="mt-1.5 text-[11px] text-muted-foreground">
              Fechas calendario de Chile (America/Santiago), ambas inclusive.
            </p>
          </fieldset>

          <FilterField label="Tipo">
            <select
              value={filters.kind}
              onChange={(event) => update('kind', event.target.value)}
              disabled={disabled}
              className={FIELD_CLASS}
            >
              <option value="">Todos los tipos</option>
              {Object.entries(KIND_LABELS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </FilterField>

          <FilterField label="Revisión">
            <select
              value={filters.reconciled}
              onChange={(event) => update('reconciled', event.target.value)}
              disabled={disabled}
              className={FIELD_CLASS}
            >
              <option value="">Todos los estados</option>
              <option value="false">Pendientes de revisar</option>
              <option value="true">Revisados</option>
            </select>
          </FilterField>
        </div>

        <div className="mt-4 border-t border-border/70 pt-3">
          <button
            type="button"
            onClick={() => setShowAdvanced((current) => !current)}
            aria-expanded={showAdvanced}
            aria-controls={panelId}
            className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-xs font-semibold text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <ChevronDownIcon
              className={`h-4 w-4 transition-transform ${showAdvanced ? 'rotate-180' : ''}`}
              aria-hidden="true"
            />
            Más filtros
            {advancedCount > 0 && (
              <span className="rounded-full bg-muted px-1.5 py-0.5 text-[10px] font-bold text-foreground">
                {advancedCount}
              </span>
            )}
          </button>

          {showAdvanced && (
            <div id={panelId} className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              <FilterField label="Moneda">
                <select
                  value={filters.currency}
                  onChange={(event) => update('currency', event.target.value)}
                  disabled={disabled}
                  className={FIELD_CLASS}
                >
                  <option value="">Todas las monedas</option>
                  <option value="CLP">CLP</option>
                  <option value="USD">USD</option>
                  <option value="EUR">EUR</option>
                </select>
              </FilterField>
              <FilterField label="Categoría">
                <select
                  value={filters.categoryId}
                  onChange={(event) => update('categoryId', event.target.value)}
                  disabled={disabled}
                  className={FIELD_CLASS}
                >
                  <option value="">Todas las categorías</option>
                  {references.categories.map((category) => (
                    <option key={category.id} value={category.id}>
                      {category.name} · {category.type === 'income' ? 'Ingreso' : 'Gasto'}
                      {category.deleted_at ? ' (eliminada)' : ''}
                    </option>
                  ))}
                </select>
              </FilterField>
              <FilterField label="Producto">
                <select
                  value={filters.product}
                  onChange={(event) => update('product', event.target.value)}
                  disabled={disabled}
                  className={FIELD_CLASS}
                >
                  <option value="">Todos los productos</option>
                  <optgroup label="Cuentas">
                    {references.accounts.map((account) => (
                      <option key={`account:${account.id}`} value={`account:${account.id}`}>
                        {account.name}
                        {account.archived_at ? ' (archivada)' : ''}
                      </option>
                    ))}
                  </optgroup>
                  <optgroup label="Tarjetas">
                    {references.cards.map((card) => (
                      <option key={`card:${card.id}`} value={`card:${card.id}`}>
                        {card.alias}
                        {card.archived_at ? ' (archivada)' : ''}
                      </option>
                    ))}
                  </optgroup>
                  <optgroup label="Deudas y préstamos">
                    {references.loans.map((loan) => (
                      <option key={`loan:${loan.id}`} value={`loan:${loan.id}`}>
                        {loan.name}
                        {loan.archived_at ? ' (archivado)' : ''}
                      </option>
                    ))}
                  </optgroup>
                </select>
              </FilterField>
            </div>
          )}
        </div>
      </div>
    </Card>
  );
}

function FilterField({
  label,
  children,
  subtle = false,
}: {
  label: string;
  children: ReactNode;
  subtle?: boolean;
}) {
  return (
    <label className="flex flex-col gap-1.5 text-xs font-semibold text-foreground">
      <span className={subtle ? 'sr-only' : undefined}>{label}</span>
      {children}
    </label>
  );
}

function MonthMascot({ text }: { text: string | null }) {
  return text && <Mascot text={text} />;
}

function PeriodTotals({
  summary,
  primaryCurrency,
  loading,
  error,
  onRetry,
}: {
  summary: FinancialTransactionSummary | null;
  primaryCurrency: CurrencyCode;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
}) {
  if (error) {
    return (
      <p role="alert">
        No pudimos sumar este período.{' '}
        <button type="button" onClick={onRetry} className={BUTTON_TEXT}>
          Reintentar
        </button>
      </p>
    );
  }
  const primary = primaryGroup(summary, primaryCurrency);
  const others = summary?.groups.filter(
    (group) => group.event_count > 0 && group.currency !== primary?.currency,
  );
  const currency = primary?.currency ?? primaryCurrency;
  return (
    <div aria-busy={loading}>
      <dl className={`flex flex-wrap gap-x-10 gap-y-2 ${loading ? 'opacity-50' : ''}`}>
        <div>
          <dt className="text-muted-foreground">Entró</dt>
          <dd className="font-display text-2xl font-semibold tabular-nums text-[#0B6B4F] sm:text-[28px] dark:text-emerald-300">
            {formatMoney(primary?.income ?? '0', currency)}
          </dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Gastaste</dt>
          <dd className="font-display text-2xl font-semibold tabular-nums sm:text-[28px]">
            {formatMoney(primary?.expense ?? '0', currency)}
          </dd>
        </div>
      </dl>
      {others?.map((group) => (
        <p key={group.currency} className="mt-1 text-sm text-muted-foreground">
          En {group.currency}: entró {formatMoney(group.income, group.currency)} y gastaste{' '}
          {formatMoney(group.expense, group.currency)}.
        </p>
      ))}
    </div>
  );
}

function primaryGroup(summary: FinancialTransactionSummary | null, currency: CurrencyCode) {
  const groups = summary?.groups.filter((group) => group.event_count > 0) ?? [];
  return groups.find((group) => group.currency === currency) ?? groups[0];
}

/** "En diciembre te quedaron $ 281.460." */
function monthLine(
  summary: FinancialTransactionSummary | null,
  currency: CurrencyCode,
  month: string,
  currentMonth: string,
): string | null {
  const group = primaryGroup(summary, currency);
  if (!group || (!isPositiveAmount(group.income) && !isPositiveAmount(group.expense))) return null;
  const name = `En ${monthName(month, currentMonth).toLowerCase()}`;
  if (group.result_net.startsWith('-')) {
    return `${name} gastaste ${formatMoney(group.result_net.slice(1), group.currency)} más de lo que entró.`;
  }
  return `${name} te ${month === currentMonth ? 'quedan' : 'quedaron'} ${formatMoney(group.result_net, group.currency)}.`;
}

/** "Diciembre", with the year only when it is not the current one. */
function monthName(month: string, currentMonth: string): string {
  const [year, number] = month.split('-').map(Number);
  const name = capitalize(
    new Intl.DateTimeFormat('es-CL', { month: 'long' }).format(new Date(year, number - 1, 1)),
  );
  return month.slice(0, 4) === currentMonth.slice(0, 4) ? name : `${name} ${year}`;
}

function EventList({
  events,
  references,
  onOpen,
}: {
  events: FinancialEvent[];
  references: References;
  onOpen: (event: FinancialEvent) => void;
}) {
  const groups: Array<{ date: string; items: FinancialEvent[] }> = [];
  for (const event of events) {
    const current = groups[groups.length - 1];
    if (current?.date === event.occurred_on) current.items.push(event);
    else groups.push({ date: event.occurred_on, items: [event] });
  }

  return (
    <ul className="divide-y border-t">
      {groups.map((group) => {
        const day = formatDay(group.date);
        return (
          <li key={group.date} className="sm:flex sm:gap-4">
            <h3 className="font-sans font-semibold max-sm:sr-only sm:w-28 sm:flex-none sm:py-4 sm:text-[17px]">
              {day}
            </h3>
            <ul className="min-w-0 flex-1 divide-y">
              {group.items.map((event) => (
                <EventRow
                  key={event.id}
                  event={event}
                  day={day}
                  references={references}
                  onOpen={() => onOpen(event)}
                />
              ))}
            </ul>
          </li>
        );
      })}
    </ul>
  );
}

function EventRow({
  event,
  day,
  references,
  onOpen,
}: {
  event: FinancialEvent;
  day: string;
  references: References;
  onOpen: () => void;
}) {
  const money = primaryMoney(event);
  const flow = eventFlow(event);
  const loan = loanLabel(event);
  const shared = sharedLabel(event, references);
  const tone =
    flow === 'inflow'
      ? 'text-[#0B6B4F] dark:text-emerald-300'
      : flow === 'outflow'
        ? 'text-foreground'
        : 'text-muted-foreground';
  const signedAmount = money
    ? `${flow === 'inflow' ? '+ ' : ''}${formatMoney(money.amount, money.currency)}`
    : 'Sin monto';
  const about = loan ?? (event.result_postings.length ? categoryLabel(event, references) : null);

  return (
    <li>
      <button
        type="button"
        onClick={onOpen}
        className="group flex w-full items-center gap-4 rounded-sm py-3.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:py-4"
      >
        <span className="min-w-0 flex-1">
          <span className="block font-semibold text-foreground wrap-anywhere underline-offset-2 group-hover:underline sm:text-[17px]">
            {event.description}
          </span>
          <span className="mt-0.5 block text-sm text-muted-foreground wrap-anywhere sm:text-[15px]">
            <span className="sm:hidden">{day}, </span>
            {about && <span className={loan ? '' : 'max-sm:hidden'}>{about}, </span>}
            {instrumentLabel(event, references)}
            {event.kind === 'account_transfer' && ', no cuenta como gasto'}
            {shared && `. ${shared}`}
            {event.duplicate_warning && (
              <span className="font-semibold text-amber-800 dark:text-amber-300">
                . Posible duplicado
              </span>
            )}
          </span>
        </span>
        <span
          className={`flex-none whitespace-nowrap font-semibold tabular-nums sm:text-lg ${tone}`}
        >
          {signedAmount}
        </span>
      </button>
    </li>
  );
}

function capitalize(value: string): string {
  return value.charAt(0).toUpperCase() + value.slice(1);
}

/** The debt born from an expense that was partly someone else's. */
function sharedDebt(event: FinancialEvent) {
  return event.kind === 'manual_expense' || event.kind === 'card_purchase'
    ? event.loan_postings[0]
    : undefined;
}

function sharedLabel(event: FinancialEvent, references: References): string | null {
  const posting = sharedDebt(event);
  const loan = posting && references.loans.find((item) => item.id === posting.loan_id);
  if (!loan) return null;
  const person =
    references.people.find((item) => item.id === loan.counterparty_id)?.alias ?? 'Otra persona';
  if (loan.status === 'paid') return `${person} ya te pagó su parte`;
  return loan.status === 'active'
    ? `${person} te debe ${formatMoney(loan.outstanding_principal, loan.currency)}`
    : null;
}

function loanLabel(event: FinancialEvent): string | null {
  if (event.kind === 'opening_debt') return 'Deuda anterior';
  const account = event.account_postings[0];
  // A financed purchase moves no account and is a real expense, so it keeps the expense look.
  if (!account) return null;
  const incoming = account.direction === 'inflow';
  if (event.kind === 'loan_disbursement') return incoming ? 'Te prestaron' : 'Prestaste';
  if (event.kind === 'loan_payment') return incoming ? 'Te pagaron' : 'Pagaste cuota';
  return null;
}

function eventFlow(event: FinancialEvent): 'inflow' | 'outflow' | 'neutral' {
  if (event.kind === 'account_transfer' || loanLabel(event)) return 'neutral';
  const account = event.account_postings[0];
  if (account) return account.direction;

  const result = event.result_postings[0];
  if (result) {
    if (result.type === 'income') return result.direction === 'increase' ? 'inflow' : 'outflow';
    return result.direction === 'increase' ? 'outflow' : 'inflow';
  }

  const card = event.card_postings[0];
  if (card) return card.direction === 'increase' ? 'outflow' : 'inflow';
  return 'neutral';
}

/** "Hoy", "Ayer" or "26 dic", with the year when it is not this one. */
function formatDay(value: string): string {
  const today = localToday();
  if (value === today) return 'Hoy';
  const yesterday = new Date(`${today}T12:00:00Z`);
  yesterday.setUTCDate(yesterday.getUTCDate() - 1);
  if (value === yesterday.toISOString().slice(0, 10)) return 'Ayer';
  return new Intl.DateTimeFormat('es-CL', {
    day: 'numeric',
    month: 'short',
    year: value.slice(0, 4) === today.slice(0, 4) ? undefined : 'numeric',
  })
    .format(new Date(`${value}T12:00:00`))
    .replace(/[.-]/g, (mark) => (mark === '-' ? ' ' : ''));
}

type ExpenseDraft = {
  accountId: number;
  cardKey: string;
  targetId: number;
  categoryId: number;
  amount: string;
  occurredOn: string;
  description: string;
  note: string;
  sharedPart: SharedPartDraft;
};

const ENTRIES: { value: NewEntry; label: string }[] = [
  { value: 'expense', label: 'Un gasto' },
  { value: 'income', label: 'Un ingreso' },
  { value: 'transfer', label: 'Entre mis cuentas' },
];

const VISIBLE_CATEGORIES = 7;

/** The credit cards an expense can be paid with, one option per currency. */
function creditOptions(references: References): CreditBookOption[] {
  return references.cards
    .filter((card) => card.type === 'credit' && card.archived_at === null)
    .flatMap((card) =>
      references.books
        .filter(
          (book) =>
            book.card_id === card.id && book.book_type === 'credit' && book.archived_at === null,
        )
        .map((book) => ({
          key: `${card.id}:${book.id}`,
          card,
          book,
          label: withCurrency(card.alias, book.currency),
        })),
    );
}

const withCurrency = (name: string, currency: CurrencyCode) =>
  currency === 'CLP' ? name : `${name} (${currency})`;

function ManualEventDialog({
  event,
  start,
  references,
  onClose,
  onCheckDuplicate,
  onSave,
  onCategoryCreated,
  onCardPurchaseSaved,
}: {
  event: FinancialEvent | null;
  start: NewEntry;
  references: References;
  onCategoryCreated: (category: FinancialCategory) => void;
  onClose: () => void;
  onCheckDuplicate: (
    data: ManualFinancialEventCreateRequest,
    excludedEventId: number | null,
  ) => Promise<boolean>;
  onSave: (
    data: CreateFinancialEventRequest | ManualFinancialEventUpdateRequest,
    eventId: number | null,
  ) => Promise<FinancialEvent>;
  onCardPurchaseSaved: (event: FinancialEvent) => void;
}) {
  const { token, user } = useAuth();
  const draftKey = `${user?.id}:movement`;
  const [draft] = useState(() => (event ? undefined : readDraft<ExpenseDraft>(draftKey)));
  const [entry, setEntry] = useState<NewEntry>(
    event?.kind === 'account_transfer'
      ? 'transfer'
      : event?.kind === 'manual_expense'
        ? 'expense'
        : event
          ? 'income'
          : start,
  );
  const isTransfer = entry === 'transfer';
  const isIncome = entry === 'income';
  const activeAccounts = references.accounts.filter((account) => account.archived_at === null);
  // For transfers the outflow posting is the source account.
  const initialAccountId =
    (
      event?.account_postings.find((posting) => posting.direction === 'outflow') ??
      event?.account_postings[0]
    )?.account_id ??
    activeAccounts.find((account) => account.id === draft?.accountId)?.id ??
    activeAccounts[0]?.id ??
    0;
  const [accountId, setAccountId] = useState(initialAccountId);
  const cards = creditOptions(references);
  const [chosenCardKey, setCardKey] = useState(draft?.cardKey ?? '');
  // Editing never changes an expense from an account into a card purchase.
  const card =
    entry === 'expense' && !event
      ? cards.find((option) => option.key === chosenCardKey)
      : undefined;
  const [chosenTargetId, setTargetId] = useState(
    event?.kind === 'account_transfer'
      ? (event.account_postings.find((posting) => posting.direction === 'inflow')?.account_id ?? 0)
      : (draft?.targetId ?? 0),
  );
  const [chosenCategoryId, setCategoryId] = useState(
    event?.result_postings[0]?.category_id ?? draft?.categoryId ?? 0,
  );
  const [allCategories, setAllCategories] = useState(false);
  const accountCurrency = (id: number): CurrencyCode =>
    references.accounts.find((account) => account.id === id)?.currency ?? 'CLP';
  const currency = card?.book.currency ?? accountCurrency(accountId);
  const [amount, setAmount] = useState(
    () => draft?.amount ?? formatCanonicalMoneyInput(primaryMoney(event)?.amount ?? '', currency),
  );
  const [occurredOn, setOccurredOn] = useState(
    event?.occurred_on ?? draft?.occurredOn ?? localToday(),
  );
  const [description, setDescription] = useState(event?.description ?? draft?.description ?? '');
  const [note, setNote] = useState(event?.note ?? draft?.note ?? '');
  const [sharedPart, setSharedPart] = useState(draft?.sharedPart ?? EMPTY_SHARED_PART);
  const [error, setError] = useState<string | null>(null);
  // Transfer errors from the backend, shown next to the field they belong to.
  const [fieldError, setFieldError] = useState<{
    field: 'amount' | 'target';
    message: string;
  } | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const isEditing = event !== null;

  useEffect(() => {
    if (isEditing) return;
    if (!amount && !description && !note) return clearDraft(draftKey);
    saveDraft(draftKey, {
      accountId,
      cardKey: chosenCardKey,
      targetId: chosenTargetId,
      categoryId: chosenCategoryId,
      amount,
      occurredOn,
      description,
      note,
      sharedPart,
    } satisfies ExpenseDraft);
  }, [
    isEditing,
    draftKey,
    accountId,
    chosenCardKey,
    chosenTargetId,
    chosenCategoryId,
    amount,
    occurredOn,
    description,
    note,
    sharedPart,
  ]);

  const categoryType = isIncome ? 'income' : 'expense';
  const categories = references.categories.filter(
    (category) => category.deleted_at === null && category.type === categoryType,
  );
  // Switching income/expense falls back to the protected default ("Sin categoría") or the first one.
  const category =
    categories.find((item) => item.id === chosenCategoryId) ??
    categories.find((item) => item.is_protected) ??
    categories[0];
  const categoryId = category?.id ?? 0;
  const shownCategories =
    allCategories || categories.length <= VISIBLE_CATEGORIES + 1
      ? categories
      : categories.filter((item, index) => index < VISIBLE_CATEGORIES || item.id === categoryId);
  const targetAccounts = activeAccounts.filter(
    (account) => account.id !== accountId && account.currency === currency,
  );
  // Falls back to the first compatible account when the source changes and the chosen one no longer fits.
  const targetId = targetAccounts.some((account) => account.id === chosenTargetId)
    ? chosenTargetId
    : (targetAccounts[0]?.id ?? 0);
  const finalDescription =
    description.trim() ||
    (isTransfer
      ? 'Entre mis cuentas'
      : category && !category.is_protected
        ? category.name
        : isIncome
          ? 'Ingreso'
          : 'Gasto');

  const changeCurrency = (next: CurrencyCode) => {
    if (next === currency) return;
    setAmount(reformatMoneyInput(amount, currency, next));
    setSharedPart((current) => ({ ...current, amount: '' }));
  };
  const payWith = (value: string) => {
    const option = cards.find((item) => `card:${item.key}` === value);
    if (option) {
      changeCurrency(option.book.currency);
      setCardKey(option.key);
      return;
    }
    const id = Number(value.replace('account:', ''));
    changeCurrency(accountCurrency(id));
    setCardKey('');
    setAccountId(id);
  };
  const changeEntry = (next: NewEntry) => {
    // A card only pays expenses: leaving them goes back to the account and its currency.
    if (card && next !== 'expense') payWith(`account:${accountId}`);
    setEntry(next);
    setError(null);
    setFieldError(null);
  };

  const submit = async (formEvent: FormEvent) => {
    formEvent.preventDefault();
    // The card fields have their own button and checks.
    if (card || submitting) return;
    setError(null);
    setFieldError(null);
    const selectedAccount = references.accounts.find((account) => account.id === accountId);
    if (!selectedAccount || (isTransfer ? !targetId : !categoryId)) {
      setError(
        isTransfer
          ? 'Selecciona dos cuentas distintas en la misma moneda.'
          : 'Selecciona una cuenta y una categoría compatibles.',
      );
      return;
    }
    const parsed = canonicalMoney(amount, selectedAccount.currency);
    if (!parsed.value) {
      setFieldError({
        field: 'amount',
        message: amount.trim() ? (parsed.error ?? 'Revisa el monto.') : 'Escribe cuánto fue.',
      });
      return;
    }
    if (!occurredOn) {
      setError('Elige cuándo fue.');
      return;
    }
    if (isTransfer) {
      const transfer = {
        source_account_id: accountId,
        target_account_id: targetId,
        amount: parsed.value,
        currency: selectedAccount.currency,
        occurred_on: occurredOn,
        description: finalDescription,
        note: note.trim() || null,
      };
      setSubmitting(true);
      try {
        await onSave(
          event ? transfer : { kind: 'account_transfer' as const, ...transfer },
          event?.id ?? null,
        );
        if (!event) clearDraft(draftKey);
      } catch (caught) {
        const apiError = asApiError(caught);
        const message =
          apiError.code === 'currency_mismatch'
            ? 'Las dos cuentas deben usar la misma moneda.'
            : apiError.status === 409
              ? conflictMessage(apiError.code)
              : apiError.message;
        const field =
          apiError.field === 'amount'
            ? 'amount'
            : apiError.code === 'currency_mismatch' || apiError.field?.endsWith('account_id')
              ? 'target'
              : null;
        if (field) setFieldError({ field, message });
        else setError(message);
      } finally {
        setSubmitting(false);
      }
      return;
    }
    const { shared, error: sharedError } =
      event || isIncome ? {} : parseSharedPart(sharedPart, parsed.value, selectedAccount.currency);
    if (sharedError) {
      setError(sharedError);
      return;
    }
    const payload: ManualFinancialEventCreateRequest = {
      kind: isIncome ? 'manual_income' : 'manual_expense',
      account_id: accountId,
      category_id: categoryId,
      amount: parsed.value,
      currency: selectedAccount.currency,
      occurred_on: occurredOn,
      description: finalDescription,
      note: note.trim() || null,
      ...(shared && { shared }),
    };
    setSubmitting(true);
    try {
      const possibleDuplicate = await onCheckDuplicate(payload, event?.id ?? null);
      if (
        possibleDuplicate &&
        !window.confirm(
          'Existe otro registro con la misma cuenta, fecha, monto, categoría y descripción. ¿Deseas guardarlo de todos modos?',
        )
      ) {
        return;
      }
      if (event) {
        const update: ManualFinancialEventUpdateRequest = {
          account_id: payload.account_id,
          category_id: payload.category_id,
          amount: payload.amount,
          currency: payload.currency,
          occurred_on: payload.occurred_on,
          description: payload.description,
          note: payload.note,
        };
        await onSave(update, event.id);
      } else {
        await onSave(payload, null);
        clearDraft(draftKey);
      }
    } catch (caught) {
      const apiError = asApiError(caught);
      setError(apiError.status === 409 ? conflictMessage(apiError.code) : apiError.message);
    } finally {
      setSubmitting(false);
    }
  };

  const noun = isTransfer ? 'movimiento' : isIncome ? 'ingreso' : 'gasto';
  const accountOptions = activeAccounts.map((account) => ({
    value: `account:${account.id}`,
    label: withCurrency(account.name, account.currency),
  }));

  return (
    <DialogShell
      title={event ? `Editar ${noun}` : '¿Qué anotamos?'}
      description={
        isTransfer
          ? 'Mover plata entre tus cuentas no cuenta como ingreso ni como gasto.'
          : isIncome
            ? 'Monto y dónde lo recibiste. Lo demás es opcional.'
            : 'Monto y con qué pagaste. Lo demás es opcional.'
      }
      onClose={onClose}
      closeDisabled={submitting}
      wide
    >
      <form
        onSubmit={(formEvent) => void submit(formEvent)}
        noValidate
        className="flex flex-col gap-6"
      >
        {!event && (
          <ChoicePills
            label="Tipo de movimiento"
            options={ENTRIES}
            value={entry}
            disabled={submitting}
            onChange={changeEntry}
          />
        )}

        <BaseField
          label="¿Cuánto fue?"
          htmlFor="event-amount"
          error={fieldError?.field === 'amount' ? fieldError.message : null}
        >
          <div className="relative">
            <input
              id="event-amount"
              autoFocus
              value={amount}
              disabled={submitting}
              onChange={(input) => {
                setAmount(formatMoneyInput(input.target.value, currency));
                setFieldError(null);
              }}
              onBlur={() => setAmount(normalizeMoneyInput(amount, currency))}
              inputMode="decimal"
              autoComplete="off"
              placeholder={currency === 'CLP' ? '0' : '0,00'}
              required
              aria-invalid={fieldError?.field === 'amount'}
              aria-describedby={fieldError?.field === 'amount' ? 'event-amount-error' : undefined}
              className={`${INPUT_AMOUNT} ${currency === 'CLP' ? 'pl-10' : 'pr-16'}`}
            />
            <span
              aria-hidden="true"
              className={`pointer-events-none absolute inset-y-0 flex items-center font-semibold text-muted-foreground ${currency === 'CLP' ? 'left-4 text-3xl' : 'right-4'}`}
            >
              {currency === 'CLP' ? '$' : currency}
            </span>
          </div>
        </BaseField>

        <PillField
          legend={
            isTransfer
              ? '¿De qué cuenta sale?'
              : isIncome
                ? '¿Dónde lo recibiste?'
                : '¿Con qué pagaste?'
          }
        >
          <ChoicePills
            options={
              entry === 'expense' && !event
                ? [
                    ...accountOptions,
                    ...cards.map((option) => ({
                      value: `card:${option.key}`,
                      label: option.label,
                    })),
                  ]
                : accountOptions
            }
            value={card ? `card:${card.key}` : `account:${accountId}`}
            disabled={submitting}
            onChange={payWith}
          />
        </PillField>

        {isTransfer ? (
          <PillField legend="¿A qué cuenta llega?">
            {targetAccounts.length === 0 ? (
              <p className="text-muted-foreground">No tienes otra cuenta activa en {currency}.</p>
            ) : (
              <ChoicePills
                options={targetAccounts.map((account) => ({
                  value: String(account.id),
                  label: withCurrency(account.name, account.currency),
                }))}
                value={String(targetId)}
                disabled={submitting}
                onChange={(value) => setTargetId(Number(value))}
              />
            )}
            {fieldError?.field === 'target' && (
              <p role="alert" className="mt-2 font-medium text-rose-700 dark:text-rose-300">
                {fieldError.message}
              </p>
            )}
          </PillField>
        ) : (
          <PillField legend={isIncome ? '¿De dónde vino?' : '¿En qué?'}>
            <ChoicePills
              options={[
                ...shownCategories.map((item) => ({ value: String(item.id), label: item.name })),
                ...(allCategories ? [] : [{ value: 'more', label: 'Otra' }]),
              ]}
              value={String(categoryId)}
              disabled={submitting}
              onChange={(value) =>
                value === 'more' ? setAllCategories(true) : setCategoryId(Number(value))
              }
            />
            {allCategories && (
              <div className="mt-3 flex flex-col">
                <NewCategoryInline
                  token={token}
                  type={categoryType}
                  disabled={submitting}
                  onCreated={(created) => {
                    onCategoryCreated(created);
                    setCategoryId(created.id);
                  }}
                />
              </div>
            )}
          </PillField>
        )}

        <div className="grid gap-x-4 gap-y-5 sm:grid-cols-2">
          <BaseField label="Descripción" htmlFor="event-description">
            <input
              id="event-description"
              value={description}
              disabled={submitting}
              maxLength={200}
              autoComplete="off"
              onChange={(input) => setDescription(input.target.value)}
              placeholder={
                isTransfer
                  ? 'Ej: Ahorro del mes'
                  : isIncome
                    ? 'Ej: Pago de sueldo'
                    : 'Ej: Compra del supermercado'
              }
              className={INPUT}
            />
          </BaseField>
          <BaseField label="¿Cuándo?" htmlFor="occurred-on">
            <input
              id="occurred-on"
              type="date"
              value={occurredOn}
              disabled={submitting}
              onChange={(input) => setOccurredOn(input.target.value)}
              required
              className={INPUT}
            />
          </BaseField>
        </div>

        {!event && entry === 'expense' && (
          <SharedPartFields
            token={token}
            draft={sharedPart}
            total={amount}
            currency={currency}
            disabled={submitting}
            onChange={setSharedPart}
          />
        )}

        {card ? (
          <CardPurchaseForm
            key={card.key}
            embedded
            books={cards}
            selectedKey={card.key}
            hideBookSelect
            categories={categories}
            onCategoryCreated={onCategoryCreated}
            submitLabel="Guardar gasto"
            fields={{
              amount,
              categoryId,
              occurredOn,
              description: finalDescription,
              sharedPart,
            }}
            onSaved={(saved) => {
              clearDraft(draftKey);
              onCardPurchaseSaved(saved);
            }}
            onCancel={onClose}
          />
        ) : (
          <>
            <details open={Boolean(note) || undefined}>
              <summary className={`cursor-pointer py-2.5 ${BUTTON_TEXT}`}>Agregar una nota</summary>
              <textarea
                id="event-note"
                aria-label="Nota"
                value={note}
                disabled={submitting}
                maxLength={500}
                onChange={(input) => setNote(input.target.value)}
                rows={2}
                className={`${INPUT} mt-2 h-auto resize-y py-3`}
              />
            </details>
            {error && (
              <p role="alert" className="font-medium text-rose-700 dark:text-rose-300">
                {error}
              </p>
            )}
            {!event && (
              <p className="text-sm text-muted-foreground">
                Si cierras antes de guardar, dejamos el borrador.
              </p>
            )}
            <DialogActions>
              <button
                type="submit"
                disabled={
                  submitting || (isTransfer ? targetAccounts.length === 0 : categories.length === 0)
                }
                className={`${BUTTON_PRIMARY} min-h-14 sm:flex-1`}
              >
                {submitting ? 'Guardando…' : event ? 'Guardar cambios' : `Guardar ${noun}`}
              </button>
            </DialogActions>
          </>
        )}
      </form>
    </DialogShell>
  );
}

function PillField({ legend, children }: { legend: string; children: ReactNode }) {
  return (
    <fieldset className="min-w-0">
      <legend className="mb-2 font-semibold text-foreground">{legend}</legend>
      {children}
    </fieldset>
  );
}

function EventDetailDialog({
  event,
  references,
  onClose,
  onEdit,
  onOpenRelated,
  onMutate,
}: {
  event: FinancialEvent;
  references: References;
  onClose: () => void;
  onEdit: () => void;
  onOpenRelated: (id: number) => void;
  onMutate: (
    action: 'reconcile' | CorrectionAction,
    data: {
      reference?: string | null;
      occurred_on?: string;
      description?: string;
      idempotency_key?: string;
    },
  ) => Promise<FinancialEvent>;
}) {
  const [action, setAction] = useState<'reconcile' | CorrectionAction | null>(null);
  const [reference, setReference] = useState('');
  const [occurredOn, setOccurredOn] = useState(localToday());
  const [description, setDescription] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const correctionKeyRef = useRef(createRequestKey());
  const isManual =
    event.kind === 'manual_income' ||
    event.kind === 'manual_expense' ||
    event.kind === 'account_transfer';
  const isCorrection =
    event.kind === 'refund' || event.kind === 'reversal' || event.kind === 'adjustment';
  const accountIsActive = event.account_postings.every((posting) =>
    references.accounts.some(
      (account) => account.id === posting.account_id && account.archived_at === null,
    ),
  );
  const categoryIsActive = event.result_postings.every((posting) =>
    references.categories.some(
      (category) => category.id === posting.category_id && category.deleted_at === null,
    ),
  );
  const canEdit =
    isManual &&
    !sharedDebt(event) &&
    event.reconciliation_status === 'unreconciled' &&
    accountIsActive &&
    categoryIsActive;

  const beginAction = (nextAction: 'reconcile' | CorrectionAction) => {
    if (nextAction !== 'reconcile') correctionKeyRef.current = createRequestKey();
    setError(null);
    setAction(nextAction);
  };

  const confirmAction = async () => {
    if (!action) return;
    if (action !== 'reconcile' && !description.trim()) {
      setError('Cuéntanos brevemente qué ocurrió.');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await onMutate(
        action,
        action === 'reconcile'
          ? { reference }
          : { occurred_on: occurredOn, description, idempotency_key: correctionKeyRef.current },
      );
    } catch (caught) {
      const apiError = asApiError(caught);
      setError(
        apiError.status === 409
          ? conflictMessage(apiError.code)
          : apiError.status === 422
            ? 'Revisa la fecha y la descripción de la corrección.'
            : apiError.message,
      );
    } finally {
      setSubmitting(false);
    }
  };

  const money = primaryMoney(event);
  const shared = sharedLabel(event, references);
  const resultType = event.result_postings[0]?.type;
  const eventLabel =
    resultType === 'income'
      ? 'Ingreso'
      : resultType === 'expense'
        ? 'Gasto'
        : KIND_LABELS[event.kind];
  // Expenses stay neutral: red is reserved for overdue amounts.
  const amountTone =
    resultType === 'income' ? 'text-emerald-700 dark:text-emerald-300' : 'text-foreground';
  const isReviewed = event.reconciliation_status === 'reconciled';
  // Shown next to the active action so it is visible without scrolling the dialog.
  const errorAlert = error && (
    <p
      role="alert"
      className="rounded-lg border border-rose-300 bg-rose-50 px-3 py-2 text-sm text-rose-800 dark:border-rose-800 dark:bg-rose-950/30 dark:text-rose-300"
    >
      {error}
    </p>
  );
  const correctionTitle =
    action === 'reverse'
      ? 'Anular este registro'
      : action === 'refund'
        ? 'Registrar una devolución'
        : 'Corregir este registro';

  return (
    <DialogShell
      title={event.description}
      description={`${eventLabel} · ${formatDate(event.occurred_on)}`}
      onClose={onClose}
      closeDisabled={submitting}
    >
      <div className="flex flex-col gap-5">
        {event.duplicate_warning && (
          <p className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-300">
            Parece que ya existe un registro igual. Revísalo antes de continuar.
          </p>
        )}
        {!action && errorAlert}

        <div className="flex items-center justify-between gap-4 rounded-lg border border-border bg-muted/20 p-4">
          <div>
            <p className="text-xs font-semibold text-muted-foreground">{eventLabel}</p>
            <p className={`mt-1 text-2xl font-bold ${amountTone}`}>
              {money ? formatMoney(money.amount, money.currency) : 'Sin monto'}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              {instrumentLabel(event, references)}
            </p>
          </div>
          <span
            className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-bold ${
              isReviewed
                ? 'bg-teal-100 text-teal-800 dark:bg-teal-950 dark:text-teal-300'
                : 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300'
            }`}
          >
            {isReviewed ? 'Revisado' : 'Por revisar'}
          </span>
        </div>

        <dl className="grid grid-cols-1 gap-x-5 gap-y-3 text-sm sm:grid-cols-2">
          <DetailTerm label="Fecha" value={formatDate(event.occurred_on)} />
          <DetailTerm label="Cuenta o producto" value={instrumentLabel(event, references)} />
          <DetailTerm label="Categoría" value={categoryLabel(event, references)} />
          {shared && <DetailTerm label="Parte de otra persona" value={shared} />}
          {event.note && <DetailTerm label="Nota" value={event.note} />}
        </dl>

        {!isReviewed ? (
          <section className="rounded-lg border border-primary/30 bg-primary/5 p-4">
            <div className="flex items-start gap-3">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary/10 text-sm font-bold text-primary">
                ✓
              </span>
              <div className="min-w-0 flex-1">
                <h3 className="text-sm font-bold text-foreground">
                  ¿Este movimiento aparece correctamente en tu cuenta?
                </h3>
                <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                  Compáralo con tu banco o comprobante. Si el monto y la fecha coinciden, márcalo
                  como revisado.
                </p>
                {action !== 'reconcile' && (
                  <button
                    type="button"
                    onClick={() => beginAction('reconcile')}
                    className="mt-3 rounded-lg bg-primary px-3.5 py-2 text-sm font-bold text-primary-foreground transition-colors hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    Sí, está correcto
                  </button>
                )}
              </div>
            </div>

            {action === 'reconcile' && (
              <div className="mt-4 border-t border-primary/20 pt-4">
                <FormField label="Comprobante o nota (opcional)" htmlFor="reconciliation-reference">
                  <input
                    id="reconciliation-reference"
                    value={reference}
                    maxLength={120}
                    onChange={(input) => setReference(input.target.value)}
                    placeholder="Ej: transferencia 1234"
                    className={FIELD_CLASS}
                  />
                </FormField>
                <div className="mt-3">{errorAlert}</div>
                <div className="mt-3 flex justify-end gap-2">
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => {
                      setAction(null);
                      setError(null);
                    }}
                    className="rounded-lg border border-input bg-background px-3 py-2 text-sm font-semibold text-foreground hover:bg-muted disabled:opacity-50"
                  >
                    Volver
                  </button>
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => void confirmAction()}
                    className="rounded-lg bg-primary px-3 py-2 text-sm font-bold text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
                  >
                    {submitting ? 'Guardando…' : 'Marcar como revisado'}
                  </button>
                </div>
              </div>
            )}
          </section>
        ) : (
          <div className="flex items-start gap-3 rounded-lg border border-teal-200 bg-teal-50 p-4 text-teal-800 dark:border-teal-800 dark:bg-teal-950/30 dark:text-teal-300">
            <span className="font-bold">✓</span>
            <div>
              <p className="text-sm font-bold">Movimiento revisado</p>
              <p className="mt-0.5 text-xs">
                Confirmaste que coincide con tu cuenta o comprobante.
              </p>
              {event.reconciliation_reference && (
                <p className="mt-1 text-xs">Nota: {event.reconciliation_reference}</p>
              )}
            </div>
          </div>
        )}

        <details className="rounded-lg border border-border">
          <summary className="cursor-pointer px-4 py-3 text-sm font-semibold text-foreground">
            Necesito corregir este registro
          </summary>
          <div className="border-t border-border px-4 py-4">
            <p className="text-xs leading-relaxed text-muted-foreground">
              Edita los datos si aún no lo has revisado, o registra una corrección para mantener el
              historial claro.
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              {canEdit && (
                <button
                  type="button"
                  onClick={onEdit}
                  className="rounded-lg border border-input px-3 py-2 text-sm font-semibold text-foreground hover:bg-muted"
                >
                  Editar datos
                </button>
              )}
              <button
                type="button"
                onClick={() => beginAction('reverse')}
                className="rounded-lg border border-input px-3 py-2 text-sm font-semibold text-foreground hover:bg-muted"
              >
                Anular registro
              </button>
              {(event.kind === 'manual_expense' || event.kind === 'card_purchase') && (
                <button
                  type="button"
                  onClick={() => beginAction('refund')}
                  className="rounded-lg border border-input px-3 py-2 text-sm font-semibold text-foreground hover:bg-muted"
                >
                  Registrar devolución
                </button>
              )}
              {!isCorrection && (
                <button
                  type="button"
                  onClick={() => beginAction('adjust')}
                  className="rounded-lg border border-input px-3 py-2 text-sm font-semibold text-foreground hover:bg-muted"
                >
                  Otra corrección
                </button>
              )}
            </div>
          </div>
        </details>

        {action && action !== 'reconcile' && (
          <div className="rounded-lg border border-border bg-muted/30 p-4">
            <h4 className="text-sm font-bold text-foreground">{correctionTitle}</h4>
            <p className="mt-1 text-xs text-muted-foreground">
              El registro original se conservará para que puedas entender qué ocurrió.
            </p>
            <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-[10rem_minmax(0,1fr)]">
              <FormField label="Fecha" htmlFor="correction-date">
                <input
                  id="correction-date"
                  type="date"
                  value={occurredOn}
                  onChange={(input) => setOccurredOn(input.target.value)}
                  className={FIELD_CLASS}
                />
              </FormField>
              <FormField label="Cuéntanos qué pasó" htmlFor="correction-description">
                <input
                  id="correction-description"
                  value={description}
                  maxLength={200}
                  onChange={(input) => setDescription(input.target.value)}
                  placeholder="Ej: registré el monto equivocado"
                  className={FIELD_CLASS}
                />
              </FormField>
            </div>
            <div className="mt-3">{errorAlert}</div>
            <div className="mt-3 flex justify-end gap-2">
              <button
                type="button"
                disabled={submitting}
                onClick={() => {
                  setAction(null);
                  setError(null);
                }}
                className="rounded-lg border border-input px-3 py-2 text-sm font-semibold text-foreground hover:bg-muted"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={() => void confirmAction()}
                className="rounded-lg bg-primary px-3 py-2 text-sm font-bold text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
              >
                {submitting ? 'Guardando…' : 'Guardar corrección'}
              </button>
            </div>
          </div>
        )}

        <details className="rounded-lg border border-border/70">
          <summary className="cursor-pointer px-4 py-3 text-xs font-semibold text-muted-foreground">
            Ver detalles contables
          </summary>
          <div className="space-y-2 border-t border-border px-4 py-4">
            <p className="mb-3 text-xs text-muted-foreground">
              Información técnica usada para calcular saldos e historial.
            </p>
            {event.account_postings.map((posting) => (
              <ComponentRow
                key={`account-${posting.id}`}
                label={posting.direction === 'inflow' ? 'Entrada de dinero' : 'Salida de dinero'}
                detail={
                  references.accounts.find((account) => account.id === posting.account_id)?.name ??
                  `Cuenta #${posting.account_id}`
                }
                amount={posting.amount}
                currency={posting.currency}
              />
            ))}
            {event.result_postings.map((posting) => (
              <ComponentRow
                key={`result-${posting.id}`}
                label={`${posting.type === 'income' ? 'Ingreso' : 'Gasto'} · ${componentLabel(posting.component)}`}
                detail={
                  references.categories.find((category) => category.id === posting.category_id)
                    ?.name ?? `Categoría #${posting.category_id}`
                }
                amount={posting.amount}
                currency={posting.currency}
              />
            ))}
            {event.card_postings.map((posting) => (
              <ComponentRow
                key={`card-${posting.id}`}
                label={
                  posting.direction === 'increase'
                    ? 'Aumenta la deuda de la tarjeta'
                    : 'Disminuye la deuda de la tarjeta'
                }
                detail={cardBookLabel(posting.card_currency_book_id, references)}
                amount={posting.amount}
                currency={posting.currency}
              />
            ))}
            {event.loan_postings.map((posting) => (
              <ComponentRow
                key={`loan-${posting.id}`}
                label={
                  sharedDebt(event)
                    ? 'Lo que te deben'
                    : posting.direction === 'increase'
                      ? 'Aumenta la deuda'
                      : 'Disminuye la deuda'
                }
                detail={
                  references.loans.find((loan) => loan.id === posting.loan_id)?.name ??
                  `Préstamo #${posting.loan_id}`
                }
                amount={posting.principal_amount}
                currency={posting.currency}
              />
            ))}
            <p className="pt-2 text-xs text-muted-foreground">{impactLabel(event)}</p>
            {event.original_event_id && (
              <button
                type="button"
                onClick={() => onOpenRelated(event.original_event_id!)}
                className="text-xs font-semibold text-primary hover:underline"
              >
                Ver el registro relacionado #{event.original_event_id}
              </button>
            )}
          </div>
        </details>
      </div>
    </DialogShell>
  );
}

function FormField({
  label,
  htmlFor,
  children,
}: {
  label: string;
  htmlFor: string;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={htmlFor} className="text-xs font-bold text-popover-foreground">
        {label}
      </label>
      {children}
    </div>
  );
}

function DetailTerm({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-xs font-semibold text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 text-sm text-foreground">{value}</dd>
    </div>
  );
}

function ComponentRow({
  label,
  detail,
  amount,
  currency,
}: {
  label: string;
  detail: string;
  amount: string;
  currency: CurrencyCode;
}) {
  return (
    <div className="flex flex-col justify-between gap-1 rounded-lg border border-border px-3 py-2 text-sm sm:flex-row sm:items-center">
      <div>
        <p className="font-semibold text-foreground">{label}</p>
        <p className="text-xs text-muted-foreground">{detail}</p>
      </div>
      <p className="font-bold text-foreground">{formatMoney(amount, currency)}</p>
    </div>
  );
}

function primaryMoney(
  event: FinancialEvent | null,
): { amount: string; currency: CurrencyCode } | null {
  if (!event) return null;
  const account = event.account_postings[0];
  const result = event.result_postings[0];
  const shared = sharedDebt(event);
  if (shared) {
    // The whole expense, not only the part that is mine.
    const own = event.result_postings.filter(
      (item) => item.component === 'manual' || item.component === 'purchase',
    );
    return {
      amount: sumAmounts([shared.principal_amount, ...own.map((item) => item.amount)]),
      currency: shared.currency,
    };
  }
  if (
    (event.kind === 'manual_income' ||
      event.kind === 'manual_expense' ||
      event.kind === 'card_purchase') &&
    result
  ) {
    return { amount: result.amount, currency: result.currency };
  }
  if (event.kind === 'reversal' && event.card_postings.length && event.loan_postings.length) {
    // Undoes a shared purchase: the whole amount, like the purchase itself.
    return {
      amount: sumAmounts(event.card_postings.map((item) => item.amount)),
      currency: event.card_postings[0].currency,
    };
  }
  if (account) return { amount: account.amount, currency: account.currency };
  if (result) return { amount: result.amount, currency: result.currency };
  const card = event.card_postings[0];
  if (card) return { amount: card.amount, currency: card.currency };
  const loan = event.loan_postings[0];
  return loan ? { amount: loan.principal_amount, currency: loan.currency } : null;
}

function instrumentLabel(event: FinancialEvent, references: References): string {
  const accountName = (id: number) =>
    references.accounts.find((item) => item.id === id)?.name ?? `Cuenta #${id}`;
  if (event.kind === 'account_transfer') {
    const source = event.account_postings.find((posting) => posting.direction === 'outflow');
    const target = event.account_postings.find((posting) => posting.direction === 'inflow');
    if (source && target)
      return `De ${accountName(source.account_id)} a ${accountName(target.account_id)}`;
  }
  const labels = [
    ...event.account_postings.map((posting) => accountName(posting.account_id)),
    ...event.card_postings.map((posting) =>
      cardBookLabel(posting.card_currency_book_id, references),
    ),
    // The debt of a shared expense repeats its description, so the row shows the person instead.
    ...(sharedDebt(event) ? [] : event.loan_postings).map(
      (posting) =>
        references.loans.find((item) => item.id === posting.loan_id)?.name ??
        `Préstamo #${posting.loan_id}`,
    ),
  ];
  return [...new Set(labels)].join(', ') || 'Sin cuenta';
}

function cardBookLabel(bookId: number, references: References): string {
  const book = references.books.find((item) => item.id === bookId);
  const card = book ? references.cards.find((item) => item.id === book.card_id) : null;
  return card && book ? withCurrency(card.alias, book.currency) : `Tarjeta/libro #${bookId}`;
}

function categoryLabel(event: FinancialEvent, references: References): string {
  const posting = event.result_postings[0];
  if (event.kind === 'account_transfer') return 'Transferencia';
  if (!posting) return 'No aplica';
  return (
    references.categories.find((category) => category.id === posting.category_id)?.name ??
    `Categoría #${posting.category_id}`
  );
}

function impactLabel(event: FinancialEvent): string {
  if (event.kind === 'card_payment') return 'Caja y obligación; no es gasto';
  if (event.kind === 'opening_debt') return 'Deuda que ya existía; no es gasto';
  if (sharedDebt(event)) return 'Tu parte es gasto; el resto te lo deben';
  if (event.kind === 'loan_disbursement') {
    return event.result_postings.length
      ? 'Gasto financiado con deuda'
      : 'Caja y principal; no es ingreso';
  }
  if (event.kind === 'loan_payment') return 'Caja, principal y costos';
  if (event.kind === 'card_cash_advance') return 'Caja y deuda de tarjeta; no es ingreso';
  if (event.kind === 'account_transfer') return 'Transferencia entre cuentas';
  if (event.kind === 'refund' || event.kind === 'reversal' || event.kind === 'adjustment')
    return 'Corrección trazable';
  return event.result_postings[0]?.type === 'income' ? 'Resultado: ingreso' : 'Resultado: gasto';
}

function componentLabel(component: string): string {
  const labels: Record<string, string> = {
    manual: 'manual',
    interest: 'interés',
    insurance: 'seguro',
    fee: 'comisión',
    other: 'otro costo',
    purchase: 'compra',
  };
  return labels[component] ?? component;
}

function formatDate(value: string): string {
  const [year, month, day] = value.split('-');
  return `${day}-${month}-${year}`;
}

function conflictMessage(code: string): string {
  const messages: Record<string, string> = {
    reconciled_event_locked:
      'Un registro revisado ya no se puede editar. Crea una corrección para mantener el historial.',
    specialized_event_locked: 'Este registro debe corregirse desde las opciones disponibles.',
    shared_event_locked:
      'Este gasto tiene una parte de otra persona. Anúlalo y regístralo de nuevo.',
    shared_debt_has_payments:
      'La otra persona ya te pagó algo. Anula primero ese pago y después este gasto.',
    opening_debt_locked: 'Para sacar esta deuda, cancélala en Deudas y préstamos.',
    event_already_reconciled: 'El registro ya fue marcado como revisado.',
    event_already_corrected: 'El registro ya tiene una corrección asociada.',
    event_not_refundable: 'Este registro no permite crear una devolución.',
    event_not_adjustable: 'No es posible volver a corregir una corrección.',
    prepayment_schedule_has_later_payments:
      'Primero anula los pagos de cuotas posteriores a este prepago.',
  };
  return messages[code] ?? 'Esta acción no está disponible para el registro actual.';
}

function XIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      {...props}
    >
      <path d="M18 6 6 18" />
      <path d="m6 6 12 12" />
    </svg>
  );
}

function FilterIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      {...props}
    >
      <path d="M4 6h16" />
      <path d="M7 12h10" />
      <path d="M10 18h4" />
    </svg>
  );
}

function ChevronDownIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      {...props}
    >
      <path d="m6 9 6 6 6-6" />
    </svg>
  );
}

function ChevronRightIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      {...props}
    >
      <path d="m9 18 6-6-6-6" />
    </svg>
  );
}
