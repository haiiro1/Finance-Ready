import { useEffect, useId, useRef, useState } from 'react';
import type { FormEvent, ReactNode, SVGProps } from 'react';
import type {
  CurrencyCode,
  FinancialAccount,
  FinancialCard,
  FinancialCategory,
  FinancialEvent,
  RenewalPayRequest,
  Subscription,
  SubscriptionCreate,
  SubscriptionFrequency,
  SubscriptionRenewalList,
} from '@finance-ready/shared-types';
import { Card } from '@finance-ready/ui-kit';
import { useAuth } from '../auth/useAuth';
import { listAllAccounts } from '../banks/banksApi';
import { listAllCards } from '../cards/cardsApi';
import { DialogShell } from '../shell/DialogShell';
import {
  changeSubscriptionStatus,
  createSubscription,
  listRenewals,
  listSubscriptions,
  payRenewal,
  skipRenewal,
  updateSubscription,
} from '../subscriptions/subscriptionsApi';
import type { SubscriptionAction } from '../subscriptions/subscriptionsApi';
import { listAllCategories } from '../transactions/categoriesApi';
import {
  canonicalMoney,
  formatCanonicalMoneyInput,
  formatMoney,
  formatMoneyInput,
} from '../transactions/money';
import { NewCategoryInline } from '../transactions/NewCategoryInline';
import { listFinancialEvents } from '../transactions/transactionsApi';
import type { TransactionsApiError } from '../transactions/transactionsApi';
import { errorMessage, frequencyLabel } from '../subscriptions/subscriptionText';

type Filter = 'active' | 'paused' | 'cancelled' | 'all';

const FILTERS: Array<{ value: Filter; label: string }> = [
  { value: 'active', label: 'Activas' },
  { value: 'paused', label: 'Pausadas' },
  { value: 'cancelled', label: 'Canceladas' },
  { value: 'all', label: 'Todas' },
];

const CURRENCIES: CurrencyCode[] = ['CLP', 'USD', 'EUR'];

type References = {
  accounts: FinancialAccount[];
  cards: FinancialCard[];
  categories: FinancialCategory[];
};

type ListState = {
  key: string;
  items: Subscription[];
  nextCursor: string | null;
  error: string | null;
};

const INPUT_CLASS =
  'h-10 w-full rounded-lg border border-input bg-background px-3 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-60';
const SECONDARY_BUTTON =
  'inline-flex h-10 items-center justify-center rounded-lg border border-input px-3.5 text-sm font-semibold text-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50';
const PRIMARY_BUTTON =
  'inline-flex h-10 items-center justify-center rounded-lg bg-primary px-4 text-sm font-bold text-primary-foreground hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50';

function asApiError(error: unknown): TransactionsApiError {
  if (error !== null && typeof error === 'object' && 'code' in error) {
    return error as TransactionsApiError;
  }
  return { status: null, code: 'unexpected_error', message: '', field: null };
}

