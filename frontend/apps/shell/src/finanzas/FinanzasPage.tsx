import { useCallback, useEffect, useId, useRef, useState } from 'react';
import type { FormEvent, ReactNode, SVGProps } from 'react';
import type {
  CardCurrencyBook,
  CurrencyCode,
  FinancialAccount,
  FinancialCard,
  FinancialCategory,
  FinancialEvent,
  FinancialEventKind,
  LoanObligation,
  ManualFinancialEventCreateRequest,
  ManualFinancialEventUpdateRequest,
} from '@finance-ready/shared-types';
import { Card } from '@finance-ready/ui-kit';
import { useAuth } from '../auth/useAuth';
import { listAllAccounts } from '../banks/banksApi';
import { listAllCards, listCurrencyBooks } from '../cards/cardsApi';
import { listAllLoans } from '../loans/loansApi';
import { listFinancialCategories } from '../transactions/categoriesApi';
import { canonicalMoney, formatMoney } from '../transactions/money';
import {
  correctFinancialEvent,
  createManualFinancialEvent,
  getFinancialEvent,
  listFinancialEvents,
  reconcileFinancialEvent,
  updateManualFinancialEvent,
  type FinancialEventFilters,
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
  card_payment: 'Pago de tarjeta',
  loan_disbursement: 'Desembolso de préstamo',
  loan_payment: 'Pago de préstamo',
  refund: 'Devolución',
  reversal: 'Reverso',
  adjustment: 'Ajuste',
};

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

async function listAllCategories(token: string): Promise<FinancialCategory[]> {
  const items: FinancialCategory[] = [];
  let cursor: string | undefined;
  do {
    const page = await listFinancialCategories(token, {
      limit: 100,
      cursor,
      include_deleted: true,
    });
    items.push(...page.items);
    cursor = page.has_more && page.next_cursor ? page.next_cursor : undefined;
  } while (cursor);
  return items;
}

