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
  SubscriptionShareRule,
  SubscriptionSummary,
} from '@finance-ready/shared-types';
import { Card } from '@finance-ready/ui-kit';
import { useAuth } from '../auth/useAuth';
import { listAllAccounts } from '../banks/banksApi';
import { listAllCards } from '../cards/cardsApi';
import { DialogShell } from '../shell/DialogShell';
import { Avatar, ChoiceChips, FormSection } from './formParts';
import { CostOverview, UpcomingCharges } from './SubscriptionOverview';
import { SharedPaymentsPanel, ShareOnCreate, ShareRuleSection } from './SharedPayments';
import type { NewShare } from './SharedPayments';
import {
  changeSubscriptionStatus,
  createSubscription,
  getSubscriptionSummary,
  listRenewals,
  setShareRule,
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
import { errorMessage, frequencyLabel } from '../subscriptions/subscriptionText';
import {
  INPUT_CLASS,
  PRIMARY_BUTTON,
  SECONDARY_BUTTON,
  asApiError,
  daysBetween,
  formatDate,
  localToday,
  nextCharges,
  relativeDay,
  splitPreview,
  useIdempotencyKey,
} from './subscriptionUi';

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
  // Paying a renewal can create new responsibilities; the shared panel reloads when this changes.
  const [sharedVersion, setSharedVersion] = useState('initial');
  const [summary, setSummary] = useState<SubscriptionSummary | null>(null);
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

  // The summary is a side panel: if it fails the list still works, so it just stays hidden.
  useEffect(() => {
    if (!token) return;
    let active = true;
    getSubscriptionSummary(token)
      .then((result) => {
        if (active) setSummary(result);
      })
      .catch((caught: unknown) => {
        if (active && asApiError(caught).status === 401) logout();
      });
    return () => {
      active = false;
    };
  }, [token, reload, sharedVersion, logout]);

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

      {summary && (
        <CostOverview
          items={summary.items}
          inClp={summary.in_clp}
          onSeeShared={() =>
            document.getElementById('pagos-compartidos')?.scrollIntoView({ behavior: 'smooth' })
          }
        />
      )}

      {filter === 'active' && !loading && !list?.error && items.length > 0 && (
        <UpcomingCharges items={items} today={localToday()} onOpen={setSelected} />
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
                  sharedWith={summary?.shared_with[item.id] ?? 0}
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

      {token && (
        <div id="pagos-compartidos" className="scroll-mt-4">
          <SharedPaymentsPanel
            token={token}
            accounts={references?.accounts ?? null}
            version={sharedVersion}
            upcoming={summary?.upcoming_shared ?? []}
            onUnauthorized={logout}
          />
        </div>
      )}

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
            setSharedVersion(updated.updated_at);
            if (message) setFeedback(message);
          }}
          onUnauthorized={logout}
        />
      )}
    </div>
  );
}