function createKey(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') return globalThis.crypto.randomUUID();
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

/** Same intent keeps the same idempotency key, so a retry after a lost response is not duplicated. */
function useIdempotencyKey() {
  const attempt = useRef<{ fingerprint: string; key: string } | null>(null);
  return (payload: unknown) => {
    const fingerprint = JSON.stringify(payload);
    if (attempt.current?.fingerprint !== fingerprint) {
      attempt.current = { fingerprint, key: createKey() };
    }
    return attempt.current.key;
  };
}

function formatDate(value: string, withYear = false): string {
  const date = new Date(`${value}T12:00:00`);
  const sameYear = date.getFullYear() === new Date().getFullYear();
  return new Intl.DateTimeFormat('es-CL', {
    day: 'numeric',
    month: 'short',
    ...(withYear || !sameYear ? { year: 'numeric' } : {}),
  }).format(date);
}

function localToday(): string {
  const now = new Date();
  const offset = now.getTimezoneOffset() * 60000;
  return new Date(now.getTime() - offset).toISOString().slice(0, 10);
}

function instrumentLabel(subscription: Subscription, references: References | null): string {
  if (subscription.account_id) {
    return (
      references?.accounts.find((item) => item.id === subscription.account_id)?.name ?? 'Cuenta'
    );
  }
  if (subscription.card_id) {
    const card = references?.cards.find((item) => item.id === subscription.card_id);
    if (!card) return 'Tarjeta';
    return card.last_four ? `${card.alias} •••• ${card.last_four}` : card.alias;
  }
  return 'Sin medio de pago';
}

export function SuscripcionesPage() {
  const { token, logout } = useAuth();
  const [filter, setFilter] = useState<Filter>('active');
  const [reload, setReload] = useState(0);
  const [list, setList] = useState<ListState | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [references, setReferences] = useState<References | null>(null);
  const [referencesError, setReferencesError] = useState(false);
  const [referencesAttempt, setReferencesAttempt] = useState(0);
  const [creating, setCreating] = useState(false);
  // Kept apart from the list so the dialog stays open when a change moves it out of the filter.
  const [selected, setSelected] = useState<Subscription | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const createTriggerRef = useRef<HTMLButtonElement>(null);
  const requestKey = `${filter}:${reload}`;
  const loading = list?.key !== requestKey;

  useEffect(() => {
    if (!token) return;
    let active = true;
    const key = `${filter}:${reload}`;
    listSubscriptions(token, {
      status: filter === 'all' ? undefined : filter,
      include_archived: filter === 'all',
      limit: 100,
    })
      .then((response) => {
        if (active) {
          setList({ key, items: response.items, nextCursor: response.next_cursor, error: null });
        }
      })
      .catch((caught: unknown) => {
        if (!active) return;
        const error = asApiError(caught);
        if (error.status === 401) return logout();
        setList({ key, items: [], nextCursor: null, error: errorMessage(error) });
      });
    return () => {
      active = false;
    };
  }, [token, filter, reload, logout]);

  useEffect(() => {
    if (!token) return;
    let active = true;
    Promise.all([listAllAccounts(token), listAllCards(token), listAllCategories(token)])
      .then(([accounts, cards, categories]) => {
        if (!active) return;
        setReferences({
          accounts: accounts.filter((item) => !item.archived_at),
          cards: cards.filter((item) => !item.archived_at),
          categories: categories.filter((item) => item.type === 'expense' && !item.deleted_at),
        });
        setReferencesError(false);
      })
      .catch((caught: unknown) => {
        if (!active) return;
        if (asApiError(caught).status === 401) return logout();
        setReferencesError(true);
      });
    return () => {
      active = false;
    };
  }, [token, referencesAttempt, logout]);

  const items = loading ? [] : (list?.items ?? []);

  const replaceItem = (updated: Subscription) => {
    setList((current) => {
      if (!current) return current;
      const hidden =
        filter !== 'all' && (Boolean(updated.archived_at) || updated.status !== filter);
      return {
        ...current,
        items: hidden
          ? current.items.filter((item) => item.id !== updated.id)
          : current.items.map((item) => (item.id === updated.id ? updated : item)),
      };
    });
  };

  const loadMore = async () => {
    if (!token || !list?.nextCursor) return;
    setLoadingMore(true);
    try {
      const response = await listSubscriptions(token, {
        status: filter === 'all' ? undefined : filter,
        include_archived: filter === 'all',
        limit: 100,
        cursor: list.nextCursor,
      });
      setList((current) =>
        current
          ? {
              ...current,
              items: [...current.items, ...response.items],
              nextCursor: response.next_cursor,
            }
          : current,
      );
    } catch (caught) {
      const error = asApiError(caught);
      if (error.status === 401) return logout();
      setFeedback(errorMessage(error));
    } finally {
      setLoadingMore(false);
    }
  };

  return (
    <div className="flex flex-col gap-6 pb-20 sm:pb-0">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-2xl font-bold text-foreground">Suscripciones</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Lo que pagas cada semana, mes o año. Un cobro llega a Finanzas solo cuando lo registras.
          </p>
        </div>
        {/* Fixed at the bottom on mobile, like Finanzas, so adding stays one tap away. */}
        <button
          ref={createTriggerRef}
          type="button"
          onClick={() => setCreating(true)}
          disabled={!references}
          className="fixed inset-x-4 bottom-4 z-30 flex h-12 items-center justify-center rounded-lg bg-primary px-4 text-sm font-bold text-primary-foreground shadow-sm transition-colors hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50 sm:static sm:h-10 sm:shrink-0 sm:shadow-none"
        >
          Nueva suscripción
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
          <p>No pudimos cargar tus cuentas, tarjetas y categorías.</p>
          <button
            type="button"
            onClick={() => {
              setReferencesError(false);
              setReferencesAttempt((value) => value + 1);
            }}
            className="mt-2 font-bold underline"
          >
            Reintentar
          </button>
        </div>
      )}

      {filter === 'active' && !loading && !list?.error && items.length > 0 && (
        <NextChargeSummary items={items} references={references} onOpen={setSelected} />
      )}

      <div
        role="group"
        aria-label="Filtrar suscripciones"
        className="flex max-w-full gap-2 overflow-x-auto pb-1 sm:pb-0"
      >
        {FILTERS.map((option) => {
          const pressed = filter === option.value;
          return (
            <button
              key={option.value}
              type="button"
              aria-pressed={pressed}
              onClick={() => setFilter(option.value)}
              className={`inline-flex h-9 shrink-0 items-center rounded-full border px-3.5 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                pressed
                  ? 'border-primary bg-primary/10 text-foreground'
                  : 'border-border bg-card text-muted-foreground hover:text-foreground'
              }`}
            >
              {option.label}
            </button>
          );
        })}
      </div>

      <Card className="overflow-hidden p-0">
        {loading ? (
          <div
            aria-busy="true"
            aria-label="Cargando suscripciones"
            className="divide-y divide-border"
          >
            {[0, 1, 2].map((row) => (
              <div key={row} className="flex items-center gap-3 px-4 py-3.5 sm:px-5">
                <div className="h-10 w-10 animate-pulse rounded-full bg-muted" />
                <div className="flex-1">
                  <div className="h-4 w-40 animate-pulse rounded bg-muted" />
                  <div className="mt-2 h-3 w-24 animate-pulse rounded bg-muted" />
                </div>
              </div>
            ))}
          </div>
        ) : list?.error ? (
          <div role="alert" className="p-5">
            <p className="text-sm font-semibold text-foreground">
              No pudimos cargar tus suscripciones.
            </p>
            <p className="mt-1 text-xs text-muted-foreground">{list.error}</p>
            <button
              type="button"
              onClick={() => setReload((value) => value + 1)}
              className={`mt-3 ${SECONDARY_BUTTON}`}
            >
              Reintentar
            </button>
          </div>
        ) : items.length === 0 ? (
          <div className="p-8 text-center">
            <p className="text-sm font-semibold text-foreground">
              {filter === 'active'
                ? 'Aún no tienes suscripciones activas'
                : filter === 'paused'
                  ? 'No tienes suscripciones pausadas'
                  : filter === 'cancelled'
                    ? 'No tienes suscripciones canceladas'
                    : 'Aún no tienes suscripciones'}
            </p>
            {(filter === 'active' || filter === 'all') && (
              <p className="mt-1 text-sm text-muted-foreground">
                Agrega tus servicios para ver cuándo se cobra cada uno.
              </p>
            )}
          </div>
        ) : (
          <ul className="divide-y divide-border">
            {items.map((item) => (
              <li key={item.id}>
                <SubscriptionRow
                  subscription={item}
                  references={references}
                  onOpen={() => setSelected(item)}
                />
              </li>
            ))}
          </ul>
        )}
        {!loading && list?.nextCursor && (
          <button
            type="button"
            onClick={loadMore}
            disabled={loadingMore}
            className="flex h-11 w-full items-center justify-center border-t border-border text-sm font-semibold text-primary hover:bg-muted/50 disabled:opacity-60"
          >
            {loadingMore ? 'Cargando…' : 'Cargar más'}
          </button>
        )}
      </Card>

      <Card className="p-4 sm:p-5">
        <h3 className="text-sm font-semibold text-foreground">Pagos compartidos</h3>
        <p className="mt-1 text-sm text-muted-foreground">
          Pronto podrás repartir una suscripción con otras personas y llevar la cuenta de lo que te
          deben. Por ahora cada suscripción es solo tuya.
        </p>
      </Card>

      {creating && references && token && (
        <SubscriptionFormDialog
          token={token}
          references={references}
          onReferencesChange={setReferences}
          onClose={() => {
            setCreating(false);
            requestAnimationFrame(() => createTriggerRef.current?.focus());
          }}
          onSaved={(saved) => {
            setCreating(false);
            setFeedback(`Agregaste ${saved.name}.`);
            setReload((value) => value + 1);
          }}
          onUnauthorized={logout}
        />
      )}

      {selected && token && (
        <SubscriptionDialog
          key={selected.id}
          token={token}
          subscription={selected}
          references={references}
          onReferencesChange={setReferences}
          onClose={() => setSelected(null)}
          onChanged={(updated, message) => {
            replaceItem(updated);
            setSelected(updated);
            if (message) setFeedback(message);
          }}
          onUnauthorized={logout}
        />
      )}
    </div>
  );
}

