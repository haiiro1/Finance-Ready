import { useEffect, useState } from 'react';
import type { FinancialAccount, Goal, GoalContribution } from '@finance-ready/shared-types';
import { isPositiveAmount } from '../cards/cardReadings';
import { goalError, goalNews } from '../goals/goalText';
import { deleteContribution, listContributions, setGoalArchived } from '../goals/goalsApi';
import { PaceBar } from '../goals/PaceBar';
import { BUTTON_PRIMARY, BUTTON_ROW, BUTTON_SECONDARY, BUTTON_TEXT } from '../shell/classes';
import { DialogShell } from '../shell/DialogShell';
import { asApiError, formatDate } from '../suscripciones/subscriptionUi';
import { formatMoney } from '../transactions/money';
import { ContributionForm } from './ContributionForm';
import { GoalForm } from './GoalForm';

export type GoalView = 'detail' | 'edit' | 'deposit' | 'withdrawal';

export function GoalDialog({
  token,
  goal,
  initialView,
  accounts,
  today,
  onClose,
  onChanged,
  onUnauthorized,
}: {
  token: string;
  goal: Goal;
  initialView: GoalView;
  accounts: FinancialAccount[];
  today: string;
  onClose: () => void;
  onChanged: (goal: Goal, message: string) => void;
  onUnauthorized: () => void;
}) {
  const [view, setView] = useState(initialView);
  const back = view === 'detail' ? undefined : () => setView('detail');
  const saved = (updated: Goal, message: string) => {
    onChanged(updated, message);
    setView('detail');
  };
  const account = accounts.find((item) => item.id === goal.account_id);
  const place = account && `en ${account.name}${account.archived_at ? ' (archivada)' : ''}`;
  const description = {
    detail:
      [goal.target_on && `Hasta el ${formatDate(goal.target_on)}`, place && `Guardada ${place}`]
        .filter(Boolean)
        .join('. ') || 'Sin fecha límite.',
    edit: 'Los aportes que ya anotaste se mantienen.',
    deposit: `Llevas ${formatMoney(goal.saved_amount, goal.currency)} de ${formatMoney(goal.target_amount, goal.currency)}.`,
    withdrawal: `Puedes sacar hasta ${formatMoney(goal.saved_amount, goal.currency)}.`,
  }[view];
  const title = {
    detail: goal.name,
    edit: 'Editar meta',
    deposit: `Aportar a ${goal.name}`,
    withdrawal: `Retirar de ${goal.name}`,
  }[view];

  return (
    <DialogShell title={title} description={description} onClose={onClose} onBack={back}>
      {view === 'edit' ? (
        <GoalForm
          token={token}
          goal={goal}
          accounts={accounts}
          today={today}
          onSaved={(updated) => saved(updated, `Guardaste los cambios de ${updated.name}.`)}
          onUnauthorized={onUnauthorized}
        />
      ) : view === 'detail' ? (
        <GoalDetail
          token={token}
          goal={goal}
          accounts={accounts}
          onView={setView}
          onChanged={onChanged}
          onUnauthorized={onUnauthorized}
        />
      ) : (
        <ContributionForm
          key={view}
          token={token}
          goal={goal}
          kind={view}
          accounts={accounts}
          today={today}
          onSaved={saved}
          onUnauthorized={onUnauthorized}
        />
      )}
    </DialogShell>
  );
}

