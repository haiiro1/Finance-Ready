import { usePageTitle } from '../seo/usePageTitle';
import { useEffect, useId, useRef, useState } from 'react';
import type { FormEvent, SVGProps } from 'react';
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
import { useAuth } from '../auth/useAuth';
import { listAllAccounts } from '../banks/banksApi';
import { listAllCards } from '../cards/cardsApi';
import { CardPurchaseForm } from '../cards/CardPurchaseForm';
import { useCreditBooks } from '../cards/creditBooks';
import {
  formatShortDate,
  isPositiveAmount,
  subtractAmounts,
  sumAmounts,
} from '../cards/cardReadings';
import { BUTTON_PRIMARY, BUTTON_ROW, BUTTON_TEXT, PAGE } from '../shell/classes';
import { DialogActions, DialogShell } from '../shell/DialogShell';
import { FormField } from '../shell/FormField';
import { PageHeader } from '../shell/PageHeader';
import { RowList, SectionCard } from '../shell/SectionCard';
import { Avatar, ChoiceChips, FormSection } from './formParts';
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
import { EMPTY_SHARED_PART } from '../transactions/sharedPart';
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

const CURRENCIES: CurrencyCode[] = ['CLP', 'USD', 'EUR'];

type References = {
  accounts: FinancialAccount[];
  cards: FinancialCard[];
  categories: FinancialCategory[];
};