function SubscriptionRow({
  subscription,
  references,
  sharedWith,
  onOpen,
}: {
  subscription: Subscription;
  references: References | null;
  sharedWith: number;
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
          {sharedWith > 0 && (
            <span className="rounded-md bg-teal-50 px-2 py-0.5 text-[11px] font-medium text-teal-800 dark:bg-teal-950 dark:text-teal-300">
              Compartida con {sharedWith === 1 ? '1 persona' : `${sharedWith} personas`}
            </span>
          )}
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
            {subscription.is_overdue
              ? formatDate(subscription.next_renewal_on)
              : `${relativeDay(daysBetween(localToday(), subscription.next_renewal_on))}, ${formatDate(subscription.next_renewal_on)}`}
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
  const [rule, setRule] = useState<SubscriptionShareRule | null>(null);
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
        rule={rule}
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
  const myPart = rule
    ? rule.shares.length === 0
      ? { amount: subscription.amount, note: 'La pagas completa tú' }
      : {
          amount: splitPreview(
            subscription.amount,
            subscription.currency,
            rule.owner_weight,
            rule.shares.map((item) => item.weight),
          ).owner,
          note: `${rule.shares.map((item) => item.alias).join(' y ')} ${
            rule.shares.length === 1 ? 'paga' : 'pagan'
          } ${rule.owner_weight ? 'el resto' : 'todo'}`,
        }
    : null;

  return (
    <DialogShell
      title={subscription.name}
      description={`${formatMoney(subscription.amount, subscription.currency)}, ${frequencyLabel(
        subscription.frequency,
        subscription.interval_count,
      ).toLowerCase()}. ${statusText}.`}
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

        <div className="grid grid-cols-2 gap-3">
          <div className="rounded-lg bg-muted/50 p-3">
            <p className="text-xs text-muted-foreground">{active ? 'Próximo cobro' : 'Estado'}</p>
            {active && subscription.next_renewal_on ? (
              <>
                <p className="mt-1 text-xl font-bold tabular-nums text-foreground">
                  {formatMoney(subscription.amount, subscription.currency)}
                </p>
                <p className="text-xs text-foreground">
                  {subscription.is_overdue
                    ? `Venció el ${formatDate(subscription.next_renewal_on, true)}`
                    : `${relativeDay(daysBetween(localToday(), subscription.next_renewal_on))}, ${formatDate(subscription.next_renewal_on, true)}`}
                </p>
              </>
            ) : (
              <p className="mt-1 text-xl font-bold text-foreground">{statusText}</p>
            )}
          </div>
          <div className="rounded-lg bg-muted/50 p-3">
            <p className="text-xs text-muted-foreground">Tu parte de cada cobro</p>
            <p className="mt-1 text-xl font-bold tabular-nums text-foreground">
              {myPart ? formatMoney(myPart.amount, subscription.currency) : '…'}
            </p>
            <p className="text-xs text-foreground">{myPart?.note ?? ''}</p>
          </div>
        </div>

        {error && (
          <p role="alert" className="text-sm font-medium text-rose-700 dark:text-rose-300">
            {error}
          </p>
        )}

        {active && (
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setView('pay')}
              disabled={busy !== null || !references}
              className={`${PRIMARY_BUTTON} flex-1`}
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
          </div>
        )}

        <p className="text-xs text-muted-foreground">
          {frequencyLabel(subscription.frequency, subscription.interval_count)}, en{' '}
          {instrumentLabel(subscription, references)}. Categoría:{' '}
          {category?.name ?? 'sin categoría'}.{' '}
          {subscription.paid_renewal_count === 0 || !subscription.last_paid_on
            ? 'Aún no registras pagos.'
            : `${subscription.paid_renewal_count === 1 ? '1 pago registrado' : `${subscription.paid_renewal_count} pagos registrados`}, el último del ${formatDate(subscription.last_paid_on, true)}.`}
        </p>

        <ShareRuleSection
          token={token}
          subscription={subscription}
          onSaved={(message) => onChanged(subscription, message)}
          onRule={setRule}
          onUnauthorized={onUnauthorized}
        />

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

        <div className="flex flex-wrap gap-2 border-t border-border pt-4">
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
  const [share, setShare] = useState<NewShare>({ people: [], mePays: true });
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const accounts = references.accounts.filter((item) => item.currency === currency);
  // An account in another currency stops being valid when the currency changes.
  const payerValue =
    payer.startsWith('account:') && !accounts.some((item) => `account:${item.id}` === payer)
      ? ''
      : payer;
  const locked = Boolean(subscription && subscription.paid_renewal_count > 0);
  const intervalNumber = Number(interval);
  const upcoming =
    anchorOn && Number.isInteger(intervalNumber) && intervalNumber >= 1 && intervalNumber <= 12
      ? nextCharges(anchorOn, frequency, intervalNumber, localToday())
      : [];
  const payerOptions = [
    ...accounts.map((item) => ({ value: `account:${item.id}`, label: item.name })),
    ...references.cards.map((item) => ({
      value: `card:${item.id}`,
      label: item.last_four ? `${item.alias} •••• ${item.last_four}` : item.alias,
    })),
    { value: '', label: 'Aún no sé' },
  ];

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
      if (subscription) return onSaved(await updateSubscription(token, subscription.id, payload));
      const created = await createSubscription(token, payload);
      if (share.people.length) {
        // The subscription exists already: a failed split is reported, never retried as a new one.
        await setShareRule(token, created.id, {
          owner_weight: share.mePays ? 1 : 0,
          shares: share.people.map((id) => ({ participant_id: id, weight: 1 })),
        }).catch((caught: unknown) => {
          const apiError = asApiError(caught);
          if (apiError.status === 401) throw apiError;
          window.alert(
            `Se creó ${created.name}, pero no se pudo guardar el reparto. Ábrela y usa "Repartir".`,
          );
        });
      }
      onSaved(created);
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
        <FormSection title="Qué pagas">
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
                className={`${INPUT_CLASS} text-base font-semibold tabular-nums`}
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
        </FormSection>

        <FormSection title="Cuándo se cobra">
          <div className="flex flex-wrap items-center gap-2">
            <label htmlFor={`${formId}-interval`} className="text-sm text-foreground">
              Cada
            </label>
            <input
              id={`${formId}-interval`}
              type="number"
              min={1}
              max={12}
              value={interval}
              onChange={(event) => setInterval(event.target.value)}
              className={`${INPUT_CLASS} w-16`}
              disabled={submitting}
            />
            <ChoiceChips
              label="Período"
              hideLabel
              value={frequency}
              onChange={setFrequency}
              disabled={submitting}
              options={[
                { value: 'weekly', label: interval === '1' ? 'semana' : 'semanas' },
                { value: 'monthly', label: interval === '1' ? 'mes' : 'meses' },
                { value: 'yearly', label: interval === '1' ? 'año' : 'años' },
              ]}
            />
          </div>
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
          {upcoming.length > 0 && (
            <p className="text-xs text-muted-foreground">
              Próximos cobros:{' '}
              <span className="font-semibold text-foreground">
                {upcoming.map((date) => formatDate(date)).join(', ')}
              </span>
              . Se repite hasta que la pauses o la canceles.
            </p>
          )}
        </FormSection>

        <FormSection title="Cómo lo pagas" note="Ahí se registrará cada cobro como gasto.">
          {payerOptions.length <= 6 ? (
            <ChoiceChips
              label="Medio de pago"
              value={payerValue}
              onChange={setPayer}
              disabled={submitting}
              options={payerOptions}
            />
          ) : (
            <FormField label="Medio de pago" htmlFor={`${formId}-payer`}>
              <select
                id={`${formId}-payer`}
                value={payerValue}
                onChange={(event) => setPayer(event.target.value)}
                className={INPUT_CLASS}
                disabled={submitting}
              >
                {payerOptions.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </FormField>
          )}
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
        </FormSection>

        {!subscription && (
          <FormSection title="¿La compartes?" note="Opcional. Marca quién te devuelve una parte.">
            <ShareOnCreate
              token={token}
              value={share}
              onChange={setShare}
              amount={canonicalMoney(amount, currency).value}
              currency={currency}
              disabled={submitting}
              onUnauthorized={onUnauthorized}
            />
          </FormSection>
        )}
        {error && (
          <p role="alert" className="text-sm font-medium text-rose-700 dark:text-rose-300">
            {error}
          </p>
        )}
        <div className="sticky bottom-0 -mx-1 flex justify-end gap-2 bg-popover px-1 pt-2">
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            className={SECONDARY_BUTTON}
          >
            Cancelar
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
  rule,
  onUnauthorized,
}: {
  token: string;
  subscription: Subscription;
  dueOn: string;
  /** Current split, to show what each person will owe after this payment. */
  rule: SubscriptionShareRule | null;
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

  const paidAmount =
    mode === 'create'
      ? canonicalMoney(amount, subscription.currency).value
      : (() => {
          const chosen = candidates?.items.find((item) => String(item.id) === eventId);
          return chosen ? (expenseOf(chosen)?.amount ?? null) : null;
        })();
  const owed =
    rule && rule.shares.length && paidAmount
      ? (() => {
          const split = splitPreview(
            paidAmount,
            subscription.currency,
            rule.owner_weight,
            rule.shares.map((item) => item.weight),
          );
          return rule.shares.map((item, index) => ({
            name: item.alias,
            amount: formatMoney(split.parts[index], subscription.currency),
          }));
        })()
      : null;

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

        {owed && (
          <FormSection
            title="Lo que te deberán"
            note={'Aparecerá en "Te deben" hasta que registres que te devolvieron.'}
          >
            <ul className="flex flex-col gap-2">
              {owed.map((row, index) => (
                <li key={row.name} className="flex items-center gap-3 text-sm">
                  <Avatar name={row.name} tone={index + 1} />
                  <span className="flex-1 text-foreground">{row.name}</span>
                  <span className="font-semibold tabular-nums text-foreground">{row.amount}</span>
                </li>
              ))}
            </ul>
          </FormSection>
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
            Cancelar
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