function GoalDetail({
  token,
  goal,
  accounts,
  onView,
  onChanged,
  onUnauthorized,
}: {
  token: string;
  goal: Goal;
  accounts: FinancialAccount[];
  onView: (view: GoalView) => void;
  onChanged: (goal: Goal, message: string) => void;
  onUnauthorized: () => void;
}) {
  const [history, setHistory] = useState<GoalContribution[] | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [version, setVersion] = useState(0);
  const [confirming, setConfirming] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const archived = goal.status === 'archived';

  useEffect(() => {
    let active = true;
    listContributions(token, goal.id)
      .then((page) => {
        if (!active) return;
        setHistory(page.items);
        setHasMore(page.has_more);
      })
      .catch((caught: unknown) => {
        if (!active) return;
        const failure = asApiError(caught);
        if (failure.status === 401) return onUnauthorized();
        setError(goalError(failure));
      });
    return () => {
      active = false;
    };
  }, [token, goal.id, version, onUnauthorized]);

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (caught) {
      const failure = asApiError(caught);
      if (failure.status === 401) return onUnauthorized();
      setError(goalError(failure));
    } finally {
      setBusy(false);
    }
  };
  const loadMore = () =>
    run(async () => {
      const page = await listContributions(token, goal.id, history?.length);
      setHistory((current) => [...(current ?? []), ...page.items]);
      setHasMore(page.has_more);
    });
  const remove = (item: GoalContribution) =>
    run(async () => {
      const updated = await deleteContribution(token, goal.id, item.id);
      setConfirming(null);
      setVersion((value) => value + 1);
      onChanged(updated, `Borraste ${item.kind === 'deposit' ? 'un aporte' : 'un retiro'}.`);
    });
  const toggleArchived = () =>
    run(async () => {
      const updated = await setGoalArchived(token, goal.id, !archived);
      onChanged(updated, `${archived ? 'Restauraste' : 'Archivaste'} ${goal.name}.`);
    });

  const accountName = (id: number | null) =>
    accounts.find((item) => item.id === id)?.name ?? 'otra cuenta';
  const movement = (item: GoalContribution) =>
    item.event_id === null
      ? null
      : `De ${accountName(item.from_account_id)} a ${accountName(item.to_account_id)}`;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-3">
        <p className="flex flex-wrap items-baseline gap-x-2 tabular-nums">
          <strong className="font-display text-4xl font-semibold tracking-tight">
            {formatMoney(goal.saved_amount, goal.currency)}
          </strong>
          <span className="text-lg text-muted-foreground">
            de {formatMoney(goal.target_amount, goal.currency)}
          </span>
        </p>
        <PaceBar goal={goal} large />
        <p className="font-semibold">{archived ? 'Archivada' : goalNews(goal).text}</p>
        {goal.expected_amount !== null && isPositiveAmount(goal.expected_amount) && (
          <p className="text-sm text-muted-foreground">
            Para llegar a la fecha, hoy deberías ir en{' '}
            {formatMoney(goal.expected_amount, goal.currency)}.
          </p>
        )}
      </div>

      {!archived && (
        <div className="flex flex-col gap-3 sm:flex-row">
          <button type="button" onClick={() => onView('deposit')} className={BUTTON_PRIMARY}>
            Aportar
          </button>
          {isPositiveAmount(goal.saved_amount) && (
            <button type="button" onClick={() => onView('withdrawal')} className={BUTTON_SECONDARY}>
              Retirar
            </button>
          )}
        </div>
      )}

      {error && (
        <p role="alert" className="font-medium text-rose-700 dark:text-rose-300">
          {error}
        </p>
      )}

      <section aria-labelledby="goal-history">
        <h3 id="goal-history" className="pb-2 text-lg font-semibold">
          Aportes y retiros
        </h3>
        {history === null ? (
          !error && <div aria-busy="true" className="h-12 animate-pulse rounded-lg bg-muted" />
        ) : history.length === 0 ? (
          <p className="border-t py-3 text-muted-foreground">Todavía no anotas ningún aporte.</p>
        ) : (
          <ul className="divide-y border-y">
            {history.map((item) => (
              <li key={item.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3">
                <span className="min-w-0 flex-1">
                  <span className="block font-semibold">
                    {item.kind === 'deposit' ? 'Aporte' : 'Retiro'}
                  </span>
                  <span className="block text-sm wrap-anywhere text-muted-foreground">
                    {[formatDate(item.occurred_on), movement(item), item.note]
                      .filter(Boolean)
                      .join('. ')}
                  </span>
                </span>
                <span className="whitespace-nowrap font-semibold tabular-nums">
                  {item.kind === 'deposit' ? '+ ' : '− '}
                  {formatMoney(item.amount, goal.currency)}
                </span>
                {!archived && confirming !== item.id && (
                  <button
                    type="button"
                    onClick={() => {
                      setConfirming(item.id);
                      setError(null);
                    }}
                    aria-label={`Borrar ${item.kind === 'deposit' ? 'aporte' : 'retiro'} del ${formatDate(item.occurred_on)}`}
                    className={BUTTON_TEXT}
                  >
                    Borrar
                  </button>
                )}
                {confirming === item.id && (
                  <span className="flex basis-full flex-wrap items-center gap-3 rounded-lg bg-muted px-4 py-3">
                    <span className="min-w-0 flex-1 basis-52 text-[15px]">
                      {item.event_id === null
                        ? '¿Lo borras de la meta? Tus saldos no cambian.'
                        : `¿Lo borras? La plata vuelve a ${accountName(item.from_account_id)}.`}
                    </span>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => setConfirming(null)}
                      className={BUTTON_ROW}
                    >
                      No
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void remove(item)}
                      className={BUTTON_ROW}
                    >
                      Sí, borrar
                    </button>
                  </span>
                )}
              </li>
            ))}
          </ul>
        )}
        {hasMore && (
          <button
            type="button"
            disabled={busy}
            onClick={() => void loadMore()}
            className={BUTTON_TEXT}
          >
            Ver más
          </button>
        )}
      </section>

      <div className="flex flex-wrap gap-x-6">
        {!archived && (
          <button type="button" onClick={() => onView('edit')} className={BUTTON_TEXT}>
            Editar meta
          </button>
        )}
        <button
          type="button"
          disabled={busy}
          onClick={() => void toggleArchived()}
          className={BUTTON_TEXT}
        >
          {archived ? 'Restaurar meta' : 'Archivar meta'}
        </button>
      </div>
    </div>
  );
}