function NextChargeSummary({
  items,
  references,
  onOpen,
}: {
  items: Subscription[];
  references: References | null;
  onOpen: (subscription: Subscription) => void;
}) {
  const overdue = items.filter((item) => item.is_overdue);
  // Overdue charges get their own warning below; the headline is the next one still ahead.
  const upcoming = items.filter((item) => !item.is_overdue);
  const next = (upcoming.length ? upcoming : items).reduce<Subscription | null>(
    (best, item) =>
      item.next_renewal_on && (!best || item.next_renewal_on < (best.next_renewal_on ?? ''))
        ? item
        : best,
    null,
  );
  if (!next?.next_renewal_on) return null;
  return (
    <Card className="overflow-hidden">
      <div className="flex flex-col gap-4 p-4 sm:flex-row sm:items-end sm:justify-between sm:p-5">
        <div>
          <h3 className="text-sm text-muted-foreground">Próximo cobro</h3>
          <p className="mt-1 text-2xl font-bold tabular-nums text-foreground">
            {formatMoney(next.amount, next.currency)}
          </p>
          <p className="mt-1 text-sm text-foreground">
            {next.name}, {formatDate(next.next_renewal_on)}
            {(next.account_id || next.card_id) && (
              <span className="text-muted-foreground"> en {instrumentLabel(next, references)}</span>
            )}
          </p>
        </div>
        <dl className="grid grid-cols-2 gap-x-6 gap-y-1 text-sm sm:text-right">
          <dt className="text-muted-foreground">Activas</dt>
          <dd className="text-right font-semibold tabular-nums text-foreground">{items.length}</dd>
          <dt className="text-muted-foreground">Por registrar</dt>
          <dd
            className={`text-right font-semibold tabular-nums ${
              overdue.length ? 'text-amber-700 dark:text-amber-300' : 'text-foreground'
            }`}
          >
            {overdue.length}
          </dd>
        </dl>
      </div>
      {overdue.length > 0 && (
        <div className="border-t border-border bg-amber-50/60 px-4 py-3 text-sm text-amber-900 dark:bg-amber-950/20 dark:text-amber-200 sm:px-5">
          Ya pasó la fecha de cobro de{' '}
          {overdue.map((item, index) => (
            <span key={item.id}>
              {index > 0 && (index === overdue.length - 1 ? ' y ' : ', ')}
              <button
                type="button"
                onClick={() => onOpen(item)}
                className="font-semibold underline underline-offset-2"
              >
                {item.name}
              </button>
            </span>
          ))}
          . Registra el pago o márcalo como omitido.
        </div>
      )}
    </Card>
  );
}

function SubscriptionRow({
  subscription,
  references,
  onOpen,
}: {
  subscription: Subscription;
  references: References | null;
  onOpen: () => void;
}) {
  const statusLabel = subscription.archived_at
    ? 'Archivada'
    : subscription.status === 'paused'
      ? 'Pausada'
      : subscription.status === 'cancelled'
        ? 'Cancelada'
        : null;
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={`${subscription.name}, ${formatMoney(subscription.amount, subscription.currency)}, ${frequencyLabel(
        subscription.frequency,
        subscription.interval_count,
      ).toLowerCase()}${statusLabel ? `, ${statusLabel.toLowerCase()}` : ''}${
        subscription.is_overdue ? ', cobro por registrar' : ''
      }`}
      className="grid w-full grid-cols-[2.5rem_minmax(0,1fr)_auto] items-center gap-3 px-4 py-3.5 text-left transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring sm:grid-cols-[2.5rem_minmax(0,1fr)_auto_1rem] sm:gap-3.5 sm:px-5"
    >
      <span
        className={`flex h-10 w-10 items-center justify-center rounded-full text-base font-bold ${
          statusLabel
            ? 'bg-muted text-muted-foreground'
            : 'bg-teal-50 text-teal-700 dark:bg-teal-950 dark:text-teal-300'
        }`}
        aria-hidden="true"
      >
        {subscription.name.charAt(0).toUpperCase()}
      </span>
      <div className="min-w-0">
        <p className="truncate text-sm font-semibold text-foreground">{subscription.name}</p>
        <div className="mt-1 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
          <span className="rounded-md bg-muted px-2 py-0.5 text-[11px] font-medium text-foreground">
            {frequencyLabel(subscription.frequency, subscription.interval_count)}
          </span>
          <span className="max-w-full truncate">{instrumentLabel(subscription, references)}</span>
          {statusLabel && <span className="font-semibold">{statusLabel}</span>}
          {subscription.is_overdue && (
            <span className="font-semibold text-amber-700 dark:text-amber-300">
              Cobro por registrar
            </span>
          )}
        </div>
      </div>
      <div className="text-right">
        <p className="whitespace-nowrap text-sm font-bold tabular-nums text-foreground sm:text-base">
          {formatMoney(subscription.amount, subscription.currency)}
        </p>
        {subscription.next_renewal_on && !statusLabel && (
          <p className="mt-0.5 text-xs text-muted-foreground">
            {formatDate(subscription.next_renewal_on)}
          </p>
        )}
      </div>
      <ChevronRightIcon
        className="hidden h-4 w-4 text-muted-foreground/60 sm:block"
        aria-hidden="true"
      />
    </button>
  );
}

