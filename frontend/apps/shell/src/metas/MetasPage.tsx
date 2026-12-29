import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import type { FinancialAccount, Goal, GoalListResponse } from '@finance-ready/shared-types';
import { useAuth } from '../auth/useAuth';
import { listAllAccounts } from '../banks/banksApi';
import { goalError, goalNews } from '../goals/goalText';
import { listGoals } from '../goals/goalsApi';
import { PaceBar } from '../goals/PaceBar';
import { usePageTitle } from '../seo/usePageTitle';
import { useFinancialToday } from '../settings/financialToday';
import { BUTTON_PRIMARY, BUTTON_ROW, BUTTON_TEXT, PAGE } from '../shell/classes';
import { DialogShell } from '../shell/DialogShell';
import { PageHeader } from '../shell/PageHeader';
import { RowList, SectionCard } from '../shell/SectionCard';
import { asApiError, formatDate } from '../suscripciones/subscriptionUi';
import { formatMoney } from '../transactions/money';
import { GoalDialog, type GoalView } from './GoalDialog';
import { GoalForm } from './GoalForm';

const SECTION = 'rounded-2xl bg-card px-5 pb-1 pt-4 sm:px-8 sm:pb-2 sm:pt-6';
const TONE = {
  ok: 'text-muted-foreground',
  behind: 'font-semibold text-amber-800 dark:text-amber-300',
  overdue: 'font-semibold text-rose-700 dark:text-rose-300',
};

export function MetasPage() {
  usePageTitle('Metas', { noindex: true });
  const { token, logout } = useAuth();
  if (!token) return null;
  return <GoalsWorkspace token={token} onUnauthorized={logout} />;
}

function GoalsWorkspace({ token, onUnauthorized }: { token: string; onUnauthorized: () => void }) {
  const today = useFinancialToday(token);
  const [params, setParams] = useSearchParams();
  const [reload, setReload] = useState(0);
  const [data, setData] = useState<GoalListResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [accounts, setAccounts] = useState<FinancialAccount[] | null>(null);
  const [creating, setCreating] = useState(false);
  // Inicio links to one goal with `?meta=`.
  const [selected, setSelected] = useState<{ id: number; view: GoalView } | null>(() => {
    const id = Number(params.get('meta'));
    return id ? { id, view: 'detail' } : null;
  });
  const [feedback, setFeedback] = useState<string | null>(null);
  const createRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    let active = true;
    Promise.all([listGoals(token), listAllAccounts(token)])
      .then(([goals, loaded]) => {
        if (!active) return;
        setData(goals);
        setAccounts(loaded);
        setError(null);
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
  }, [token, reload, onUnauthorized]);

  const goals = data?.items ?? [];
  const active = goals.filter((goal) => goal.status === 'active');
  const achieved = goals.filter((goal) => goal.status === 'achieved');
  const archived = goals.filter((goal) => goal.status === 'archived');
  const open = goals.find((goal) => goal.id === selected?.id);

  const closeDialog = () => {
    setSelected(null);
    if (params.has('meta')) setParams({}, { replace: true });
  };
  const changed = (goal: Goal, message: string) => {
    // The goal shows its new amount right away; the totals arrive with the reload.
    setData(
      (current) =>
        current && {
          ...current,
          items: current.items.map((item) => (item.id === goal.id ? goal : item)),
        },
    );
    setFeedback(message);
    setReload((value) => value + 1);
  };
  const row = (goal: Goal) => (
    <GoalRow key={goal.id} goal={goal} onOpen={(view) => setSelected({ id: goal.id, view })} />
  );

  return (
    <div className={PAGE}>
      <PageHeader
        title="Metas"
        subtitle={totalsSentence(data)}
        says={data ? mascotLine(active, achieved) : null}
        underMore
        actions={
          <button
            ref={createRef}
            type="button"
            onClick={() => setCreating(true)}
            disabled={!accounts}
            className={BUTTON_PRIMARY}
          >
            Nueva meta
          </button>
        }
      />

      {feedback && (
        <div
          role="status"
          className="flex items-center justify-between gap-3 rounded-lg border border-teal-200 bg-teal-50 px-4 py-1 text-teal-800 dark:border-teal-800 dark:bg-teal-950/30 dark:text-teal-300"
        >
          <span>{feedback}</span>
          <button type="button" onClick={() => setFeedback(null)} className={BUTTON_TEXT}>
            Cerrar
          </button>
        </div>
      )}

      {error && (
        <section role="alert" className={`${SECTION} pb-5 sm:pb-6`}>
          <p className="font-semibold">No pudimos cargar tus metas.</p>
          <p className="mt-1 text-muted-foreground">{error}</p>
          <button
            type="button"
            onClick={() => {
              setError(null);
              setReload((value) => value + 1);
            }}
            className={`mt-3 ${BUTTON_ROW}`}
          >
            Reintentar
          </button>
        </section>
      )}

      {!data ? (
        !error && (
          <section aria-busy="true" aria-label="Cargando metas" className={SECTION}>
            {[0, 1, 2].map((placeholder) => (
              <div key={placeholder} className="my-4 h-16 animate-pulse rounded-lg bg-muted" />
            ))}
          </section>
        )
      ) : (
        <>
          <SectionCard title="En curso">
            {active.length === 0 ? (
              <p className="max-w-prose border-t py-4 text-muted-foreground">
                {goals.length === 0
                  ? 'Aún no tienes metas. Puedes partir por un fondo de emergencia o un viaje: pones cuánto quieres juntar y para cuándo, y aquí ves cuánto apartar al mes.'
                  : 'No tienes metas en curso.'}
              </p>
            ) : (
              <>
                <RowList>{active.map(row)}</RowList>
                {active.some((goal) => goal.expected_amount !== null) && (
                  <p className="border-t py-3 text-sm text-muted-foreground">
                    La marca de cada barra es lo que deberías llevar hoy para llegar a la fecha.
                  </p>
                )}
              </>
            )}
          </SectionCard>
          {achieved.length > 0 && (
            <SectionCard title="Logradas">
              <RowList>{achieved.map(row)}</RowList>
            </SectionCard>
          )}
          {archived.length > 0 && (
            <details className={SECTION}>
              <summary className="cursor-pointer pb-3 font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                Archivadas ({archived.length})
              </summary>
              <RowList>{archived.map(row)}</RowList>
            </details>
          )}
        </>
      )}

      {creating && accounts && (
        <DialogShell
          title="Nueva meta"
          description="Cuánto quieres juntar y para cuándo."
          onClose={() => {
            setCreating(false);
            requestAnimationFrame(() => createRef.current?.focus());
          }}
        >
          <GoalForm
            token={token}
            accounts={accounts}
            today={today}
            onSaved={(goal) => {
              setCreating(false);
              setFeedback(`Creaste la meta ${goal.name}.`);
              setReload((value) => value + 1);
            }}
            onUnauthorized={onUnauthorized}
          />
        </DialogShell>
      )}

      {selected && open && accounts && (
        <GoalDialog
          key={open.id}
          token={token}
          goal={open}
          initialView={selected.view}
          accounts={accounts}
          today={today}
          onClose={closeDialog}
          onChanged={changed}
          onUnauthorized={onUnauthorized}
        />
      )}
    </div>
  );
}