function filtersToApi(filters: Filters, cursor?: string): FinancialEventFilters {
  const result: FinancialEventFilters = { limit: 25 };
  if (filters.from) result.from = filters.from;
  if (filters.to) result.to = filters.to;
  if (filters.kind) result.kind = filters.kind;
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

function localToday(): string {
  const today = new Date();
  const year = String(today.getFullYear());
  const month = String(today.getMonth() + 1).padStart(2, '0');
  const day = String(today.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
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
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [filters, setFilters] = useState<Filters>(EMPTY_FILTERS);
  const [reloadKey, setReloadKey] = useState(0);
  const [editor, setEditor] = useState<'create' | FinancialEvent | null>(null);
  const [selectedEvent, setSelectedEvent] = useState<FinancialEvent | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const createTriggerRef = useRef<HTMLButtonElement>(null);

  const filterKey = JSON.stringify(filters);

  const loadReferences = useCallback(async () => {
    if (!token) return;
    setReferencesLoading(true);
    setReferencesError(null);
    try {
      const [accounts, categories, cards, loans] = await Promise.all([
        listAllAccounts(token),
        listAllCategories(token),
        listAllCards(token),
        listAllLoans(token),
      ]);
      const bookPages = await Promise.all(cards.map((card) => listCurrencyBooks(token, card.id)));
      setReferences({
        accounts,
        categories,
        cards,
        loans,
        books: bookPages.flatMap((page) => page.items),
      });
    } catch (caught) {
      const error = asApiError(caught);
      if (error.status === 401) return logout();
      setReferencesError(error.message);
    } finally {
      setReferencesLoading(false);
    }
  }, [token, logout]);

  useEffect(() => {
    void loadReferences();
  }, [loadReferences]);

  useEffect(() => {
    if (!token) return;
    let active = true;
    setEventsLoading(true);
    setEventsError(null);
    setEvents([]);
    setNextCursor(null);
    setHasMore(false);
    void listFinancialEvents(token, filtersToApi(filters))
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

  const saveManualEvent = async (
    data: ManualFinancialEventCreateRequest | ManualFinancialEventUpdateRequest,
    eventId: number | null,
  ) => {
    if (!token) throw new Error('Missing token');
    try {
      const saved = eventId
        ? await updateManualFinancialEvent(token, eventId, data as ManualFinancialEventUpdateRequest)
        : await createManualFinancialEvent(token, data as ManualFinancialEventCreateRequest);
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
    data: { reference?: string | null; occurred_on?: string; description?: string; idempotency_key?: string },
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
          ? 'Movimiento conciliado correctamente.'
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
      setFeedback(error.status === 404 ? 'El movimiento relacionado ya no está disponible.' : error.message);
    } finally {
      setDetailLoading(false);
    }
  };

  const activeAccounts = references.accounts.filter((account) => account.archived_at === null);
  const activeCategories = references.categories.filter((category) => category.deleted_at === null);
  const canCreate = activeAccounts.length > 0 && activeCategories.length > 0;

  return (
    <div className="flex flex-col gap-6">
      <p className="text-sm text-muted-foreground">
        Finanzas <span className="mx-1">›</span> Historial
      </p>

      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h2 className="text-2xl font-bold text-foreground">Finanzas</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Registra ingresos y gastos, y revisa la trazabilidad de todos tus movimientos.
          </p>
        </div>
        <button
          ref={createTriggerRef}
          type="button"
          onClick={() => setEditor('create')}
          disabled={referencesLoading || !canCreate}
          title={!canCreate && !referencesLoading ? 'Necesitas una cuenta y categorías activas' : undefined}
          className="flex h-10 shrink-0 items-center justify-center gap-1.5 rounded-lg bg-primary px-4 text-sm font-bold text-primary-foreground transition-colors hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50"
        >
          + Nuevo movimiento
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
        <div role="alert" className="rounded-lg border border-rose-300 bg-rose-50 p-4 text-sm text-rose-800 dark:border-rose-800 dark:bg-rose-950/30 dark:text-rose-300">
          <p>{referencesError}</p>
          <button type="button" onClick={() => void loadReferences()} className="mt-2 font-bold underline">
            Reintentar carga de productos
          </button>
        </div>
      )}

      <FiltersPanel
        filters={filters}
        references={references}
        disabled={eventsLoading}
        onChange={setFilters}
      />

      <Card className="overflow-hidden">
        <div className="border-b border-border px-4 py-4 sm:px-5">
          <h3 className="text-base font-bold text-foreground">Historial de movimientos</h3>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Ordenado por fecha efectiva. Los pagos y desembolsos conservan su semántica de caja y obligación.
          </p>
        </div>

        {eventsLoading ? (
          <div role="status" className="p-8 text-center text-sm text-muted-foreground">
            Cargando movimientos…
          </div>
        ) : eventsError && events.length === 0 ? (
          <div role="alert" className="p-8 text-center">
            <p className="text-sm text-rose-700 dark:text-rose-300">{eventsError}</p>
            <button type="button" onClick={() => setReloadKey((value) => value + 1)} className="mt-3 rounded-lg border border-input px-3 py-2 text-sm font-semibold text-foreground hover:bg-muted">
              Reintentar
            </button>
          </div>
        ) : events.length === 0 ? (
          <div className="p-8 text-center">
            <p className="text-sm font-semibold text-foreground">No hay movimientos para estos filtros</p>
            <p className="mt-1 text-xs text-muted-foreground">
              Ajusta los filtros o registra tu primer ingreso o gasto manual.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-border">
            {events.map((event) => (
              <EventRow
                key={event.id}
                event={event}
                references={references}
                onOpen={() => setSelectedEvent(event)}
              />
            ))}
          </div>
        )}

        {(hasMore || loadingMore) && (
          <div className="border-t border-border p-4 text-center">
            <button
              type="button"
              disabled={loadingMore}
              onClick={() => void loadMore()}
              className="rounded-lg border border-input bg-background px-4 py-2 text-sm font-semibold text-foreground hover:bg-muted disabled:cursor-not-allowed disabled:opacity-50"
            >
              {loadingMore ? 'Cargando…' : 'Cargar más'}
            </button>
            {eventsError && <p role="alert" className="mt-2 text-xs text-rose-700 dark:text-rose-300">{eventsError}</p>}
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
        <div role="status" className="fixed bottom-4 right-4 rounded-lg border border-border bg-popover px-4 py-3 text-sm text-popover-foreground shadow-sm">
          Cargando detalle…
        </div>
      )}
    </div>
  );
}

function FiltersPanel({
  filters,
  references,
  disabled,
  onChange,
}: {
  filters: Filters;
  references: References;
  disabled: boolean;
  onChange: (filters: Filters) => void;
}) {
  const update = (field: keyof Filters, value: string) => onChange({ ...filters, [field]: value });
  return (
    <Card className="p-4">
      <div className="mb-3 flex items-center justify-between gap-3">
        <h3 className="text-sm font-bold text-foreground">Filtros</h3>
        <button type="button" onClick={() => onChange(EMPTY_FILTERS)} className="text-xs font-semibold text-primary hover:underline">
          Limpiar
        </button>
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <FilterField label="Desde">
          <input type="date" value={filters.from} max={filters.to || undefined} onChange={(event) => update('from', event.target.value)} disabled={disabled} className={FIELD_CLASS} />
        </FilterField>
        <FilterField label="Hasta">
          <input type="date" value={filters.to} min={filters.from || undefined} onChange={(event) => update('to', event.target.value)} disabled={disabled} className={FIELD_CLASS} />
        </FilterField>
        <FilterField label="Tipo">
          <select value={filters.kind} onChange={(event) => update('kind', event.target.value)} disabled={disabled} className={FIELD_CLASS}>
            <option value="">Todos</option>
            {Object.entries(KIND_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </FilterField>
        <FilterField label="Moneda">
          <select value={filters.currency} onChange={(event) => update('currency', event.target.value)} disabled={disabled} className={FIELD_CLASS}>
            <option value="">Todas</option>
            <option value="CLP">CLP</option>
            <option value="USD">USD</option>
            <option value="EUR">EUR</option>
          </select>
        </FilterField>
        <FilterField label="Categoría">
          <select value={filters.categoryId} onChange={(event) => update('categoryId', event.target.value)} disabled={disabled} className={FIELD_CLASS}>
            <option value="">Todas</option>
            {references.categories.map((category) => <option key={category.id} value={category.id}>{category.name} · {category.type === 'income' ? 'Ingreso' : 'Gasto'}{category.deleted_at ? ' (eliminada)' : ''}</option>)}
          </select>
        </FilterField>
        <FilterField label="Producto">
          <select value={filters.product} onChange={(event) => update('product', event.target.value)} disabled={disabled} className={FIELD_CLASS}>
            <option value="">Todos</option>
            <optgroup label="Cuentas">
              {references.accounts.map((account) => <option key={`account:${account.id}`} value={`account:${account.id}`}>{account.name}{account.archived_at ? ' (archivada)' : ''}</option>)}
            </optgroup>
            <optgroup label="Tarjetas">
              {references.cards.map((card) => <option key={`card:${card.id}`} value={`card:${card.id}`}>{card.alias}{card.archived_at ? ' (archivada)' : ''}</option>)}
            </optgroup>
            <optgroup label="Préstamos y deudas">
              {references.loans.map((loan) => <option key={`loan:${loan.id}`} value={`loan:${loan.id}`}>{loan.name}{loan.archived_at ? ' (archivado)' : ''}</option>)}
            </optgroup>
          </select>
        </FilterField>
        <FilterField label="Conciliación">
          <select value={filters.reconciled} onChange={(event) => update('reconciled', event.target.value)} disabled={disabled} className={FIELD_CLASS}>
            <option value="">Todos</option>
            <option value="false">Sin conciliar</option>
            <option value="true">Conciliados</option>
          </select>
        </FilterField>
      </div>
    </Card>
  );
}

function FilterField({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="flex flex-col gap-1.5 text-xs font-semibold text-foreground">
      {label}
      {children}
    </label>
  );
}

function EventRow({ event, references, onOpen }: { event: FinancialEvent; references: References; onOpen: () => void }) {
  const money = primaryMoney(event);
  const resultType = event.result_postings[0]?.type;
  const tone = resultType === 'income' ? 'text-teal-700 dark:text-teal-300' : resultType === 'expense' ? 'text-slate-900 dark:text-slate-100' : 'text-sky-700 dark:text-sky-300';
  return (
    <button type="button" onClick={onOpen} className="grid w-full grid-cols-1 gap-3 px-4 py-4 text-left transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring sm:grid-cols-[7rem_minmax(0,1fr)_minmax(9rem,auto)] sm:items-center sm:px-5">
      <div>
        <p className="text-sm font-semibold text-foreground">{formatDate(event.occurred_on)}</p>
        <span className={`mt-1 inline-flex rounded-full px-2 py-0.5 text-[11px] font-bold ${event.reconciliation_status === 'reconciled' ? 'bg-teal-100 text-teal-800 dark:bg-teal-950 dark:text-teal-300' : 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300'}`}>
          {event.reconciliation_status === 'reconciled' ? 'Conciliado' : 'Sin conciliar'}
        </span>
      </div>
      <div className="min-w-0">
        <p className="truncate text-sm font-bold text-foreground">{event.description}</p>
        <p className="mt-0.5 truncate text-xs text-muted-foreground">
          {KIND_LABELS[event.kind]} · {categoryLabel(event, references)} · {instrumentLabel(event, references)}
        </p>
        {event.duplicate_warning && <p className="mt-1 text-xs font-semibold text-amber-700 dark:text-amber-300">Posible duplicado</p>}
      </div>
      <div className="sm:text-right">
        <p className={`text-sm font-bold ${tone}`}>{money ? formatMoney(money.amount, money.currency) : 'Sin importe'}</p>
        <p className="mt-0.5 text-xs text-muted-foreground">{impactLabel(event)}</p>
      </div>
    </button>
  );
}

function ManualEventDialog({
  event,
  references,
  onClose,
  onCheckDuplicate,
  onSave,
}: {
  event: FinancialEvent | null;
  references: References;
  onClose: () => void;
  onCheckDuplicate: (data: ManualFinancialEventCreateRequest, excludedEventId: number | null) => Promise<boolean>;
  onSave: (data: ManualFinancialEventCreateRequest | ManualFinancialEventUpdateRequest, eventId: number | null) => Promise<FinancialEvent>;
}) {
  const initialKind = event?.kind === 'manual_expense' ? 'manual_expense' : 'manual_income';
  const initialAccountId = event?.account_postings[0]?.account_id ?? references.accounts.find((account) => account.archived_at === null)?.id ?? 0;
  const [kind, setKind] = useState<'manual_income' | 'manual_expense'>(initialKind);
  const [accountId, setAccountId] = useState(initialAccountId);
  const [categoryId, setCategoryId] = useState(event?.result_postings[0]?.category_id ?? 0);
  const [amount, setAmount] = useState(primaryMoney(event)?.amount ?? '');
  const [occurredOn, setOccurredOn] = useState(event?.occurred_on ?? localToday());
  const [description, setDescription] = useState(event?.description ?? '');
  const [note, setNote] = useState(event?.note ?? '');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const firstFieldRef = useRef<HTMLSelectElement>(null);
  const currency = references.accounts.find((account) => account.id === accountId)?.currency ?? 'CLP';
  const categoryType = kind === 'manual_income' ? 'income' : 'expense';
  const categories = references.categories.filter((category) => category.deleted_at === null && category.type === categoryType);
  const activeAccounts = references.accounts.filter((account) => account.archived_at === null);

  useEffect(() => {
    firstFieldRef.current?.focus();
  }, []);

  useEffect(() => {
    if (categories.some((category) => category.id === categoryId)) return;
    setCategoryId(categories.find((category) => category.is_protected)?.id ?? categories[0]?.id ?? 0);
  }, [categoryId, categories]);

  const submit = async (formEvent: FormEvent) => {
    formEvent.preventDefault();
    setError(null);
    const selectedAccount = references.accounts.find((account) => account.id === accountId);
    if (!selectedAccount || !categoryId) {
      setError('Selecciona una cuenta y una categoría compatibles.');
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
          'Existe otro movimiento con la misma cuenta, fecha, importe, categoría y descripción. ¿Deseas guardarlo de todos modos?',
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

  return (
    <DialogShell title={event ? 'Editar movimiento' : 'Nuevo movimiento'} description="Solo ingresos y gastos manuales. Las operaciones de tarjetas y préstamos se registran desde su producto." onClose={onClose} closeDisabled={submitting}>
      <form onSubmit={(formEvent) => void submit(formEvent)} className="flex flex-col gap-4">
        {error && <p role="alert" className="rounded-lg border border-rose-300 bg-rose-50 px-3 py-2 text-sm text-rose-800 dark:border-rose-800 dark:bg-rose-950/30 dark:text-rose-300">{error}</p>}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <FormField label="Tipo" htmlFor="event-kind">
            <select ref={firstFieldRef} id="event-kind" value={kind} disabled={Boolean(event) || submitting} onChange={(input) => setKind(input.target.value as typeof kind)} className={FIELD_CLASS}>
              <option value="manual_income">Ingreso</option>
              <option value="manual_expense">Gasto</option>
            </select>
          </FormField>
          <FormField label="Fecha efectiva" htmlFor="occurred-on">
            <input id="occurred-on" type="date" value={occurredOn} disabled={submitting} onChange={(input) => setOccurredOn(input.target.value)} required className={FIELD_CLASS} />
          </FormField>
        </div>
        <FormField label="Cuenta" htmlFor="account-id">
          <select id="account-id" value={accountId} disabled={submitting} onChange={(input) => setAccountId(Number(input.target.value))} required className={FIELD_CLASS}>
            {activeAccounts.map((account) => <option key={account.id} value={account.id}>{account.name} · {account.currency}</option>)}
          </select>
        </FormField>
        <div className="grid grid-cols-[minmax(0,1fr)_5rem] gap-3">
          <FormField label="Importe" htmlFor="event-amount">
            <input id="event-amount" value={amount} disabled={submitting} onChange={(input) => setAmount(input.target.value)} inputMode="decimal" autoComplete="off" placeholder={currency === 'CLP' ? '50000' : '1250.50'} required className={FIELD_CLASS} />
          </FormField>
          <FormField label="Moneda" htmlFor="event-currency">
            <input id="event-currency" value={references.accounts.find((account) => account.id === accountId)?.currency ?? currency} readOnly className={`${FIELD_CLASS} bg-muted`} />
          </FormField>
        </div>
        <FormField label="Categoría" htmlFor="category-id">
          <select id="category-id" value={categoryId} disabled={submitting} onChange={(input) => setCategoryId(Number(input.target.value))} required className={FIELD_CLASS}>
            {categories.map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}
          </select>
        </FormField>
        <FormField label="Descripción" htmlFor="event-description">
          <input id="event-description" value={description} disabled={submitting} maxLength={200} onChange={(input) => setDescription(input.target.value)} required className={FIELD_CLASS} />
        </FormField>
        <FormField label="Nota opcional" htmlFor="event-note">
          <textarea id="event-note" value={note} disabled={submitting} maxLength={500} onChange={(input) => setNote(input.target.value)} rows={3} className="w-full resize-y rounded-lg border border-input bg-background px-3 py-2 text-sm text-foreground shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60" />
        </FormField>
        <div className="mt-2 flex justify-end gap-2">
          <button type="button" onClick={onClose} disabled={submitting} className="h-10 rounded-lg border border-input bg-background px-4 text-sm font-semibold text-foreground hover:bg-muted disabled:opacity-50">Cancelar</button>
          <button type="submit" disabled={submitting || categories.length === 0 || activeAccounts.length === 0} className="h-10 rounded-lg bg-primary px-4 text-sm font-bold text-primary-foreground hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-50">{submitting ? 'Guardando…' : event ? 'Guardar cambios' : 'Registrar movimiento'}</button>
        </div>
      </form>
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
  onMutate: (action: 'reconcile' | CorrectionAction, data: { reference?: string | null; occurred_on?: string; description?: string; idempotency_key?: string }) => Promise<FinancialEvent>;
}) {
  const [action, setAction] = useState<'reconcile' | CorrectionAction | null>(null);
  const [reference, setReference] = useState('');
  const [occurredOn, setOccurredOn] = useState(localToday());
  const [description, setDescription] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const correctionKeyRef = useRef(createRequestKey());
  const isManual = event.kind === 'manual_income' || event.kind === 'manual_expense';
  const isCorrection = event.kind === 'refund' || event.kind === 'reversal' || event.kind === 'adjustment';
  const accountIsActive = event.account_postings.every((posting) => references.accounts.some((account) => account.id === posting.account_id && account.archived_at === null));
  const categoryIsActive = event.result_postings.every((posting) => references.categories.some((category) => category.id === posting.category_id && category.deleted_at === null));
  const canEdit = isManual && event.reconciliation_status === 'unreconciled' && accountIsActive && categoryIsActive;

  const beginAction = (nextAction: 'reconcile' | CorrectionAction) => {
    if (nextAction !== 'reconcile') correctionKeyRef.current = createRequestKey();
    setError(null);
    setAction(nextAction);
  };

  const confirmAction = async () => {
    if (!action) return;
    if (action !== 'reconcile' && !description.trim()) {
      setError('Describe el motivo de la corrección.');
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
      setError(apiError.status === 409 ? conflictMessage(apiError.code) : apiError.message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <DialogShell title={event.description} description={`${KIND_LABELS[event.kind]} · ${formatDate(event.occurred_on)}`} onClose={onClose} closeDisabled={submitting} wide>
      <div className="flex flex-col gap-5">
        {event.duplicate_warning && <p className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-300">Este movimiento coincide con otro registro y puede ser un duplicado.</p>}
        {error && <p role="alert" className="rounded-lg border border-rose-300 bg-rose-50 px-3 py-2 text-sm text-rose-800 dark:border-rose-800 dark:bg-rose-950/30 dark:text-rose-300">{error}</p>}
        <dl className="grid grid-cols-1 gap-3 rounded-lg border border-border p-4 text-sm sm:grid-cols-2">
          <DetailTerm label="Estado" value={event.reconciliation_status === 'reconciled' ? 'Conciliado' : 'Sin conciliar'} />
          <DetailTerm label="Instrumento" value={instrumentLabel(event, references)} />
          <DetailTerm label="Categoría" value={categoryLabel(event, references)} />
          <DetailTerm label="Impacto" value={impactLabel(event)} />
          {event.note && <DetailTerm label="Nota" value={event.note} />}
          {event.reconciliation_reference && <DetailTerm label="Referencia" value={event.reconciliation_reference} />}
        </dl>

        {event.original_event_id && (
          <button type="button" onClick={() => onOpenRelated(event.original_event_id!)} className="self-start text-sm font-semibold text-primary hover:underline">
            Ver movimiento original #{event.original_event_id}
          </button>
        )}

        <div>
          <h3 className="mb-2 text-sm font-bold text-foreground">Componentes financieros</h3>
          <div className="space-y-2">
            {event.account_postings.map((posting) => <ComponentRow key={`account-${posting.id}`} label={posting.direction === 'inflow' ? 'Entrada de caja' : 'Salida de caja'} detail={references.accounts.find((account) => account.id === posting.account_id)?.name ?? `Cuenta #${posting.account_id}`} amount={posting.amount} currency={posting.currency} />)}
            {event.result_postings.map((posting) => <ComponentRow key={`result-${posting.id}`} label={`${posting.type === 'income' ? 'Ingreso' : 'Gasto'} · ${componentLabel(posting.component)}`} detail={references.categories.find((category) => category.id === posting.category_id)?.name ?? `Categoría #${posting.category_id}`} amount={posting.amount} currency={posting.currency} />)}
            {event.card_postings.map((posting) => <ComponentRow key={`card-${posting.id}`} label={posting.direction === 'increase' ? 'Aumenta obligación de tarjeta' : 'Disminuye obligación de tarjeta'} detail={cardBookLabel(posting.card_currency_book_id, references)} amount={posting.amount} currency={posting.currency} />)}
            {event.loan_postings.map((posting) => <ComponentRow key={`loan-${posting.id}`} label={posting.direction === 'increase' ? 'Aumenta principal' : 'Disminuye principal'} detail={references.loans.find((loan) => loan.id === posting.loan_id)?.name ?? `Préstamo #${posting.loan_id}`} amount={posting.principal_amount} currency={posting.currency} />)}
          </div>
        </div>

        <div className="border-t border-border pt-4">
          <div className="flex flex-wrap gap-2">
            {canEdit && <button type="button" onClick={onEdit} className="rounded-lg border border-input px-3 py-2 text-sm font-semibold text-foreground hover:bg-muted">Editar</button>}
            {event.reconciliation_status === 'unreconciled' && <button type="button" onClick={() => beginAction('reconcile')} className="rounded-lg border border-input px-3 py-2 text-sm font-semibold text-foreground hover:bg-muted">Conciliar</button>}
            <button type="button" onClick={() => beginAction('reverse')} className="rounded-lg border border-input px-3 py-2 text-sm font-semibold text-foreground hover:bg-muted">Revertir</button>
            {(event.kind === 'manual_expense' || event.kind === 'card_purchase') && <button type="button" onClick={() => beginAction('refund')} className="rounded-lg border border-input px-3 py-2 text-sm font-semibold text-foreground hover:bg-muted">Devolución</button>}
            {!isCorrection && <button type="button" onClick={() => beginAction('adjust')} className="rounded-lg border border-input px-3 py-2 text-sm font-semibold text-foreground hover:bg-muted">Ajustar</button>}
          </div>

          {action && (
            <div className="mt-4 rounded-lg border border-border bg-muted/30 p-4">
              <h4 className="text-sm font-bold text-foreground">{action === 'reconcile' ? 'Confirmar conciliación' : `${action === 'reverse' ? 'Revertir' : action === 'refund' ? 'Registrar devolución' : 'Registrar ajuste'}`}</h4>
              {action === 'reconcile' ? (
                <div className="mt-3"><FormField label="Referencia opcional" htmlFor="reconciliation-reference"><input id="reconciliation-reference" value={reference} maxLength={120} onChange={(input) => setReference(input.target.value)} className={FIELD_CLASS} /></FormField></div>
              ) : (
                <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-[10rem_minmax(0,1fr)]">
                  <FormField label="Fecha efectiva" htmlFor="correction-date"><input id="correction-date" type="date" value={occurredOn} onChange={(input) => setOccurredOn(input.target.value)} className={FIELD_CLASS} /></FormField>
                  <FormField label="Motivo" htmlFor="correction-description"><input id="correction-description" value={description} maxLength={200} onChange={(input) => setDescription(input.target.value)} className={FIELD_CLASS} /></FormField>
                </div>
              )}
              <p className="mt-3 text-xs text-muted-foreground">Esta acción se confirma en el servidor y conserva la trazabilidad del movimiento original.</p>
              <div className="mt-3 flex justify-end gap-2">
                <button type="button" disabled={submitting} onClick={() => { setAction(null); setError(null); }} className="rounded-lg border border-input px-3 py-2 text-sm font-semibold text-foreground hover:bg-muted">Cancelar</button>
                <button type="button" disabled={submitting} onClick={() => void confirmAction()} className="rounded-lg bg-primary px-3 py-2 text-sm font-bold text-primary-foreground hover:bg-primary/90 disabled:opacity-50">{submitting ? 'Confirmando…' : 'Confirmar'}</button>
              </div>
            </div>
          )}
        </div>
      </div>
    </DialogShell>
  );
}

function DialogShell({ title, description, onClose, closeDisabled = false, wide = false, children }: { title: string; description: string; onClose: () => void; closeDisabled?: boolean; wide?: boolean; children: ReactNode }) {
  const titleId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!dialogRef.current?.contains(document.activeElement)) dialogRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !closeDisabled) onClose();
    };
    document.addEventListener('keydown', onKey);
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = '';
    };
  }, [closeDisabled, onClose]);
  return (
    <div role="dialog" aria-modal="true" aria-labelledby={titleId} className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4" onMouseDown={(event) => { if (event.target === event.currentTarget && !closeDisabled) onClose(); }}>
      <div ref={dialogRef} tabIndex={-1} className={`max-h-[90vh] w-full overflow-y-auto rounded-xl border border-border bg-popover p-5 text-popover-foreground shadow-sm focus:outline-none ${wide ? 'max-w-3xl' : 'max-w-xl'}`}>
        <div className="mb-5 flex items-start justify-between gap-3">
          <div><h2 id={titleId} className="text-lg font-bold text-popover-foreground">{title}</h2><p className="mt-1 text-xs text-muted-foreground">{description}</p></div>
          <button type="button" onClick={onClose} disabled={closeDisabled} className="grid h-8 w-8 shrink-0 place-items-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-50" aria-label="Cerrar"><XIcon className="h-4 w-4" /></button>
        </div>
        {children}
      </div>
    </div>
  );
}

function FormField({ label, htmlFor, children }: { label: string; htmlFor: string; children: ReactNode }) {
  return <div className="flex flex-col gap-1.5"><label htmlFor={htmlFor} className="text-xs font-bold text-popover-foreground">{label}</label>{children}</div>;
}

function DetailTerm({ label, value }: { label: string; value: string }) {
  return <div><dt className="text-xs font-semibold text-muted-foreground">{label}</dt><dd className="mt-0.5 text-sm text-foreground">{value}</dd></div>;
}

function ComponentRow({ label, detail, amount, currency }: { label: string; detail: string; amount: string; currency: CurrencyCode }) {
  return <div className="flex flex-col justify-between gap-1 rounded-lg border border-border px-3 py-2 text-sm sm:flex-row sm:items-center"><div><p className="font-semibold text-foreground">{label}</p><p className="text-xs text-muted-foreground">{detail}</p></div><p className="font-bold text-foreground">{formatMoney(amount, currency)}</p></div>;
}

function primaryMoney(event: FinancialEvent | null): { amount: string; currency: CurrencyCode } | null {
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
  const labels = [
    ...event.account_postings.map(
      (posting) =>
        references.accounts.find((item) => item.id === posting.account_id)?.name ??
        `Cuenta #${posting.account_id}`,
    ),
    ...event.card_postings.map((posting) => cardBookLabel(posting.card_currency_book_id, references)),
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
  if (!posting) return 'No aplica';
  return references.categories.find((category) => category.id === posting.category_id)?.name ?? `Categoría #${posting.category_id}`;
}

function impactLabel(event: FinancialEvent): string {
  if (event.kind === 'card_payment') return 'Caja y obligación; no es gasto';
  if (event.kind === 'loan_disbursement') return 'Caja y principal; no es ingreso';
  if (event.kind === 'loan_payment') return 'Caja, principal y costos';
  if (event.kind === 'account_transfer') return 'Transferencia entre cuentas';
  if (event.kind === 'refund' || event.kind === 'reversal' || event.kind === 'adjustment') return 'Corrección trazable';
  return event.result_postings[0]?.type === 'income' ? 'Resultado: ingreso' : 'Resultado: gasto';
}

function componentLabel(component: string): string {
  const labels: Record<string, string> = { manual: 'manual', interest: 'interés', insurance: 'seguro', fee: 'comisión', other: 'otro costo', purchase: 'compra' };
  return labels[component] ?? component;
}

function formatDate(value: string): string {
  const [year, month, day] = value.split('-');
  return `${day}-${month}-${year}`;
}

function conflictMessage(code: string): string {
  const messages: Record<string, string> = {
    reconciled_event_locked: 'Un movimiento conciliado no se puede editar. Usa una corrección trazable.',
    specialized_event_locked: 'Este movimiento se corrige mediante reverso, devolución o ajuste.',
    event_already_reconciled: 'El movimiento ya fue conciliado.',
    event_already_corrected: 'El movimiento ya tiene una corrección activa.',
    event_not_refundable: 'Este tipo de movimiento no admite devolución.',
    event_not_adjustable: 'Una corrección no se puede ajustar de forma recursiva.',
  };
  return messages[code] ?? 'La acción no es compatible con el estado actual del movimiento.';
}

function XIcon(props: SVGProps<SVGSVGElement>) {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" {...props}><path d="M18 6 6 18" /><path d="m6 6 12 12" /></svg>;
}