type View = 'detail' | 'edit' | 'pay';

function SubscriptionDialog({
  token,
  subscription,
  references,
  onReferencesChange,
  onClose,
  onChanged,
  onUnauthorized,
}: {
  token: string;
  subscription: Subscription;
  references: References | null;
  onReferencesChange: (references: References) => void;
  onClose: () => void;
  onChanged: (subscription: Subscription, message?: string) => void;
  onUnauthorized: () => void;
}) {
  const [view, setView] = useState<View>('detail');
  const [renewals, setRenewals] = useState<{
    key: string;
    data: SubscriptionRenewalList | null;
    error: string | null;
  } | null>(null);
  const [busy, setBusy] = useState<SubscriptionAction | 'skip' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const skipKey = useIdempotencyKey();
  // Reload renewals whenever the subscription changes (pay, skip, edit, resume).
  const renewalsKey = subscription.updated_at;
  const renewalsLoading = renewals?.key !== renewalsKey;

  useEffect(() => {
    let active = true;
    listRenewals(token, subscription.id)
      .then((data) => {
        if (active) setRenewals({ key: renewalsKey, data, error: null });
      })
      .catch((caught: unknown) => {
        if (!active) return;
        const apiError = asApiError(caught);
        if (apiError.status === 401) return onUnauthorized();
        setRenewals({ key: renewalsKey, data: null, error: errorMessage(apiError) });
      });
    return () => {
      active = false;
    };
  }, [token, subscription.id, renewalsKey, onUnauthorized]);

  const run = async (
    action: SubscriptionAction | 'skip',
    call: () => Promise<Subscription>,
    message: string,
  ) => {
    setBusy(action);
    setError(null);
    try {
      onChanged(await call(), message);
    } catch (caught) {
      const apiError = asApiError(caught);
      if (apiError.status === 401) return onUnauthorized();
      setError(errorMessage(apiError));
    } finally {
      setBusy(null);
    }
  };

  const changeStatus = (action: SubscriptionAction, message: string) =>
    run(action, () => changeSubscriptionStatus(token, subscription.id, action), message);

  if (view === 'edit' && references) {
    return (
      <SubscriptionFormDialog
        token={token}
        references={references}
        onReferencesChange={onReferencesChange}
        subscription={subscription}
        onClose={() => setView('detail')}
        onSaved={(saved) => {
          onChanged(saved, 'Guardaste los cambios.');
          setView('detail');
        }}
        onUnauthorized={onUnauthorized}
      />
    );
  }

  if (view === 'pay' && references && subscription.next_renewal_on) {
    return (
      <PayRenewalDialog
        token={token}
        subscription={subscription}
        dueOn={subscription.next_renewal_on}
        references={references}
        onReferencesChange={onReferencesChange}
        onClose={() => setView('detail')}
        onPaid={(updated) => {
          onChanged(updated, `Registraste el pago de ${updated.name}.`);
          setView('detail');
        }}
        onUnauthorized={onUnauthorized}
      />
    );
  }

  const active = subscription.status === 'active' && !subscription.archived_at;
  const paused = subscription.status === 'paused' && !subscription.archived_at;
  const cancelled = subscription.status === 'cancelled';
  const category = references?.categories.find((item) => item.id === subscription.category_id);
  const statusText = subscription.archived_at
    ? 'Archivada'
    : paused
      ? 'Pausada'
      : cancelled
        ? 'Cancelada'
        : 'Activa';

  return (
    <DialogShell
      title={subscription.name}
      description={`${formatMoney(subscription.amount, subscription.currency)}, ${frequencyLabel(
        subscription.frequency,
        subscription.interval_count,
      ).toLowerCase()}`}
      onClose={onClose}
      closeDisabled={busy !== null}
      wide
    >
      <div className="flex flex-col gap-5">
        {subscription.is_overdue && subscription.next_renewal_on && (
          <p className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-200">
            El cobro del {formatDate(subscription.next_renewal_on, true)} ya pasó y no está
            registrado.
          </p>
        )}

        <dl className="grid grid-cols-2 gap-4 sm:grid-cols-3">
          <DetailTerm label="Estado" value={statusText} />
          <DetailTerm
            label="Próximo cobro"
            value={
              active && subscription.next_renewal_on
                ? formatDate(subscription.next_renewal_on, true)
                : 'Sin cobros programados'
            }
          />
          <DetailTerm label="Medio de pago" value={instrumentLabel(subscription, references)} />
          <DetailTerm label="Categoría" value={category?.name ?? 'Sin categoría'} />
          <DetailTerm
            label="Pagos registrados"
            value={
              subscription.paid_renewal_count === 0 || !subscription.last_paid_on
                ? 'Ninguno'
                : `${subscription.paid_renewal_count}, el último del ${formatDate(
                    subscription.last_paid_on,
                    true,
                  )}`
            }
          />
        </dl>

        {error && (
          <p role="alert" className="text-sm font-medium text-rose-700 dark:text-rose-300">
            {error}
          </p>
        )}

        <div className="flex flex-wrap gap-2">
          {active && (
            <>
              <button
                type="button"
                onClick={() => setView('pay')}
                disabled={busy !== null || !references}
                className={PRIMARY_BUTTON}
              >
                Registrar pago
              </button>
              <button
                type="button"
                disabled={busy !== null}
                onClick={() => {
                  const dueOn = subscription.next_renewal_on;
                  if (!dueOn) return;
                  run(
                    'skip',
                    async () =>
                      (
                        await skipRenewal(token, subscription.id, {
                          due_on: dueOn,
                          idempotency_key: skipKey({ id: subscription.id, due_on: dueOn }),
                        })
                      ).subscription,
                    `Omitiste el cobro del ${formatDate(dueOn)}.`,
                  );
                }}
                className={SECONDARY_BUTTON}
              >
                {busy === 'skip' ? 'Omitiendo…' : 'Omitir este cobro'}
              </button>
            </>
          )}
          {(active || paused) && (
            <button
              type="button"
              onClick={() => setView('edit')}
              disabled={busy !== null || !references}
              className={SECONDARY_BUTTON}
            >
              Editar
            </button>
          )}
          {active && (
            <button
              type="button"
              disabled={busy !== null}
              onClick={() => changeStatus('pause', `Pausaste ${subscription.name}.`)}
              className={SECONDARY_BUTTON}
            >
              {busy === 'pause' ? 'Pausando…' : 'Pausar'}
            </button>
          )}
          {paused && (
            <button
              type="button"
              disabled={busy !== null}
              onClick={() => changeStatus('resume', `Reanudaste ${subscription.name}.`)}
              className={PRIMARY_BUTTON}
            >
              {busy === 'resume' ? 'Reanudando…' : 'Reanudar'}
            </button>
          )}
          {(active || paused) && (
            <button
              type="button"
              disabled={busy !== null}
              onClick={() => {
                if (
                  window.confirm(
                    `¿Cancelar ${subscription.name}? Dejará de tener cobros y no se puede reactivar.`,
                  )
                ) {
                  changeStatus('cancel', `Cancelaste ${subscription.name}.`);
                }
              }}
              className={`${SECONDARY_BUTTON} text-rose-700 dark:text-rose-300`}
            >
              {busy === 'cancel' ? 'Cancelando…' : 'Cancelar suscripción'}
            </button>
          )}
          {(paused || cancelled) && !subscription.archived_at && (
            <button
              type="button"
              disabled={busy !== null}
              onClick={() => changeStatus('archive', `Archivaste ${subscription.name}.`)}
              className={SECONDARY_BUTTON}
            >
              {busy === 'archive' ? 'Archivando…' : 'Archivar'}
            </button>
          )}
        </div>

        <section aria-labelledby="renewals-title" className="border-t border-border pt-4">
          <h3 id="renewals-title" className="text-sm font-semibold text-foreground">
            Cobros
          </h3>
          {renewalsLoading ? (
            <div aria-busy="true" className="mt-3 h-16 animate-pulse rounded-lg bg-muted" />
          ) : renewals?.error ? (
            <p role="alert" className="mt-2 text-sm text-muted-foreground">
              {renewals.error}
            </p>
          ) : (
            <RenewalLists data={renewals?.data ?? null} currency={subscription.currency} />
          )}
        </section>
      </div>
    </DialogShell>
  );
}