function totalsSentence(data: GoalListResponse | null): string {
  if (!data?.totals.length) return 'Lo que quieres juntar y cuánto llevas.';
  const parts = data.totals.map(
    (total) =>
      `${formatMoney(total.saved_amount, total.currency)} de ${formatMoney(total.target_amount, total.currency)}`,
  );
  return `Llevas ${new Intl.ListFormat('es').format(parts)}.`;
}

function mascotLine(active: Goal[], achieved: Goal[]): string {
  const next = active.find((goal) => goal.monthly_amount);
  if (next?.monthly_amount && next.target_on) {
    const amount = formatMoney(next.monthly_amount, next.currency);
    return next.monthly_amount === next.remaining_amount
      ? `Con ${amount} más llegas a ${next.name}.`
      : `Aparta ${amount} al mes y llegas a ${next.name}.`;
  }
  if (active.length) return `A ${active[0].name} le faltan ${remaining(active[0])}.`;
  if (achieved.length) return '¡Lo lograste! ¿Cuál es la próxima?';
  return 'Dime qué quieres lograr y te ayudo a llegar.';
}

const remaining = (goal: Goal) => formatMoney(goal.remaining_amount, goal.currency);

function GoalRow({ goal, onOpen }: { goal: Goal; onOpen: (view: GoalView) => void }) {
  const news = goalNews(goal);
  const inProgress = goal.status === 'active';
  return (
    <li className="flex flex-wrap items-center gap-x-6 gap-y-3 py-4 sm:flex-nowrap sm:py-5">
      <button
        type="button"
        onClick={() => onOpen('detail')}
        className="group flex min-w-0 flex-1 basis-full flex-col gap-2 rounded-lg text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:basis-0"
      >
        <span className="flex w-full flex-wrap items-baseline justify-between gap-x-4">
          <span className="font-semibold wrap-anywhere underline-offset-2 group-hover:underline sm:text-[17px]">
            {goal.name}
          </span>
          <span className="whitespace-nowrap tabular-nums text-muted-foreground">
            <strong className="font-semibold text-foreground sm:text-lg">
              {formatMoney(goal.saved_amount, goal.currency)}
            </strong>{' '}
            de {formatMoney(goal.target_amount, goal.currency)}
          </span>
        </span>
        <span className="w-full">
          <PaceBar goal={goal} />
        </span>
        <span className="flex w-full flex-wrap justify-between gap-x-4 text-[15px]">
          <span className={TONE[news.tone]}>{news.text}</span>
          {inProgress && goal.target_on && goal.pace !== 'overdue' && (
            <span className="text-muted-foreground">Hasta el {formatDate(goal.target_on)}</span>
          )}
        </span>
      </button>
      {inProgress && (
        <button
          type="button"
          onClick={() => onOpen('deposit')}
          aria-label={`Aportar a ${goal.name}`}
          className={`w-full sm:w-auto ${BUTTON_ROW}`}
        >
          Aportar
        </button>
      )}
    </li>
  );
}