type ListState = {
  key: number;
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

const SECTION = 'rounded-2xl bg-card px-5 pb-1 pt-4 sm:px-8 sm:pb-2 sm:pt-6';

export function SuscripcionesPage() {
  usePageTitle('Suscripciones', { noindex: true });
  const { token, logout } = useAuth();
  const [reload, setReload] = useState(0);
  const [list, setList] = useState<ListState | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [references, setReferences] = useState<References | null>(null);
  const [referencesError, setReferencesError] = useState(false);
  const [referencesAttempt, setReferencesAttempt] = useState(0);
  const [creating, setCreating] = useState(false);
  // Kept apart from the list so the dialog stays open when a change moves it to another section.
  const [selected, setSelected] = useState<{
    subscription: Subscription;
    view: 'detail' | 'edit';
  } | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [resuming, setResuming] = useState<number | null>(null);
  const [showShared, setShowShared] = useState(false);
  // Paying a renewal can create new responsibilities; the shared panel reloads when this changes.
  const [sharedVersion, setSharedVersion] = useState('initial');
  const [summary, setSummary] = useState<SubscriptionSummary | null>(null);
  const createTriggerRef = useRef<HTMLButtonElement>(null);
  const loading = list?.key !== reload;

  useEffect(() => {
    if (!token) return;
    let active = true;
    listSubscriptions(token, { include_archived: true, limit: 100 })
      .then((response) => {
        if (active) {
          setList({
            key: reload,
            items: response.items,
            nextCursor: response.next_cursor,
            error: null,
          });
        }
      })
      .catch((caught: unknown) => {
        if (!active) return;
        const error = asApiError(caught);
        if (error.status === 401) return logout();
        setList({ key: reload, items: [], nextCursor: null, error: errorMessage(error) });
      });
    return () => {
      active = false;
    };
  }, [token, reload, logout]);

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

  // Without the summary the list still works; only the sentence with totals is missing.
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

  const items = loading ? [] : (list?.items ?? []);
  const activeItems = items
    .filter((item) => item.status === 'active' && !item.archived_at)
    .sort((a, b) => (a.next_renewal_on ?? '9').localeCompare(b.next_renewal_on ?? '9'));
  const pausedItems = items.filter((item) => item.status === 'paused' && !item.archived_at);
  const oldItems = items.filter((item) => item.status === 'cancelled' || item.archived_at);
  const owesMe = summary?.items.some((item) => isPositiveAmount(item.owed_to_me)) ?? false;

  const replaceItem = (updated: Subscription) => {
    setList((current) =>
      current
        ? {
            ...current,
            items: current.items.map((item) => (item.id === updated.id ? updated : item)),
          }
        : current,
    );
    setSharedVersion(updated.updated_at);
  };

  const resume = async (subscription: Subscription) => {
    if (!token) return;
    setResuming(subscription.id);
    try {
      replaceItem(await changeSubscriptionStatus(token, subscription.id, 'resume'));
      setFeedback(`Reanudaste ${subscription.name}.`);
    } catch (caught) {
      const error = asApiError(caught);
      if (error.status === 401) return logout();
      setFeedback(errorMessage(error));
    } finally {
      setResuming(null);
    }
  };

  const loadMore = async () => {
    if (!token || !list?.nextCursor) return;
    setLoadingMore(true);
    try {
      const response = await listSubscriptions(token, {
        include_archived: true,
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

  const row = (item: Subscription) => (
    <SubscriptionRow
      key={item.id}
      subscription={item}
      references={references}
      summary={summary}
      resuming={resuming === item.id}
      onOpen={(view) => setSelected({ subscription: item, view })}
      onResume={() => resume(item)}
    />
  );

  return (
    <div className={PAGE}>
      <PageHeader
        title="Suscripciones"
        subtitle={<CostSentence summary={summary} />}
        says={loading || list?.error ? null : mascotLine(activeItems)}
        underMore
        actions={
          <button
            ref={createTriggerRef}
            type="button"
            onClick={() => setCreating(true)}
            disabled={!references}
            className={BUTTON_PRIMARY}
          >
            Agregar suscripción
          </button>
        }
      />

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

      {loading ? (
        <section aria-busy="true" aria-label="Cargando suscripciones" className={SECTION}>
          {[0, 1, 2].map((placeholder) => (
            <div key={placeholder} className="my-4 h-10 animate-pulse rounded-lg bg-muted" />
          ))}
        </section>
      ) : list?.error ? (
        <section role="alert" className={`${SECTION} pb-5`}>
          <p className="font-semibold text-foreground">No pudimos cargar tus suscripciones.</p>
          <p className="mt-1 text-sm text-muted-foreground">{list.error}</p>
          <button
            type="button"
            onClick={() => setReload((value) => value + 1)}
            className={`mt-3 ${BUTTON_ROW}`}
          >
            Reintentar
          </button>
        </section>
      ) : (
        <>
          <SectionCard title="Activas">
            {activeItems.length === 0 ? (
              <p className="border-t py-4 text-muted-foreground">
                Aún no tienes suscripciones activas. Agrega tus servicios para ver cuándo se cobra
                cada uno.
              </p>
            ) : (
              <RowList>{activeItems.map(row)}</RowList>
            )}
          </SectionCard>
          {pausedItems.length > 0 && (
            <SectionCard title="En pausa">
              <RowList>{pausedItems.map(row)}</RowList>
            </SectionCard>
          )}
          {oldItems.length > 0 && (
            <details className={SECTION}>
              <summary className="cursor-pointer pb-3 font-semibold text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                Canceladas y archivadas ({oldItems.length})
              </summary>
              <RowList>{oldItems.map(row)}</RowList>
            </details>
          )}
          {list?.nextCursor && (
            <button
              type="button"
              onClick={loadMore}
              disabled={loadingMore}
              className={`self-center ${BUTTON_ROW}`}
            >
              {loadingMore ? 'Cargando…' : 'Cargar más'}
            </button>
          )}
          {items.length > 0 && (
            <p className="text-sm text-muted-foreground sm:hidden">
              Toca una suscripción para editarla o pausarla.
            </p>
          )}
        </>
      )}

      {token &&
        (owesMe || showShared ? (
          <SharedPaymentsPanel
            token={token}
            accounts={references?.accounts ?? null}
            version={sharedVersion}
            upcoming={summary?.upcoming_shared ?? []}
            onUnauthorized={logout}
          />
        ) : (
          summary && (
            <button
              type="button"
              onClick={() => setShowShared(true)}
              className={`self-start ${BUTTON_TEXT}`}
            >
              Ver pagos compartidos y personas
            </button>
          )
        ))}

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
          key={selected.subscription.id}
          token={token}
          subscription={selected.subscription}
          initialView={selected.view}
          references={references}
          onReferencesChange={setReferences}
          onClose={() => setSelected(null)}
          onChanged={(updated, message) => {
            replaceItem(updated);
            setSelected((current) => current && { ...current, subscription: updated });
            if (message) setFeedback(message);
          }}
          onUnauthorized={logout}
        />
      )}
    </div>
  );
}

/** Monthly cost in one sentence; every amount comes from the backend. */
function CostSentence({ summary }: { summary: SubscriptionSummary | null }) {
  const costs = (summary?.items ?? [])
    .filter((item) => item.active_count > 0)
    .sort((a, b) => b.active_count - a.active_count);
  const owed = (summary?.items ?? []).filter((item) => isPositiveAmount(item.owed_to_me));
  const inClp = summary?.in_clp ?? null;
  if (!costs.length && !owed.length) {
    return <>Lo que pagas cada semana, mes o año.</>;
  }
  // With foreign currencies and a known rate, the sentence is all in pesos.
  const totals = inClp
    ? [{ cost: inClp.monthly_cost, mine: inClp.my_monthly_part, currency: 'CLP' as const }]
    : costs.map((item) => ({
        cost: item.monthly_cost,
        mine: item.my_monthly_part,
        currency: item.currency,
      }));
  const approximate = Boolean(inClp) || costs.some((item) => item.approximate);
  const people = [
    ...new Set(
      (summary?.upcoming_shared ?? []).flatMap((charge) => charge.parts.map((part) => part.alias)),
    ),
  ];
  const shared = totals.filter((item) => item.mine !== item.cost);
  const join = (values: string[]) => values.join(' + ');

  return (
    <>
      {totals.length > 0 &&
        `Te cuestan ${approximate ? 'cerca de ' : ''}${join(
          totals.map((item) => formatMoney(item.cost, item.currency)),
        )} al mes.`}
      {shared.length > 0 &&
        ` ${people.length === 1 ? `${people[0]} te paga` : 'Te pagan'} ${join(
          shared.map((item) => formatMoney(subtractAmounts(item.cost, item.mine), item.currency)),
        )}, así que tú pones ${join(totals.map((item) => formatMoney(item.mine, item.currency)))}.`}
      {owed.length > 0 &&
        ` Hoy te deben ${join(owed.map((item) => formatMoney(item.owed_to_me, item.currency)))}.`}
      {inClp && (
        <span className="mt-1 block text-sm">
          Con{' '}
          {inClp.rates
            .map(
              (rate) =>
                `${rate.currency === 'USD' ? 'dólar' : 'euro'} a ${formatMoney(rate.rate, 'CLP')} (${formatDate(rate.as_of)})`,
            )
            .join(' y ')}
          , observado del Banco Central. Tu banco puede cobrar un poco más.
        </span>
      )}
    </>
  );
}

function mascotLine(active: Subscription[]): string {
  const overdue = active.find((item) => item.is_overdue);
  if (overdue) return `${overdue.name} tiene un cobro sin registrar.`;
  const next = active.find((item) => item.next_renewal_on);
  if (!next?.next_renewal_on) return 'Agrega tus servicios y te aviso cuál viene.';
  return `La próxima es ${next.name}, el ${formatShortDate(next.next_renewal_on)}.`;
}

/** "3 ene". */
function shortDay(value: string): string {
  return new Intl.DateTimeFormat('es-CL', { day: 'numeric', month: 'short' })
    .format(new Date(`${value}T12:00:00`))
    .replace('-', ' ')
    .replace('.', '');
}

function SubscriptionRow({
  subscription,
  references,
  summary,
  resuming,
  onOpen,
  onResume,
}: {
  subscription: Subscription;
  references: References | null;
  summary: SubscriptionSummary | null;
  resuming: boolean;
  onOpen: (view: 'detail' | 'edit') => void;
  onResume: () => void;
}) {
  const statusLabel = subscription.archived_at
    ? 'Archivada'
    : subscription.status === 'paused'
      ? 'En pausa'
      : subscription.status === 'cancelled'
        ? 'Cancelada'
        : null;
  const paused = statusLabel === 'En pausa';
  const amount = formatMoney(subscription.amount, subscription.currency);
  const frequency = frequencyLabel(subscription.frequency, subscription.interval_count);

  const detail: string[] = [];
  if (statusLabel) {
    detail.push(
      paused && subscription.paused_at
        ? `En pausa desde ${new Date(subscription.paused_at).toLocaleDateString('es-CL', { month: 'long' })}. No se cuenta en el total`
        : statusLabel,
    );
  } else {
    detail.push(instrumentLabel(subscription, references));
    if (frequency !== 'Mensual') detail.push(frequency);
    const charge = summary?.upcoming_shared.find(
      (item) => item.subscription_id === subscription.id,
    );
    const sharedWith = summary?.shared_with[subscription.id] ?? 0;
    if (charge?.parts.length) {
      const names = new Intl.ListFormat('es').format(charge.parts.map((part) => part.alias));
      const total = sumAmounts(charge.parts.map((part) => part.amount));
      detail.push(
        `Con ${names}, que te ${charge.parts.length === 1 ? 'paga' : 'pagan'} ${formatMoney(total, charge.currency)}`,
      );
    } else if (sharedWith > 0) {
      detail.push(`Compartida con ${sharedWith === 1 ? '1 persona' : `${sharedWith} personas`}`);
    }
  }

  return (
    <li className="flex flex-wrap items-center gap-x-5 gap-y-2 py-3 sm:flex-nowrap sm:py-4">
      <button
        type="button"
        onClick={() => onOpen('detail')}
        aria-label={`${subscription.name}, ${amount}, ${frequency.toLowerCase()}${
          statusLabel ? `, ${statusLabel.toLowerCase()}` : ''
        }${subscription.is_overdue ? ', cobro por registrar' : ''}`}
        className="flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-lg text-left hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:gap-5"
      >
        {!statusLabel && (
          <span className="w-13 flex-none text-[15px] font-semibold text-foreground sm:w-18 sm:text-base">
            {subscription.next_renewal_on ? shortDay(subscription.next_renewal_on) : ''}
          </span>
        )}
        <span className="flex min-w-0 flex-1 flex-col sm:gap-1">
          <span className="font-semibold text-foreground sm:text-[17px]">{subscription.name}</span>
          <span className="text-sm text-muted-foreground sm:text-[15px]">
            {detail.join('. ')}
            {subscription.is_overdue && (
              <span className="font-semibold text-amber-800 dark:text-amber-300">
                . Cobro por registrar
              </span>
            )}
          </span>
        </span>
        <span className="whitespace-nowrap font-semibold tabular-nums text-foreground sm:text-lg">
          {amount}
        </span>
      </button>
      {paused ? (
        <button
          type="button"
          onClick={onResume}
          disabled={resuming}
          aria-label={`Reactivar ${subscription.name}`}
          className={`w-full sm:w-auto ${BUTTON_ROW}`}
        >
          {resuming ? 'Reactivando…' : 'Reactivar'}
        </button>
      ) : (
        !statusLabel && (
          <button
            type="button"
            onClick={() => onOpen('edit')}
            disabled={!references}
            aria-label={`Editar ${subscription.name}`}
            className={`max-sm:hidden ${BUTTON_ROW}`}
          >
            Editar
          </button>
        )
      )}
    </li>
  );
}

type View = 'detail' | 'edit' | 'pay';

function SubscriptionDialog({
  token,
  subscription,
  initialView,
  references,
  onReferencesChange,
  onClose,
  onChanged,
  onUnauthorized,
}: {
  token: string;
  subscription: Subscription;
  /** `edit` when opened from the row's "Editar"; closing the form then closes the dialog. */
  initialView: 'detail' | 'edit';
  references: References | null;
  onReferencesChange: (references: References) => void;
  onClose: () => void;
  onChanged: (subscription: Subscription, message?: string) => void;
  onUnauthorized: () => void;
}) {
  const [view, setView] = useState<View>(initialView);
  const leaveEdit = () => (initialView === 'edit' ? onClose() : setView('detail'));
  const [renewals, setRenewals] = useState<{
    key: string;
    data: SubscriptionRenewalList | null;
    error: string | null;
  } | null>(null);
  const [busy, setBusy] = useState<SubscriptionAction | 'skip' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const skipKey = useIdempotencyKey();
  // Set while recording a charge from before the next one.
  const [pastDueOn, setPastDueOn] = useState<string | null>(null);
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
        onClose={leaveEdit}
        onSaved={(saved) => {
          onChanged(saved, 'Guardaste los cambios.');
          leaveEdit();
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
        dueOn={pastDueOn ?? subscription.next_renewal_on}
        references={references}
        onReferencesChange={onReferencesChange}
        onClose={() => {
          setPastDueOn(null);
          setView('detail');
        }}
        onPaid={(updated) => {
          onChanged(
            updated,
            pastDueOn
              ? `Registraste el cobro del ${formatDate(pastDueOn, true)} de ${updated.name}.`
              : `Registraste el pago de ${updated.name}.`,
          );
          setPastDueOn(null);
          setView('detail');
        }}
        rule={rule}
        onUnauthorized={onUnauthorized}
      />
    );
  }

  const active = subscription.status === 'active' && !subscription.archived_at;
  const pastDates = renewals?.data?.past_due_on ?? [];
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

        <p className="text-sm font-semibold text-foreground">
          {frequencyLabel(subscription.frequency, subscription.interval_count)},{' '}
          {billingDay(subscription.frequency, subscription.anchor_on)}.
        </p>
        <p className="-mt-3 text-xs text-muted-foreground">
          En {instrumentLabel(subscription, references)}. Categoría:{' '}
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
            Pagos registrados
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
          {active && !renewalsLoading && pastDates.length > 0 && (
            <div className="mt-3 flex flex-col gap-1.5">
              <label htmlFor="past-charge" className="text-sm text-foreground">
                ¿Falta un cobro anterior?
              </label>
              <select
                id="past-charge"
                value=""
                disabled={busy !== null || !references}
                onChange={(event) => {
                  setPastDueOn(event.target.value);
                  setView('pay');
                }}
                className={INPUT_CLASS}
              >
                <option value="">Elige la fecha del cobro</option>
                {pastDates.map((date) => (
                  <option key={date} value={date}>
                    {formatDate(date, true)}
                  </option>
                ))}
              </select>
            </div>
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

/** When it is billed, from the anchor date: "se cobra el día 8". */
function billingDay(frequency: Subscription['frequency'], anchorOn: string): string {
  const date = new Date(`${anchorOn}T12:00:00`);
  if (frequency === 'weekly')
    return `se cobra los ${date.toLocaleDateString('es-CL', { weekday: 'long' })}`;
  if (frequency === 'yearly')
    return `se cobra cada ${date.toLocaleDateString('es-CL', { day: 'numeric', month: 'long' })}`;
  return `se cobra el día ${date.getDate()}`;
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
    <div className="mt-3">
      <div>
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
          <FormSection title="¿La compartes?" note="Opcional. Marca quién te paga una parte.">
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
        <DialogActions>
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
        </DialogActions>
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
  // The system category is also called "Sin categoría": when the field is optional,
  // the empty option stands for both, so it is listed only once.
  const isSystem = (item: FinancialCategory) => optional && item.is_protected;
  const systemSelected = references.categories.some(
    (item) => isSystem(item) && String(item.id) === value,
  );
  return (
    <FormField label={optional ? 'Categoría (opcional)' : 'Categoría'} htmlFor={id}>
      <select
        id={id}
        value={systemSelected ? '' : value}
        onChange={(event) => onChange(event.target.value)}
        className={INPUT_CLASS}
        disabled={disabled}
      >
        <option value="">{optional ? 'Sin categoría' : 'Elige una categoría'}</option>
        {references.categories
          .filter((item) => !isSystem(item))
          .map((item) => (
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
  const { books, loading: booksLoading, error: booksError } = useCreditBooks(token);
  const cardBooks = books.filter((item) => item.book.currency === subscription.currency);
  const [mode, setMode] = useState<'create' | 'link'>('create');
  // Null until the person picks: the card books arrive after the dialog opens.
  const [chosenPayer, setPayer] = useState<string | null>(null);
  const payerOptions = [
    ...accounts.map((item) => ({ value: `account:${item.id}`, label: item.name })),
    ...cardBooks.map((item) => ({ value: `card:${item.key}`, label: item.label })),
  ];
  const ownBook = cardBooks.find((item) => item.card.id === subscription.card_id);
  const defaultPayer = subscription.account_id
    ? `account:${subscription.account_id}`
    : ownBook
      ? `card:${ownBook.key}`
      : !booksLoading && !subscription.card_id && payerOptions.length === 1
        ? payerOptions[0].value
        : '';
  const payer = chosenPayer ?? defaultPayer;
  const accountId = payer.startsWith('account:') ? payer.slice('account:'.length) : '';
  const card = cardBooks.find((item) => `card:${item.key}` === payer) ?? null;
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

  const pay = async (payload: Omit<RenewalPayRequest, 'idempotency_key'>) => {
    setSubmitting(true);
    setError(null);
    try {
      const result = await payRenewal(token, subscription.id, {
        ...payload,
        idempotency_key: keyFor({ id: subscription.id, ...payload }),
      });
      onPaid(result.subscription);
      return true;
    } catch (caught) {
      const apiError = asApiError(caught);
      if (apiError.status === 401) onUnauthorized();
      else setError(errorMessage(apiError));
      return false;
    } finally {
      setSubmitting(false);
    }
  };

  // The purchase is saved first; if linking it fails, retrying must not buy it twice.
  const linkPurchase = async (purchase: FinancialEvent) => {
    if (await pay({ due_on: dueOn, event_id: purchase.id })) return;
    setCandidates({ items: [purchase], error: null });
    setEventId(String(purchase.id));
    setMode('link');
    setError('La compra quedó en la tarjeta, pero falta marcar el cobro. Pulsa Registrar pago.');
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    let payload: Omit<RenewalPayRequest, 'idempotency_key'>;
    // With a card, the card purchase form saves.
    if (mode === 'create' && card) return;
    if (mode === 'link') {
      if (!eventId) return setError('Elige el gasto que corresponde a este cobro.');
      payload = { due_on: dueOn, event_id: Number(eventId) };
    } else {
      if (!accountId) return setError('Elige la cuenta o tarjeta con la que pagaste.');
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
    await pay(payload);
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
      description={`Cobro del ${formatDate(dueOn, true)}. Quedará como gasto en Movimientos.`}
      onClose={onClose}
      closeDisabled={submitting}
    >
      <form onSubmit={submit} noValidate className="flex flex-col gap-4">
        <fieldset>
          <legend className="mb-2 text-xs font-semibold text-foreground">
            ¿Ya está en Movimientos?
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
            <FormField label="Pagado con" htmlFor={`${formId}-payer`}>
              <select
                id={`${formId}-payer`}
                value={payer}
                onChange={(event) => setPayer(event.target.value)}
                className={INPUT_CLASS}
                disabled={submitting}
              >
                <option value="">Elige una cuenta o tarjeta en {subscription.currency}</option>
                {payerOptions.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
              {(booksError || (!booksLoading && payerOptions.length === 0)) && (
                <span className="text-xs text-muted-foreground">
                  {booksError ??
                    `No tienes cuentas ni tarjetas de crédito en ${subscription.currency}.`}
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
                // Its part is already owed in Deudas; the split would count it again.
                const alreadyShared = Boolean(rule?.shares.length) && item.loan_postings.length > 0;
                return (
                  <option key={item.id} value={item.id} disabled={alreadyShared}>
                    {formatDate(item.occurred_on)}, {item.description}
                    {expense ? `, ${formatMoney(expense.amount, expense.currency)}` : ''}
                    {alreadyShared ? ' (ya te deben una parte)' : ''}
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
            note="Aparecerá en Deudas hasta que registres que te pagaron."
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
        {mode === 'create' && card && !categoryId && (
          <p className="text-sm text-muted-foreground">Elige una categoría para continuar.</p>
        )}
        {mode === 'create' && card && categoryId ? (
          <CardPurchaseForm
            key={card.key}
            embedded
            hideBookSelect
            books={cardBooks}
            selectedKey={card.key}
            categories={references.categories}
            submitLabel="Registrar pago"
            fields={{
              amount,
              categoryId: Number(categoryId),
              occurredOn,
              description: subscription.name,
              // The subscription has its own split.
              sharedPart: EMPTY_SHARED_PART,
            }}
            onSaved={(purchase) => void linkPurchase(purchase)}
            onCancel={onClose}
          />
        ) : (
          <DialogActions>
            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              className={SECONDARY_BUTTON}
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={submitting || (mode === 'create' && Boolean(card))}
              className={PRIMARY_BUTTON}
            >
              {submitting ? 'Registrando…' : 'Registrar pago'}
            </button>
          </DialogActions>
        )}
      </form>
    </DialogShell>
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
