import { useEffect, useId, useRef, useState } from 'react';
import type { FormEvent, ReactNode, SVGProps } from 'react';
import type {
  CardCurrencyBook,
  CreateFinancialEventRequest,
  CurrencyCode,
  FinancialAccount,
  FinancialCard,
  FinancialCategorySummary,
  FinancialCategory,
  FinancialEvent,
  FinancialEventKind,
  FinancialMonthlySummary,
  FinancialTransactionSummary,
  LoanObligation,
  ManualFinancialEventCreateRequest,
  ManualFinancialEventUpdateRequest,
} from '@finance-ready/shared-types';
import { Card } from '@finance-ready/ui-kit';
import { useAuth } from '../auth/useAuth';
import { listAllAccounts } from '../banks/banksApi';
import { listAllCards, listCurrencyBooks } from '../cards/cardsApi';
import { CardPurchaseForm } from '../cards/CardPurchaseForm';
import { useCreditBooks } from '../cards/creditBooks';
import { listAllLoans } from '../loans/loansApi';
import { DialogShell } from '../shell/DialogShell';
import { getFinancialPreferences } from '../settings/settingsApi';
import { listAllCategories } from '../transactions/categoriesApi';
import { NewCategoryInline } from '../transactions/NewCategoryInline';
import {
  canonicalMoney,
  formatCanonicalMoneyInput,
  formatMoney,
  formatMoneyInput,
  normalizeMoneyInput,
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
};

type CorrectionAction = 'reverse' | 'refund' | 'adjust';

const EMPTY_REFERENCES: References = {
  accounts: [],
  categories: [],
  cards: [],
  books: [],
  loans: [],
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
  refund: 'Devolución',
  reversal: 'Reverso',
  adjustment: 'Ajuste',
};

const RESULT_FILTERS: Array<{
  value: Filters['result'];
  label: string;
  dotClass: string;
  activeClass: string;
}> = [
  {
    value: '',
    label: 'Todos',
    dotClass: 'bg-muted-foreground/55',
    activeClass: 'border-primary/50 bg-primary/10 text-primary',
  },
  {
    value: 'income',
    label: 'Ingresos',
    dotClass: 'bg-emerald-500',
    activeClass: 'border-emerald-500/50 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
  },
  {
    value: 'expense',
    label: 'Gastos',
    dotClass: 'bg-slate-500',
    activeClass: 'border-slate-500/50 bg-slate-500/10 text-foreground',
  },
  {
    value: 'loans',
    label: 'Préstamos',
    dotClass: 'bg-amber-500',
    activeClass: 'border-amber-500/50 bg-amber-500/10 text-amber-800 dark:text-amber-300',
  },
];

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
  if (cursor) result.cursor = cursor;
  return result;
}

function filtersToSummaryApi(filters: Filters): FinancialSummaryFilters {
  const result = filtersToApi(filters);
  delete result.limit;
  delete result.cursor;
  return result;
}