function RenewalLists({
  data,
  currency,
}: {
  data: SubscriptionRenewalList | null;
  currency: CurrencyCode;
}) {
  if (!data) return null;
  return (
    <div className="mt-3 grid grid-cols-1 gap-5 sm:grid-cols-2">
      <div>
        <h4 className="text-xs font-semibold text-muted-foreground">Próximos</h4>
        {data.upcoming.length === 0 ? (
          <p className="mt-2 text-sm text-muted-foreground">Sin cobros programados.</p>
        ) : (
          <>
            <ul className="mt-2 divide-y divide-border rounded-lg border border-border">
              {data.upcoming.map((item) => (
                <li key={item.due_on} className="flex justify-between px-3 py-2 text-sm">
                  <span className="text-foreground">{formatDate(item.due_on, true)}</span>
                  <span className="tabular-nums text-muted-foreground">
                    {item.amount ? formatMoney(item.amount, currency) : ''}
                  </span>
                </li>
              ))}
            </ul>
            <p className="mt-2 text-xs text-muted-foreground">
              Todavía no son gastos. Pasan a Finanzas cuando registras el pago.
            </p>
          </>
        )}
      </div>
      <div>
        <h4 className="text-xs font-semibold text-muted-foreground">Registrados</h4>
        {data.recorded.length === 0 ? (
          <p className="mt-2 text-sm text-muted-foreground">Aún no registras cobros.</p>
        ) : (
          <ul className="mt-2 divide-y divide-border rounded-lg border border-border">
            {data.recorded.map((item) => (
              <li key={item.due_on} className="flex justify-between gap-3 px-3 py-2 text-sm">
                <span className="text-foreground">{formatDate(item.due_on, true)}</span>
                <span
                  className={`tabular-nums ${
                    item.status === 'paid'
                      ? 'font-semibold text-foreground'
                      : 'text-muted-foreground'
                  }`}
                >
                  {item.status === 'paid'
                    ? item.amount
                      ? formatMoney(item.amount, currency)
                      : 'Pagado'
                    : 'Omitido'}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

function SubscriptionFormDialog({
  token,
  references,
  onReferencesChange,
  subscription,
  onClose,
  onSaved,
  onUnauthorized,
}: {
  token: string;
  references: References;
  onReferencesChange: (references: References) => void;
  subscription?: Subscription;
  onClose: () => void;
  onSaved: (subscription: Subscription) => void;
  onUnauthorized: () => void;
}) {
  const formId = useId();
  const [name, setName] = useState(subscription?.name ?? '');
  const [currency, setCurrency] = useState<CurrencyCode>(subscription?.currency ?? 'CLP');
  const [amount, setAmount] = useState(
    subscription ? formatCanonicalMoneyInput(subscription.amount, subscription.currency) : '',
  );
  const [frequency, setFrequency] = useState<SubscriptionFrequency>(
    subscription?.frequency ?? 'monthly',
  );
  const [interval, setInterval] = useState(String(subscription?.interval_count ?? 1));
  const [anchorOn, setAnchorOn] = useState(subscription?.anchor_on ?? localToday());
  const [payer, setPayer] = useState(
    subscription?.account_id
      ? `account:${subscription.account_id}`
      : subscription?.card_id
        ? `card:${subscription.card_id}`
        : '',
  );
  const [categoryId, setCategoryId] = useState(String(subscription?.category_id ?? ''));
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const accounts = references.accounts.filter((item) => item.currency === currency);
  // An account in another currency stops being valid when the currency changes.
  const payerValue =
    payer.startsWith('account:') && !accounts.some((item) => `account:${item.id}` === payer)
      ? ''
      : payer;
  const locked = Boolean(subscription && subscription.paid_renewal_count > 0);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    if (!name.trim()) return setError('Escribe el nombre del servicio.');
    const parsed = canonicalMoney(amount, currency);
    if (!parsed.value) return setError(parsed.error);
    const intervalCount = Number(interval);
    if (!Number.isInteger(intervalCount) || intervalCount < 1 || intervalCount > 12) {
      return setError('La repetición debe ser entre 1 y 12.');
    }
    if (!anchorOn) return setError('Elige la fecha de un cobro.');
    const [kind, id] = payerValue.split(':');
    const payload: SubscriptionCreate = {
      name: name.trim(),
      amount: parsed.value,
      currency,
      frequency,
      interval_count: intervalCount,
      anchor_on: anchorOn,
      account_id: kind === 'account' ? Number(id) : null,
      card_id: kind === 'card' ? Number(id) : null,
      category_id: categoryId ? Number(categoryId) : null,
    };
    setSubmitting(true);
    try {
      onSaved(
        subscription
          ? await updateSubscription(token, subscription.id, payload)
          : await createSubscription(token, payload),
      );
    } catch (caught) {
      const apiError = asApiError(caught);
      if (apiError.status === 401) return onUnauthorized();
      setError(errorMessage(apiError));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <DialogShell
      title={subscription ? `Editar ${subscription.name}` : 'Nueva suscripción'}
      description={
        subscription
          ? 'Los cambios aplican desde el próximo cobro. Los cobros ya registrados no cambian.'
          : 'Registra un servicio que pagas de forma periódica.'
      }
      onClose={onClose}
      closeDisabled={submitting}
    >
      <form onSubmit={submit} noValidate className="flex flex-col gap-4">
        <FormField label="Servicio" htmlFor={`${formId}-name`}>
          <input
            id={`${formId}-name`}
            value={name}
            onChange={(event) => setName(event.target.value)}
            maxLength={120}
            placeholder="Ej: Netflix, gimnasio, iCloud"
            className={INPUT_CLASS}
            disabled={submitting}
          />
        </FormField>
        <div className="grid grid-cols-[1fr_7rem] gap-3">
          <FormField label="Monto de cada cobro" htmlFor={`${formId}-amount`}>
            <input
              id={`${formId}-amount`}
              value={amount}
              inputMode="decimal"
              onChange={(event) => setAmount(formatMoneyInput(event.target.value, currency))}
              className={`${INPUT_CLASS} tabular-nums`}
              disabled={submitting}
            />
          </FormField>
          <FormField label="Moneda" htmlFor={`${formId}-currency`}>
            <select
              id={`${formId}-currency`}
              value={currency}
              onChange={(event) => {
                const next = event.target.value as CurrencyCode;
                const parsed = canonicalMoney(amount, currency);
                setAmount(parsed.value ? formatCanonicalMoneyInput(parsed.value, next) : '');
                setCurrency(next);
              }}
              className={INPUT_CLASS}
              disabled={submitting || locked}
              title={locked ? 'No se puede cambiar después de registrar cobros' : undefined}
            >
              {CURRENCIES.map((code) => (
                <option key={code}>{code}</option>
              ))}
            </select>
          </FormField>
        </div>
        <fieldset className="grid grid-cols-[auto_6rem_1fr] items-center gap-3">
          <legend className="mb-1.5 text-xs font-bold text-popover-foreground">
            Cada cuánto se cobra
          </legend>
          <span className="text-sm text-foreground" aria-hidden="true">
            Cada
          </span>
          <label className="sr-only" htmlFor={`${formId}-interval`}>
            Cada cuántos períodos
          </label>
          <input
            id={`${formId}-interval`}
            type="number"
            min={1}
            max={12}
            value={interval}
            onChange={(event) => setInterval(event.target.value)}
            className={INPUT_CLASS}
            disabled={submitting}
          />
          <label className="sr-only" htmlFor={`${formId}-frequency`}>
            Período
          </label>
          <select
            id={`${formId}-frequency`}
            value={frequency}
            onChange={(event) => setFrequency(event.target.value as SubscriptionFrequency)}
            className={INPUT_CLASS}
            disabled={submitting}
          >
            <option value="weekly">{interval === '1' ? 'semana' : 'semanas'}</option>
            <option value="monthly">{interval === '1' ? 'mes' : 'meses'}</option>
            <option value="yearly">{interval === '1' ? 'año' : 'años'}</option>
          </select>
          <span className="col-span-3 text-xs text-muted-foreground">
            Por ejemplo, cada 1 mes para un plan mensual o cada 1 año para uno anual. Se repite
            hasta que la pauses o la canceles.
          </span>
        </fieldset>
        <FormField label="Fecha de un cobro" htmlFor={`${formId}-anchor`}>
          <input
            id={`${formId}-anchor`}
            type="date"
            value={anchorOn}
            onChange={(event) => setAnchorOn(event.target.value)}
            className={INPUT_CLASS}
            disabled={submitting}
          />
          <span className="text-xs text-muted-foreground">
            Puede ser el último o el próximo. Si cae el 31, en meses más cortos se cobra el último
            día.
          </span>
        </FormField>
        <FormField label="Medio de pago (opcional)" htmlFor={`${formId}-payer`}>
          <select
            id={`${formId}-payer`}
            value={payerValue}
            onChange={(event) => setPayer(event.target.value)}
            className={INPUT_CLASS}
            disabled={submitting}
          >
            <option value="">Sin definir</option>
            {accounts.length > 0 && (
              <optgroup label="Cuentas">
                {accounts.map((item) => (
                  <option key={item.id} value={`account:${item.id}`}>
                    {item.name}
                  </option>
                ))}
              </optgroup>
            )}
            {references.cards.length > 0 && (
              <optgroup label="Tarjetas">
                {references.cards.map((item) => (
                  <option key={item.id} value={`card:${item.id}`}>
                    {item.last_four ? `${item.alias} •••• ${item.last_four}` : item.alias}
                  </option>
                ))}
              </optgroup>
            )}
          </select>
        </FormField>
        <CategoryField
          id={`${formId}-category`}
          token={token}
          value={categoryId}
          onChange={setCategoryId}
          references={references}
          onReferencesChange={onReferencesChange}
          disabled={submitting}
          optional
        />
        {error && (
          <p role="alert" className="text-sm font-medium text-rose-700 dark:text-rose-300">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            className={SECONDARY_BUTTON}
          >
            Volver
          </button>
          <button type="submit" disabled={submitting} className={PRIMARY_BUTTON}>
            {submitting ? 'Guardando…' : subscription ? 'Guardar cambios' : 'Agregar suscripción'}
          </button>
        </div>
      </form>
    </DialogShell>
  );
}

function CategoryField({
  id,
  token,
  value,
  onChange,
  references,
  onReferencesChange,
  disabled,
  optional = false,
}: {
  id: string;
  token: string;
  value: string;
  onChange: (value: string) => void;
  references: References;
  onReferencesChange: (references: References) => void;
  disabled: boolean;
  optional?: boolean;
}) {
  return (
    <FormField label={optional ? 'Categoría (opcional)' : 'Categoría'} htmlFor={id}>
      <select
        id={id}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className={INPUT_CLASS}
        disabled={disabled}
      >
        <option value="">{optional ? 'Sin categoría' : 'Elige una categoría'}</option>
        {references.categories.map((item) => (
          <option key={item.id} value={item.id}>
            {item.name}
          </option>
        ))}
      </select>
      <NewCategoryInline
        token={token}
        type="expense"
        disabled={disabled}
        onCreated={(category) => {
          onReferencesChange({ ...references, categories: [...references.categories, category] });
          onChange(String(category.id));
        }}
      />
    </FormField>
  );
}

function expenseOf(event: FinancialEvent): { amount: string; currency: CurrencyCode } | null {
  const posting = event.result_postings.find(
    (item) => item.type === 'expense' && item.direction === 'increase',
  );
  return posting ? { amount: posting.amount, currency: posting.currency } : null;
}

function PayRenewalDialog({
  token,
  subscription,
  dueOn,
  references,
  onReferencesChange,
  onClose,
  onPaid,
  onUnauthorized,
}: {
  token: string;
  subscription: Subscription;
  dueOn: string;
  references: References;
  onReferencesChange: (references: References) => void;
  onClose: () => void;
  onPaid: (subscription: Subscription) => void;
  onUnauthorized: () => void;
}) {
  const formId = useId();
  const today = localToday();
  const accounts = references.accounts.filter((item) => item.currency === subscription.currency);
  const [mode, setMode] = useState<'create' | 'link'>(subscription.card_id ? 'link' : 'create');
  const [accountId, setAccountId] = useState(
    String(subscription.account_id ?? (accounts.length === 1 ? accounts[0].id : '')),
  );
  const [categoryId, setCategoryId] = useState(String(subscription.category_id ?? ''));
  const [amount, setAmount] = useState(
    formatCanonicalMoneyInput(subscription.amount, subscription.currency),
  );
  const [occurredOn, setOccurredOn] = useState(dueOn < today ? dueOn : today);
  const [eventId, setEventId] = useState('');
  const [candidates, setCandidates] = useState<{
    items: FinancialEvent[];
    error: string | null;
  } | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const keyFor = useIdempotencyKey();
  const wantsCandidates = mode === 'link' && candidates === null;

  useEffect(() => {
    if (!wantsCandidates) return;
    let active = true;
    const from = new Date(`${dueOn}T12:00:00`);
    from.setDate(from.getDate() - 60);
    listFinancialEvents(token, {
      result: 'expense',
      currency: subscription.currency,
      from: from.toISOString().slice(0, 10),
      limit: 50,
    })
      .then((response) => {
        if (!active) return;
        setCandidates({
          items: response.items.filter(
            (item) => item.kind === 'manual_expense' || item.kind === 'card_purchase',
          ),
          error: null,
        });
      })
      .catch((caught: unknown) => {
        if (!active) return;
        const apiError = asApiError(caught);
        if (apiError.status === 401) return onUnauthorized();
        setCandidates({ items: [], error: errorMessage(apiError) });
      });
    return () => {
      active = false;
    };
  }, [wantsCandidates, token, dueOn, subscription.currency, onUnauthorized]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    let payload: Omit<RenewalPayRequest, 'idempotency_key'>;
    if (mode === 'link') {
      if (!eventId) return setError('Elige el gasto que corresponde a este cobro.');
      payload = { due_on: dueOn, event_id: Number(eventId) };
    } else {
      if (!accountId) return setError('Elige la cuenta desde la que salió el pago.');
      if (!categoryId) return setError('Elige una categoría de gasto.');
      const parsed = canonicalMoney(amount, subscription.currency);
      if (!parsed.value) return setError(parsed.error);
      payload = {
        due_on: dueOn,
        account_id: Number(accountId),
        category_id: Number(categoryId),
        amount: parsed.value,
        occurred_on: occurredOn,
      };
    }
    setSubmitting(true);
    try {
      const result = await payRenewal(token, subscription.id, {
        ...payload,
        idempotency_key: keyFor({ id: subscription.id, ...payload }),
      });
      onPaid(result.subscription);
    } catch (caught) {
      const apiError = asApiError(caught);
      if (apiError.status === 401) return onUnauthorized();
      setError(errorMessage(apiError));
    } finally {
      setSubmitting(false);
    }
  };

  const optionClass = (active: boolean) =>
    `rounded-lg px-3 py-2.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
      active
        ? 'bg-background text-foreground shadow-sm'
        : 'text-muted-foreground hover:text-foreground'
    }`;

  return (
    <DialogShell
      title={`Registrar pago de ${subscription.name}`}
      description={`Cobro del ${formatDate(dueOn, true)}. Quedará como gasto en Finanzas.`}
      onClose={onClose}
      closeDisabled={submitting}
    >
      <form onSubmit={submit} noValidate className="flex flex-col gap-4">
        <fieldset>
          <legend className="mb-2 text-xs font-semibold text-foreground">
            ¿Ya está en Finanzas?
          </legend>
          <div className="grid grid-cols-2 gap-2 rounded-lg bg-muted/60 p-1">
            <button
              type="button"
              aria-pressed={mode === 'create'}
              onClick={() => setMode('create')}
              disabled={submitting}
              className={optionClass(mode === 'create')}
            >
              <span className="block text-sm font-bold">No, regístralo</span>
              <span className="mt-0.5 block text-[11px]">Crea el gasto ahora</span>
            </button>
            <button
              type="button"
              aria-pressed={mode === 'link'}
              onClick={() => setMode('link')}
              disabled={submitting}
              className={optionClass(mode === 'link')}
            >
              <span className="block text-sm font-bold">Sí, ya lo registré</span>
              <span className="mt-0.5 block text-[11px]">Por ejemplo, una compra con tarjeta</span>
            </button>
          </div>
        </fieldset>

        {mode === 'create' ? (
          <>
            <FormField label="Cuenta" htmlFor={`${formId}-account`}>
              <select
                id={`${formId}-account`}
                value={accountId}
                onChange={(event) => setAccountId(event.target.value)}
                className={INPUT_CLASS}
                disabled={submitting}
              >
                <option value="">Elige una cuenta en {subscription.currency}</option>
                {accounts.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
              </select>
              {accounts.length === 0 && (
                <span className="text-xs text-muted-foreground">
                  No tienes cuentas activas en {subscription.currency}.
                </span>
              )}
            </FormField>
            <CategoryField
              id={`${formId}-category`}
              token={token}
              value={categoryId}
              onChange={setCategoryId}
              references={references}
              onReferencesChange={onReferencesChange}
              disabled={submitting}
            />
            <div className="grid grid-cols-2 gap-3">
              <FormField label="Monto pagado" htmlFor={`${formId}-amount`}>
                <input
                  id={`${formId}-amount`}
                  value={amount}
                  inputMode="decimal"
                  onChange={(event) =>
                    setAmount(formatMoneyInput(event.target.value, subscription.currency))
                  }
                  className={`${INPUT_CLASS} tabular-nums`}
                  disabled={submitting}
                />
              </FormField>
              <FormField label="Fecha del pago" htmlFor={`${formId}-date`}>
                <input
                  id={`${formId}-date`}
                  type="date"
                  value={occurredOn}
                  onChange={(event) => setOccurredOn(event.target.value)}
                  className={INPUT_CLASS}
                  disabled={submitting}
                />
              </FormField>
            </div>
          </>
        ) : (
          <FormField label="Gasto registrado" htmlFor={`${formId}-event`}>
            <select
              id={`${formId}-event`}
              value={eventId}
              onChange={(event) => setEventId(event.target.value)}
              className={INPUT_CLASS}
              disabled={submitting || !candidates || Boolean(candidates.error)}
            >
              <option value="">
                {!candidates ? 'Cargando…' : candidates.error ? 'No disponible' : 'Elige el gasto'}
              </option>
              {candidates?.items.map((item) => {
                const expense = expenseOf(item);
                return (
                  <option key={item.id} value={item.id}>
                    {formatDate(item.occurred_on)}, {item.description}
                    {expense ? `, ${formatMoney(expense.amount, expense.currency)}` : ''}
                  </option>
                );
              })}
            </select>
            <span className="text-xs text-muted-foreground">
              {candidates?.error ??
                (candidates?.items.length === 0
                  ? `No hay gastos en ${subscription.currency} de los últimos dos meses.`
                  : 'Gastos y compras con tarjeta de los últimos dos meses.')}
            </span>
          </FormField>
        )}

        {error && (
          <p role="alert" className="text-sm font-medium text-rose-700 dark:text-rose-300">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            className={SECONDARY_BUTTON}
          >
            Volver
          </button>
          <button type="submit" disabled={submitting} className={PRIMARY_BUTTON}>
            {submitting ? 'Registrando…' : 'Registrar pago'}
          </button>
        </div>
      </form>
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