// The period lives in the month selector, so it does not count as a "more filters" item.
function detailedFilterCount(filters: Filters): number {
  return Object.entries(filters).filter(
    ([key, value]) => key !== 'result' && key !== 'from' && key !== 'to' && Boolean(value),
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
  const [accounts, categories, cards, loans] = await Promise.all([
    listAllAccounts(token),
    listAllCategories(token),
    listAllCards(token),
    listAllLoans(token),
  ]);
  const bookPages = await Promise.all(cards.map((card) => listCurrencyBooks(token, card.id)));
  return { accounts, categories, cards, loans, books: bookPages.flatMap((page) => page.items) };
}

function createRequestKey(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') return globalThis.crypto.randomUUID();
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

export function FinanzasPage() {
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
  const [editor, setEditor] = useState<'create' | FinancialEvent | null>(null);
  const [selectedEvent, setSelectedEvent] = useState<FinancialEvent | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const createTriggerRef = useRef<HTMLButtonElement>(null);

  const filterKey = JSON.stringify(filters);

  const [referencesAttempt, setReferencesAttempt] = useState(0);
  useEffect(() => {
    if (!token) return;
    let active = true;
    loadReferences(token)
      .then((loaded) => {
        if (active) setReferences(loaded);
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

  const summaryRequest = `${filterKey}|${reloadKey}|${summaryReloadKey}`;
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
    void getFinancialSummary(token, filtersToSummaryApi(JSON.parse(filterKey) as Filters))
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
  }, [token, logout, filterKey, reloadKey, summaryReloadKey]);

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

  const activeAccounts = references.accounts.filter((account) => account.archived_at === null);
  // Transfers need no categories, so accounts alone unlock the dialog.
  const canCreate = activeAccounts.length > 0;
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

  return (
    <div className="flex flex-col gap-6 pb-20 sm:pb-0">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:gap-4">
          <h2 className="text-2xl font-bold text-foreground">Finanzas</h2>
          <div
            role="group"
            aria-label="Período"
            className="flex items-center justify-between rounded-lg border border-border bg-card sm:justify-start"
          >
            <button
              type="button"
              onClick={() => goToMonth(-1)}
              disabled={listBusy}
              aria-label="Mes anterior"
              className="flex h-10 w-11 items-center justify-center rounded-lg text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
            >
              <ChevronRightIcon className="h-4 w-4 rotate-180" aria-hidden="true" />
            </button>
            <span
              aria-live="polite"
              className="min-w-36 px-1 text-center text-sm font-semibold text-foreground"
            >
              {month
                ? capitalize(formatMonth(month))
                : allHistory
                  ? 'Todo el historial'
                  : 'Período personalizado'}
            </span>
            <button
              type="button"
              onClick={() => goToMonth(1)}
              disabled={listBusy}
              aria-label="Mes siguiente"
              className="flex h-10 w-11 items-center justify-center rounded-lg text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
            >
              <ChevronRightIcon className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
          {/* Quick overall view: everything that came in, went out and loan movements, without a period. */}
          <button
            type="button"
            onClick={toggleAllHistory}
            disabled={listBusy}
            aria-pressed={allHistory}
            className={`h-10 rounded-lg border px-3 text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 ${
              allHistory
                ? 'border-primary bg-primary/10 text-foreground'
                : 'border-border bg-card text-muted-foreground hover:text-foreground'
            }`}
          >
            {allHistory ? 'Ver este mes' : 'Ver todo'}
          </button>
        </div>
        {/* Fixed at the bottom on mobile so registering stays one tap away while scrolling. */}
        <button
          ref={createTriggerRef}
          type="button"
          onClick={() => setEditor('create')}
          disabled={referencesLoading || !canCreate}
          title={
            !canCreate && !referencesLoading ? 'Necesitas al menos una cuenta activa' : undefined
          }
          className="fixed inset-x-4 bottom-4 z-30 flex h-12 items-center justify-center rounded-lg bg-primary px-4 text-sm font-bold text-primary-foreground shadow-sm transition-colors hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50 sm:static sm:h-10 sm:shrink-0 sm:shadow-none"
        >
          Registrar movimiento
        </button>
      </div>

      {feedback && (
        <div
          role="status"
          className="flex items-start justify-between gap-3 rounded-lg border border-teal-200 bg-teal-50 px-4 py-3 text-sm text-teal-800 dark:border-teal-800 dark:bg-teal-950/30 dark:text-teal-300"
        >
          <span>{feedback}</span>
          <button type="button" onClick={() => setFeedback(null)} aria-label="Cerrar mensaje">
            <XIcon className="h-4 w-4" />
          </button>
        </div>
      )}

      {referencesError && (
        <div
          role="alert"
          className="rounded-lg border border-rose-300 bg-rose-50 p-4 text-sm text-rose-800 dark:border-rose-800 dark:bg-rose-950/30 dark:text-rose-300"
        >
          <p>{referencesError}</p>
          <button
            type="button"
            onClick={() => {
              setReferencesLoading(true);
              setReferencesError(null);
              setReferencesAttempt((value) => value + 1);
            }}
            className="mt-2 font-bold underline"
          >
            Reintentar carga de productos
          </button>
        </div>
      )}

      <FinancialSummary
        summary={summary}
        categories={references.categories}
        primaryCurrency={preferences?.currency ?? 'CLP'}
        loading={summaryLoading}
        error={summaryError}
        analysisOpen={analysisOpen}
        onToggleAnalysis={() => setAnalysisOpen((open) => !open)}
        onRetry={() => setSummaryReloadKey((value) => value + 1)}
      />

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div
          role="group"
          aria-label="Filtrar movimientos"
          className="flex max-w-full gap-2 overflow-x-auto pb-1 sm:pb-0"
        >
          {RESULT_FILTERS.map((option) => {
            const selected = filters.result === option.value;
            return (
              <button
                key={option.label}
                type="button"
                aria-pressed={selected}
                disabled={listBusy}
                onClick={() => setFilters((current) => ({ ...current, result: option.value }))}
                className={`inline-flex h-9 shrink-0 items-center gap-2 rounded-full border px-3.5 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-60 ${
                  selected
                    ? option.activeClass
                    : 'border-border bg-background text-muted-foreground hover:bg-muted/70 hover:text-foreground'
                }`}
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${option.dotClass}`}
                  aria-hidden="true"
                />
                {option.label}
              </button>
            );
          })}
        </div>

        <button
          type="button"
          onClick={() => setFiltersOpen((current) => !current)}
          aria-expanded={filtersOpen}
          aria-controls="financial-filters-panel"
          className={`inline-flex h-9 self-start items-center justify-center gap-2 rounded-lg border px-3.5 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:self-auto ${
            filtersOpen
              ? 'border-primary/50 bg-primary/10 text-primary'
              : 'border-input bg-background text-foreground hover:bg-muted'
          }`}
        >
          <FilterIcon className="h-4 w-4" aria-hidden="true" />
          Más filtros
          {activeDetailedFilters > 0 && (
            <span className="flex min-w-5 items-center justify-center rounded-full bg-primary px-1.5 py-0.5 text-[10px] font-bold leading-none text-primary-foreground">
              {activeDetailedFilters}
            </span>
          )}
        </button>
      </div>

      {filtersOpen && (
        <FiltersPanel
          id="financial-filters-panel"
          filters={filters}
          references={references}
          disabled={listBusy}
          onChange={setFilters}
          onClose={() => setFiltersOpen(false)}
        />
      )}

      <Card className="overflow-hidden">
        {eventsLoading ? (
          <div role="status" className="p-8 text-center text-sm text-muted-foreground">
            Cargando movimientos…
          </div>
        ) : eventsError && events.length === 0 ? (
          <div role="alert" className="p-8 text-center">
            <p className="text-sm text-rose-700 dark:text-rose-300">{eventsError}</p>
            <button
              type="button"
              onClick={() => setReloadKey((value) => value + 1)}
              className="mt-3 rounded-lg border border-input px-3 py-2 text-sm font-semibold text-foreground hover:bg-muted"
            >
              Reintentar
            </button>
          </div>
        ) : events.length === 0 ? (
          <div className="p-8 text-center">
            <p className="text-sm font-semibold text-foreground">
              No hay movimientos en este período
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              Cambia de mes, ajusta los filtros o registra un movimiento.
            </p>
          </div>
        ) : (
          <EventList events={events} references={references} onOpen={setSelectedEvent} />
        )}

        {events.length > 0 && (
          <div className="flex flex-col gap-3 border-t border-border px-4 py-3 text-center sm:flex-row sm:items-center sm:justify-between sm:px-5">
            <p className="text-xs text-muted-foreground">
              {events.length} {events.length === 1 ? 'movimiento' : 'movimientos'}
            </p>
            {(hasMore || loadingMore) && (
              <div>
                <button
                  type="button"
                  disabled={loadingMore}
                  onClick={() => void loadMore()}
                  className="rounded-lg border border-input bg-background px-4 py-2 text-sm font-semibold text-foreground hover:bg-muted disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {loadingMore ? 'Cargando…' : 'Cargar más'}
                </button>
                {eventsError && (
                  <p role="alert" className="mt-2 text-xs text-rose-700 dark:text-rose-300">
                    {eventsError}
                  </p>
                )}
              </div>
            )}
          </div>
        )}
      </Card>

      {editor && (
        <ManualEventDialog
          event={editor === 'create' ? null : editor}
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
          onCardPurchaseSaved={() => {
            setEditor(null);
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
                  <optgroup label="Préstamos y deudas">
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

function FinancialSummary({
  summary,
  categories,
  primaryCurrency,
  loading,
  error,
  analysisOpen,
  onToggleAnalysis,
  onRetry,
}: {
  summary: FinancialTransactionSummary | null;
  categories: FinancialCategory[];
  primaryCurrency: CurrencyCode;
  loading: boolean;
  error: string | null;
  analysisOpen: boolean;
  onToggleAnalysis: () => void;
  onRetry: () => void;
}) {
  if (loading) {
    return (
      <Card className="p-4 sm:p-5" aria-label="Resumen del período" aria-busy="true">
        <div className="h-7 w-40 animate-pulse rounded bg-muted" />
        <div className="mt-3 h-4 w-56 animate-pulse rounded bg-muted" />
      </Card>
    );
  }

  if (error) {
    return (
      <Card className="p-5" role="alert">
        <p className="text-sm font-semibold text-foreground">
          No pudimos cargar el resumen del período.
        </p>
        <p className="mt-1 text-xs text-muted-foreground">{error}</p>
        <button
          type="button"
          onClick={onRetry}
          className="mt-3 rounded-lg border border-input px-3 py-2 text-sm font-semibold text-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          Reintentar resumen
        </button>
      </Card>
    );
  }

  const groups = summary?.groups.filter((group) => group.event_count > 0) ?? [];
  if (groups.length === 0) {
    return (
      <Card className="p-5 text-center">
        <p className="text-sm font-semibold text-foreground">
          Sin ingresos ni gastos en este período
        </p>
      </Card>
    );
  }

  const primary = groups.find((group) => group.currency === primaryCurrency) ?? groups[0];
  const others = groups.filter((group) => group !== primary);
  const overspent = primary.result_net.startsWith('-');

  return (
    <section aria-labelledby="financial-summary-title" className="flex flex-col gap-4">
      <Card className="overflow-hidden">
        <div className="flex flex-col gap-4 p-4 sm:flex-row sm:items-end sm:justify-between sm:p-5">
          <div>
            <h3 id="financial-summary-title" className="text-sm text-muted-foreground">
              {overspent ? 'Gastaste más de lo que entró' : 'Te quedan'}
            </h3>
            <p className="mt-1 text-2xl font-bold tabular-nums text-foreground">
              {formatMoney(primary.result_net.replace(/^-/, ''), primary.currency)}
            </p>
          </div>
          <dl className="grid grid-cols-2 gap-x-6 gap-y-1 text-sm sm:text-right">
            <dt className="flex items-center gap-2 text-muted-foreground sm:justify-end">
              <span className="h-2 w-2 rounded-full bg-emerald-600" aria-hidden="true" />
              Entró
            </dt>
            <dd className="text-right font-semibold tabular-nums text-foreground">
              {formatMoney(primary.income, primary.currency)}
            </dd>
            <dt className="flex items-center gap-2 text-muted-foreground sm:justify-end">
              <span className="h-2 w-2 rounded-full bg-slate-500" aria-hidden="true" />
              Gastaste
            </dt>
            <dd className="text-right font-semibold tabular-nums text-foreground">
              {formatMoney(primary.expense, primary.currency)}
            </dd>
          </dl>
        </div>
        {others.map((group) => (
          <p key={group.currency} className="px-4 pb-3 text-xs text-muted-foreground sm:px-5">
            En {group.currency}: entró {formatMoney(group.income, group.currency)} y gastaste{' '}
            {formatMoney(group.expense, group.currency)}.
          </p>
        ))}
        <button
          type="button"
          onClick={onToggleAnalysis}
          aria-expanded={analysisOpen}
          aria-controls="financial-analysis"
          className="flex h-11 w-full items-center justify-center gap-2 border-t border-border text-sm font-semibold text-primary hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        >
          {analysisOpen ? 'Ocultar análisis' : 'Ver análisis'}
          <ChevronDownIcon
            className={`h-4 w-4 transition-transform ${analysisOpen ? 'rotate-180' : ''}`}
            aria-hidden="true"
          />
        </button>
      </Card>

      {analysisOpen && (
        <div id="financial-analysis" className="grid grid-cols-1 gap-4 xl:grid-cols-2">
          <MonthlyEvolution items={summary?.monthly ?? []} />
          <ExpenseCategories items={summary?.expenses_by_category ?? []} categories={categories} />
        </div>
      )}
    </section>
  );
}

function MonthlyEvolution({ items }: { items: FinancialMonthlySummary[] }) {
  const currencies = [...new Set(items.map((item) => item.currency))].sort();

  return (
    <Card className="p-4 sm:p-5">
      <h3 className="text-sm font-bold text-foreground">Evolución mensual</h3>
      <p className="mt-1 text-xs text-muted-foreground">Ingresos y gastos por mes.</p>
      {currencies.length === 0 ? (
        <p className="mt-5 rounded-lg bg-muted/40 p-4 text-center text-sm text-muted-foreground">
          No hay datos mensuales para esta selección.
        </p>
      ) : (
        currencies.map((currency) => {
          const rows = items.filter((item) => item.currency === currency);
          const maximum = maxMagnitude(rows.flatMap((item) => [item.income, item.expense]));
          return (
            <section key={currency} className="mt-5" aria-labelledby={`monthly-${currency}`}>
              <h4 id={`monthly-${currency}`} className="text-xs font-bold text-foreground">
                {currency}
              </h4>
              <ul className="mt-3 space-y-4" aria-label={`Datos mensuales exactos en ${currency}`}>
                {rows.map((item) => (
                  <li
                    key={`${item.month}-${currency}`}
                    className="rounded-lg border border-border p-3"
                  >
                    <p className="mb-3 text-xs font-bold text-foreground">
                      {formatMonth(item.month)}
                    </p>
                    <div className="space-y-2.5">
                      <AnalyticsBar
                        label="Ingresos"
                        value={item.income}
                        currency={currency}
                        maximum={maximum}
                        tone="bg-emerald-600"
                      />
                      <AnalyticsBar
                        label="Gastos adquiridos"
                        value={item.expense}
                        currency={currency}
                        maximum={maximum}
                        tone="bg-slate-500"
                      />
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          );
        })
      )}
    </Card>
  );
}

function ExpenseCategories({
  items,
  categories,
}: {
  items: FinancialCategorySummary[];
  categories: FinancialCategory[];
}) {
  const currencies = [...new Set(items.map((item) => item.currency))].sort();
  const names = new Map(categories.map((category) => [category.id, category.name]));

  return (
    <Card className="p-4 sm:p-5">
      <h3 className="text-sm font-bold text-foreground">Gastos por categoría</h3>
      <p className="mt-1 text-xs text-muted-foreground">
        Gasto adquirido neto, separado por moneda.
      </p>
      {currencies.length === 0 ? (
        <p className="mt-5 rounded-lg bg-muted/40 p-4 text-center text-sm text-muted-foreground">
          No hay gastos por categoría para esta selección.
        </p>
      ) : (
        currencies.map((currency) => {
          const rows = items
            .filter((item) => item.currency === currency)
            .sort((left, right) => compareMagnitude(right.amount, left.amount));
          const maximum = maxMagnitude(rows.map((item) => item.amount));
          return (
            <section key={currency} className="mt-5" aria-labelledby={`categories-${currency}`}>
              <h4 id={`categories-${currency}`} className="text-xs font-bold text-foreground">
                {currency}
              </h4>
              <ul
                className="mt-3 space-y-3"
                aria-label={`Gastos exactos por categoría en ${currency}`}
              >
                {rows.map((item) => (
                  <li key={`${item.category_id}-${currency}`}>
                    <AnalyticsBar
                      label={names.get(item.category_id) ?? `Categoría #${item.category_id}`}
                      value={item.amount}
                      currency={currency}
                      maximum={maximum}
                      tone="bg-slate-500"
                    />
                  </li>
                ))}
              </ul>
            </section>
          );
        })
      )}
    </Card>
  );
}

function AnalyticsBar({
  label,
  value,
  currency,
  maximum,
  tone,
}: {
  label: string;
  value: string;
  currency: CurrencyCode;
  maximum: bigint;
  tone: string;
}) {
  return (
    <div>
      <div className="flex items-baseline justify-between gap-3 text-xs">
        <span className="font-medium text-foreground">{label}</span>
        <span className="whitespace-nowrap font-semibold tabular-nums text-foreground">
          {formatMoney(value, currency)}
        </span>
      </div>
      <div className="mt-1 h-2 overflow-hidden rounded-full bg-muted" aria-hidden="true">
        <div
          className={`h-full rounded-full ${tone}`}
          style={{ width: visualPercentage(value, maximum) }}
        />
      </div>
    </div>
  );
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
    <div>
      {groups.map((group) => (
        <section key={group.date}>
          <h3 className="border-y border-border bg-muted/45 px-4 py-2.5 text-xs font-semibold text-muted-foreground first:border-t-0 sm:px-5">
            {formatGroupDate(group.date)}
          </h3>
          <div className="divide-y divide-border">
            {group.items.map((event) => (
              <EventRow
                key={event.id}
                event={event}
                references={references}
                onOpen={() => onOpen(event)}
              />
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}

function EventRow({
  event,
  references,
  onOpen,
}: {
  event: FinancialEvent;
  references: References;
  onOpen: () => void;
}) {
  const money = primaryMoney(event);
  const flow = eventFlow(event);
  const loan = loanLabel(event);
  const tone =
    flow === 'inflow'
      ? 'text-emerald-700 dark:text-emerald-300'
      : flow === 'outflow'
        ? 'text-foreground'
        : 'text-muted-foreground';
  const iconTone = loan
    ? 'bg-amber-50 text-amber-700 dark:bg-amber-950 dark:text-amber-300'
    : flow === 'inflow'
      ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300'
      : flow === 'outflow'
        ? 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
        : 'bg-teal-50 text-teal-700 dark:bg-teal-950 dark:text-teal-300';
  const signedAmount = money
    ? `${flow === 'inflow' ? '+ ' : flow === 'outflow' ? '− ' : ''}${formatMoney(money.amount, money.currency)}`
    : 'Sin monto';
  // Loans move cash but are neither income nor expense: arrow shows the cash direction, amber marks debt.
  const glyph = loan
    ? event.account_postings[0]?.direction === 'inflow'
      ? '↑'
      : '↓'
    : flow === 'inflow'
      ? '↑'
      : flow === 'outflow'
        ? '↓'
        : '↔';

  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={`${event.description}${loan ? `, ${loan}` : ''}, ${signedAmount}`}
      className="grid w-full grid-cols-[2.5rem_minmax(0,1fr)_auto] items-center gap-3 px-4 py-3.5 text-left transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring sm:grid-cols-[2.5rem_minmax(0,1fr)_auto_1rem] sm:gap-3.5 sm:px-5"
    >
      <span
        className={`flex h-10 w-10 items-center justify-center rounded-full text-base font-bold ${iconTone}`}
        aria-hidden="true"
      >
        {glyph}
      </span>
      <div className="min-w-0">
        <p className="truncate text-sm font-semibold text-foreground">{event.description}</p>
        <div className="mt-1 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
          <span
            className={`rounded-md px-2 py-0.5 text-[11px] font-medium ${
              loan
                ? 'bg-amber-50 text-amber-800 dark:bg-amber-950 dark:text-amber-300'
                : 'bg-muted text-foreground'
            }`}
          >
            {loan ?? categoryLabel(event, references)}
          </span>
          <span className="max-w-full truncate">{instrumentLabel(event, references)}</span>
          {event.reconciliation_status !== 'reconciled' && (
            <span className="font-semibold text-amber-700 dark:text-amber-300">
              Pendiente de revisar
            </span>
          )}
          {event.duplicate_warning && (
            <span className="font-semibold text-amber-700 dark:text-amber-300">
              Posible duplicado
            </span>
          )}
        </div>
      </div>
      <p
        className={`whitespace-nowrap text-right text-sm font-bold tabular-nums sm:text-base ${tone}`}
      >
        {signedAmount}
      </p>
      <ChevronRightIcon
        className="hidden h-4 w-4 text-muted-foreground/60 sm:block"
        aria-hidden="true"
      />
    </button>
  );
}

function decimalToScaled(value: string): bigint {
  const negative = value.startsWith('-');
  const unsigned = negative || value.startsWith('+') ? value.slice(1) : value;
  const [integer, fraction = ''] = unsigned.split('.');
  const scaled = BigInt(integer || '0') * 10_000n + BigInt(fraction.padEnd(4, '0').slice(0, 4));
  return negative ? -scaled : scaled;
}

function magnitude(value: string): bigint {
  const scaled = decimalToScaled(value);
  return scaled < 0n ? -scaled : scaled;
}

function maxMagnitude(values: string[]): bigint {
  return values.reduce((maximum, value) => {
    const current = magnitude(value);
    return current > maximum ? current : maximum;
  }, 0n);
}

function compareMagnitude(left: string, right: string): number {
  const leftValue = magnitude(left);
  const rightValue = magnitude(right);
  if (leftValue === rightValue) return 0;
  return leftValue > rightValue ? 1 : -1;
}

function visualPercentage(value: string, maximum: bigint): string {
  const current = magnitude(value);
  if (current === 0n || maximum === 0n) return '0%';
  const percentage = (current * 100n) / maximum;
  return `${percentage === 0n ? 1n : percentage}%`;
}

function formatMonth(value: string): string {
  const [year, rawMonth] = value.split('-');
  const month = Number(rawMonth);
  const labels = [
    'enero',
    'febrero',
    'marzo',
    'abril',
    'mayo',
    'junio',
    'julio',
    'agosto',
    'septiembre',
    'octubre',
    'noviembre',
    'diciembre',
  ];
  return month >= 1 && month <= 12 ? `${labels[month - 1]} ${year}` : value;
}

function capitalize(value: string): string {
  return value.charAt(0).toUpperCase() + value.slice(1);
}

function loanLabel(event: FinancialEvent): string | null {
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

function formatGroupDate(value: string): string {
  const date = new Date(`${value}T12:00:00`);
  const label = new Intl.DateTimeFormat('es-CL', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(date);
  const today = localToday();
  const yesterday = new Date(`${today}T12:00:00`);
  yesterday.setDate(yesterday.getDate() - 1);
  const yesterdayValue = [
    yesterday.getFullYear(),
    String(yesterday.getMonth() + 1).padStart(2, '0'),
    String(yesterday.getDate()).padStart(2, '0'),
  ].join('-');
  if (value === today) return `Hoy · ${label}`;
  if (value === yesterdayValue) return `Ayer · ${label}`;
  return label;
}

function ManualEventDialog({
  event,
  references,
  onClose,
  onCheckDuplicate,
  onSave,
  onCategoryCreated,
  onCardPurchaseSaved,
}: {
  event: FinancialEvent | null;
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
  onCardPurchaseSaved: () => void;
}) {
  const { token } = useAuth();
  const [entry, setEntry] = useState<'account' | 'card' | 'transfer'>(
    event?.kind === 'account_transfer' ? 'transfer' : 'account',
  );
  const isCard = entry === 'card';
  const isTransfer = entry === 'transfer';
  const creditBooks = useCreditBooks(isCard ? token : null);
  const [chosenBookKey, setBookKey] = useState('');
  const bookKey = chosenBookKey || creditBooks.books[0]?.key || '';
  const expenseCategories = references.categories.filter(
    (category) => category.deleted_at === null && category.type === 'expense',
  );
  const initialKind = event?.kind === 'manual_expense' ? 'manual_expense' : 'manual_income';
  // For transfers the outflow posting is the source account.
  const initialAccountId =
    (
      event?.account_postings.find((posting) => posting.direction === 'outflow') ??
      event?.account_postings[0]
    )?.account_id ??
    references.accounts.find((account) => account.archived_at === null)?.id ??
    0;
  const initialCurrency =
    references.accounts.find((account) => account.id === initialAccountId)?.currency ?? 'CLP';
  const [kind, setKind] = useState<'manual_income' | 'manual_expense'>(initialKind);
  const [accountId, setAccountId] = useState(initialAccountId);
  const [chosenTargetId, setTargetId] = useState(
    event?.kind === 'account_transfer'
      ? (event.account_postings.find((posting) => posting.direction === 'inflow')?.account_id ?? 0)
      : 0,
  );
  const [chosenCategoryId, setCategoryId] = useState(event?.result_postings[0]?.category_id ?? 0);
  const [amount, setAmount] = useState(() =>
    formatCanonicalMoneyInput(primaryMoney(event)?.amount ?? '', initialCurrency),
  );
  const [occurredOn, setOccurredOn] = useState(event?.occurred_on ?? localToday());
  const [description, setDescription] = useState(event?.description ?? '');
  const [note, setNote] = useState(event?.note ?? '');
  const [error, setError] = useState<string | null>(null);
  // Transfer errors from the backend, shown next to the field they belong to.
  const [fieldError, setFieldError] = useState<{
    field: 'amount' | 'target';
    message: string;
  } | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const firstFieldRef = useRef<HTMLButtonElement>(null);
  const currency =
    references.accounts.find((account) => account.id === accountId)?.currency ?? 'CLP';
  const categoryType = kind === 'manual_income' ? 'income' : 'expense';
  const categories = references.categories.filter(
    (category) => category.deleted_at === null && category.type === categoryType,
  );
  // Switching income/expense falls back to the protected default ("Sin categoría") or the first one.
  const categoryId = categories.some((category) => category.id === chosenCategoryId)
    ? chosenCategoryId
    : (categories.find((category) => category.is_protected)?.id ?? categories[0]?.id ?? 0);
  const activeAccounts = references.accounts.filter((account) => account.archived_at === null);
  const targetAccounts = activeAccounts.filter(
    (account) => account.id !== accountId && account.currency === currency,
  );
  // Falls back to the first compatible account when the source changes and the chosen one no longer fits.
  const targetId = targetAccounts.some((account) => account.id === chosenTargetId)
    ? chosenTargetId
    : (targetAccounts[0]?.id ?? 0);

  useEffect(() => {
    firstFieldRef.current?.focus();
  }, []);

  const changeAccount = (nextAccountId: number) => {
    const nextCurrency = references.accounts.find(
      (account) => account.id === nextAccountId,
    )?.currency;
    if (amount && nextCurrency && nextCurrency !== currency) {
      const parsed = canonicalMoney(amount, currency);
      const hasUnsupportedDecimals = nextCurrency === 'CLP' && parsed.value?.includes('.');
      setAmount(
        parsed.value && !hasUnsupportedDecimals
          ? formatCanonicalMoneyInput(parsed.value, nextCurrency)
          : '',
      );
    }
    setAccountId(nextAccountId);
  };

  const submit = async (formEvent: FormEvent) => {
    formEvent.preventDefault();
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
      setError(parsed.error);
      return;
    }
    if (!occurredOn || !description.trim()) {
      setError('La fecha y la descripción son obligatorias.');
      return;
    }
    if (isTransfer) {
      const transfer = {
        source_account_id: accountId,
        target_account_id: targetId,
        amount: parsed.value,
        currency: selectedAccount.currency,
        occurred_on: occurredOn,
        description: description.trim(),
        note: note.trim() || null,
      };
      setSubmitting(true);
      try {
        await onSave(
          event ? transfer : { kind: 'account_transfer' as const, ...transfer },
          event?.id ?? null,
        );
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
    const payload: ManualFinancialEventCreateRequest = {
      kind,
      account_id: accountId,
      category_id: categoryId,
      amount: parsed.value,
      currency: selectedAccount.currency,
      occurred_on: occurredOn,
      description: description.trim(),
      note: note.trim() || null,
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
      }
    } catch (caught) {
      const apiError = asApiError(caught);
      setError(apiError.status === 409 ? conflictMessage(apiError.code) : apiError.message);
    } finally {
      setSubmitting(false);
    }
  };

  const isIncome = kind === 'manual_income';
  const actionName = isCard
    ? 'compra con tarjeta'
    : isTransfer
      ? 'transferencia'
      : isIncome
        ? 'ingreso'
        : 'gasto';
  const optionClass = (active: boolean) =>
    `rounded-lg px-3 py-2.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed ${
      active
        ? 'bg-background text-foreground shadow-sm'
        : 'text-muted-foreground hover:text-foreground'
    }`;

  return (
    <DialogShell
      title={event ? `Editar ${actionName}` : `Registrar ${actionName}`}
      description={
        isCard
          ? 'Guarda una compra hecha con tarjeta de crédito, en una o más cuotas.'
          : isTransfer
            ? 'Mueve dinero entre tus propias cuentas. No cuenta como ingreso ni como gasto.'
            : isIncome
              ? 'Guarda el dinero que recibiste y señala dónde quedó.'
              : 'Guarda el dinero que pagaste y señala desde dónde salió.'
      }
      onClose={onClose}
      closeDisabled={submitting}
    >
      <div className="flex flex-col gap-5">
        <fieldset>
          <legend className="mb-2 text-xs font-semibold text-foreground">
            ¿Qué quieres registrar?
          </legend>
          <div
            className={`grid gap-2 rounded-lg bg-muted/60 p-1 ${
              !event ? 'grid-cols-2 sm:grid-cols-4' : isTransfer ? 'grid-cols-1' : 'grid-cols-2'
            }`}
          >
            {!(event && isTransfer) && (
              <>
                <button
                  ref={firstFieldRef}
                  type="button"
                  onClick={() => {
                    setEntry('account');
                    setKind('manual_income');
                  }}
                  disabled={Boolean(event) || submitting}
                  aria-pressed={entry === 'account' && isIncome}
                  className={optionClass(entry === 'account' && isIncome)}
                >
                  <span className="block text-sm font-bold">Ingreso</span>
                  <span className="mt-0.5 block text-[11px]">Dinero que recibiste</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setEntry('account');
                    setKind('manual_expense');
                  }}
                  disabled={Boolean(event) || submitting}
                  aria-pressed={entry === 'account' && !isIncome}
                  className={optionClass(entry === 'account' && !isIncome)}
                >
                  <span className="block text-sm font-bold">Gasto</span>
                  <span className="mt-0.5 block text-[11px]">Pagado desde una cuenta</span>
                </button>
              </>
            )}
            {!event && (
              <button
                type="button"
                onClick={() => setEntry('card')}
                disabled={submitting}
                aria-pressed={isCard}
                className={optionClass(isCard)}
              >
                <span className="block text-sm font-bold">Compra con tarjeta</span>
                <span className="mt-0.5 block text-[11px]">Crédito, en cuotas</span>
              </button>
            )}
            {(!event || isTransfer) && (
              <button
                ref={event ? firstFieldRef : undefined}
                type="button"
                onClick={() => setEntry('transfer')}
                disabled={Boolean(event) || submitting}
                aria-pressed={isTransfer}
                className={optionClass(isTransfer)}
              >
                <span className="block text-sm font-bold">Transferencia</span>
                <span className="mt-0.5 block text-[11px]">Entre tus cuentas</span>
              </button>
            )}
          </div>
        </fieldset>

        {isCard ? (
          <>
            {creditBooks.error && (
              <p role="alert" className="text-sm text-rose-700 dark:text-rose-300">
                {creditBooks.error}
              </p>
            )}
            <CardPurchaseForm
              books={creditBooks.books}
              booksLoading={creditBooks.loading}
              selectedKey={bookKey}
              onSelectedKeyChange={setBookKey}
              categories={expenseCategories}
              onCategoryCreated={onCategoryCreated}
              onSaved={onCardPurchaseSaved}
              onCancel={onClose}
            />
          </>
        ) : (
          <form onSubmit={(formEvent) => void submit(formEvent)} className="flex flex-col gap-5">
            {error && (
              <p
                role="alert"
                className="rounded-lg border border-rose-300 bg-rose-50 px-3 py-2 text-sm text-rose-800 dark:border-rose-800 dark:bg-rose-950/30 dark:text-rose-300"
              >
                {error}
              </p>
            )}

            <FormField label="Monto" htmlFor="event-amount">
              <div className="relative">
                <input
                  id="event-amount"
                  value={amount}
                  disabled={submitting}
                  onChange={(input) => setAmount(formatMoneyInput(input.target.value, currency))}
                  onBlur={() => setAmount(normalizeMoneyInput(amount, currency))}
                  inputMode="decimal"
                  autoComplete="off"
                  placeholder={currency === 'CLP' ? '50.000' : '1.250,50'}
                  required
                  aria-invalid={fieldError?.field === 'amount'}
                  aria-describedby={
                    fieldError?.field === 'amount' ? 'event-amount-error' : undefined
                  }
                  className={`${FIELD_CLASS} pr-16 text-base font-bold`}
                />
                <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-xs font-bold text-muted-foreground">
                  {currency}
                </span>
              </div>
              {fieldError?.field === 'amount' && (
                <p
                  id="event-amount-error"
                  role="alert"
                  className="text-xs font-semibold text-rose-700 dark:text-rose-300"
                >
                  {fieldError.message}
                </p>
              )}
              <p className="text-xs font-normal text-muted-foreground">
                Los miles y, cuando corresponde, los centavos se formatean automáticamente.
              </p>
            </FormField>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <FormField
                label={
                  isTransfer
                    ? 'Desde'
                    : isIncome
                      ? '¿En qué cuenta lo recibiste?'
                      : '¿Desde qué cuenta pagaste?'
                }
                htmlFor="account-id"
              >
                <select
                  id="account-id"
                  value={accountId}
                  disabled={submitting}
                  onChange={(input) => changeAccount(Number(input.target.value))}
                  required
                  className={FIELD_CLASS}
                >
                  {activeAccounts.map((account) => (
                    <option key={account.id} value={account.id}>
                      {account.name} · {account.currency}
                    </option>
                  ))}
                </select>
              </FormField>
              {isTransfer && (
                <FormField label="Hacia" htmlFor="target-account-id">
                  <select
                    id="target-account-id"
                    value={targetId}
                    disabled={submitting || targetAccounts.length === 0}
                    onChange={(input) => setTargetId(Number(input.target.value))}
                    required
                    aria-invalid={fieldError?.field === 'target'}
                    aria-describedby={
                      fieldError?.field === 'target'
                        ? 'target-account-error target-account-hint'
                        : 'target-account-hint'
                    }
                    className={FIELD_CLASS}
                  >
                    {targetAccounts.map((account) => (
                      <option key={account.id} value={account.id}>
                        {account.name} · {account.currency}
                      </option>
                    ))}
                  </select>
                  {fieldError?.field === 'target' && (
                    <p
                      id="target-account-error"
                      role="alert"
                      className="text-xs font-semibold text-rose-700 dark:text-rose-300"
                    >
                      {fieldError.message}
                    </p>
                  )}
                  <p id="target-account-hint" className="text-xs font-normal text-muted-foreground">
                    {targetAccounts.length === 0
                      ? `No tienes otra cuenta activa en ${currency}.`
                      : `Solo cuentas en ${currency}, la moneda de la cuenta de origen.`}
                  </p>
                </FormField>
              )}
              <FormField label="¿Cuándo ocurrió?" htmlFor="occurred-on">
                <input
                  id="occurred-on"
                  type="date"
                  value={occurredOn}
                  disabled={submitting}
                  onChange={(input) => setOccurredOn(input.target.value)}
                  required
                  className={FIELD_CLASS}
                />
              </FormField>
            </div>

            {!isTransfer && (
              <FormField
                label={isIncome ? '¿De dónde vino el dinero?' : '¿En qué gastaste el dinero?'}
                htmlFor="category-id"
              >
                <select
                  id="category-id"
                  value={categoryId}
                  disabled={submitting}
                  onChange={(input) => setCategoryId(Number(input.target.value))}
                  required
                  className={FIELD_CLASS}
                >
                  {categories.map((category) => (
                    <option key={category.id} value={category.id}>
                      {category.name}
                    </option>
                  ))}
                </select>
                <NewCategoryInline
                  token={token}
                  type={categoryType}
                  disabled={submitting}
                  onCreated={(category) => {
                    onCategoryCreated(category);
                    setCategoryId(category.id);
                  }}
                />
              </FormField>
            )}

            <FormField label="¿Qué fue?" htmlFor="event-description">
              <input
                id="event-description"
                value={description}
                disabled={submitting}
                maxLength={200}
                onChange={(input) => setDescription(input.target.value)}
                placeholder={
                  isTransfer
                    ? 'Ej: Ahorro del mes'
                    : isIncome
                      ? 'Ej: Pago de sueldo'
                      : 'Ej: Compra del supermercado'
                }
                required
                className={FIELD_CLASS}
              />
            </FormField>
            <FormField label="Detalle adicional (opcional)" htmlFor="event-note">
              <textarea
                id="event-note"
                value={note}
                disabled={submitting}
                maxLength={500}
                onChange={(input) => setNote(input.target.value)}
                placeholder="Agrega una nota solo si necesitas recordar algo más."
                rows={2}
                className="w-full resize-y rounded-lg border border-input bg-background px-3 py-2 text-sm text-foreground shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"
              />
            </FormField>
            <div className="mt-1 flex justify-end gap-2">
              <button
                type="button"
                onClick={onClose}
                disabled={submitting}
                className="h-10 rounded-lg border border-input bg-background px-4 text-sm font-semibold text-foreground hover:bg-muted disabled:opacity-50"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={
                  submitting || (isTransfer ? targetAccounts.length === 0 : categories.length === 0)
                }
                className="h-10 rounded-lg bg-primary px-4 text-sm font-bold text-primary-foreground hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {submitting ? 'Guardando…' : event ? 'Guardar cambios' : `Registrar ${actionName}`}
              </button>
            </div>
          </form>
        )}
      </div>
    </DialogShell>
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
                label={posting.direction === 'increase' ? 'Aumenta la deuda' : 'Disminuye la deuda'}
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
  if (
    (event.kind === 'manual_income' ||
      event.kind === 'manual_expense' ||
      event.kind === 'card_purchase') &&
    result
  ) {
    return { amount: result.amount, currency: result.currency };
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
      return `${accountName(source.account_id)} → ${accountName(target.account_id)}`;
  }
  const labels = [
    ...event.account_postings.map((posting) => accountName(posting.account_id)),
    ...event.card_postings.map((posting) =>
      cardBookLabel(posting.card_currency_book_id, references),
    ),
    ...event.loan_postings.map(
      (posting) =>
        references.loans.find((item) => item.id === posting.loan_id)?.name ??
        `Préstamo #${posting.loan_id}`,
    ),
  ];
  return [...new Set(labels)].join(' · ') || 'Sin instrumento';
}

function cardBookLabel(bookId: number, references: References): string {
  const book = references.books.find((item) => item.id === bookId);
  const card = book ? references.cards.find((item) => item.id === book.card_id) : null;
  return card ? `${card.alias} · ${book?.currency}` : `Tarjeta/libro #${bookId}`;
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
