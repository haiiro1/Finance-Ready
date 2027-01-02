import { useEffect, useId, useState } from 'react';
import type { FormEvent } from 'react';
import type {
  CurrencyCode,
  FinancialAccount,
  Subscription,
  SubscriptionParticipant,
  SubscriptionResponsibility,
  SubscriptionShareRule,
  SubscriptionSummary,
} from '@finance-ready/shared-types';
import { Card } from '@finance-ready/ui-kit';
import { DialogShell } from '../shell/DialogShell';
import {
  archiveParticipant,
  createParticipant,
  getShareRule,
  listParticipants,
  listResponsibilities,
  reimburse,
  renameParticipant,
  setShareRule,
} from '../subscriptions/subscriptionsApi';
import { errorMessage } from '../subscriptions/subscriptionText';
import {
  accountsFor,
  canonicalMoney,
  formatCanonicalMoneyInput,
  formatMoney,
  formatMoneyInput,
  rateLabel,
} from '../transactions/money';
import {
  INPUT_CLASS,
  PRIMARY_BUTTON,
  SECONDARY_BUTTON,
  asApiError,
  formatDate,
  daysBetween,
  localToday,
  relativeDay,
  splitPreview,
  useIdempotencyKey,
} from './subscriptionUi';
import { Avatar, FormSection, SplitPreview, Toggle } from './formParts';

type Loaded<T> = { key: string; data: T | null; error: string | null };

/** Who owes you what for shared subscriptions, and the people you share with. */
export function SharedPaymentsPanel({
  token,
  accounts,
  version,
  upcoming,
  onUnauthorized,
}: {
  token: string;
  accounts: FinancialAccount[] | null;
  /** Changes whenever a renewal may have created new responsibilities. */
  version: string;
  /** Next shared charges, shown while nobody owes anything yet. */
  upcoming: SubscriptionSummary['upcoming_shared'];
  onUnauthorized: () => void;
}) {
  const [showSettled, setShowSettled] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [state, setState] =
    useState<
      Loaded<{ participants: SubscriptionParticipant[]; items: SubscriptionResponsibility[] }>
    >();
  const [reimbursing, setReimbursing] = useState<SubscriptionResponsibility | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [people, setPeople] = useState<{ message: string | null } | null>(null);
  const key = `${version}:${showSettled}:${attempt}`;
  const loading = state?.key !== key;

  useEffect(() => {
    let active = true;
    Promise.all([
      listParticipants(token),
      listResponsibilities(token, showSettled ? undefined : 'pending'),
    ])
      .then(([participants, responsibilities]) => {
        if (active)
          setState({
            key,
            data: { participants: participants.items, items: responsibilities.items },
            error: null,
          });
      })
      .catch((caught: unknown) => {
        if (!active) return;
        const error = asApiError(caught);
        if (error.status === 401) return onUnauthorized();
        setState({ key, data: null, error: errorMessage(error) });
      });
    return () => {
      active = false;
    };
  }, [token, key, showSettled, onUnauthorized]);

  const reload = () => setAttempt((value) => value + 1);
  const data = loading ? null : (state?.data ?? null);
  // Kept while reloading so the people dialog doesn't flicker.
  const participants = state?.data?.participants ?? [];
  // Same color for a person everywhere in the panel (0 is reserved for "Tú").
  const toneOf = (alias: string) => participants.findIndex((item) => item.alias === alias) + 1;
  const currencies = [...new Set((data?.items ?? []).map((item) => item.currency))].sort();

  return (
    <Card className="p-4 sm:p-5" aria-busy={loading}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-foreground">Pagos compartidos</h3>
          <p className="mt-1 text-sm text-muted-foreground">
            Lo que te deben por suscripciones que pagas tú. También está en Deudas.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-2 text-sm text-foreground">
            <input
              type="checkbox"
              checked={showSettled}
              onChange={(event) => setShowSettled(event.target.checked)}
              className="h-4 w-4 rounded border-input"
            />
            Ver saldadas
          </label>
          <button
            type="button"
            onClick={() => setPeople({ message: null })}
            className={SECONDARY_BUTTON}
          >
            Personas{participants.length ? ` (${participants.length})` : ''}
          </button>
        </div>
      </div>

      {feedback && (
        <p
          role="status"
          className="mt-3 text-sm font-medium text-emerald-700 dark:text-emerald-300"
        >
          {feedback}
        </p>
      )}

      {loading ? (
        <div aria-busy="true" className="mt-4 h-20 animate-pulse rounded-lg bg-muted" />
      ) : !data ? (
        <div role="alert" className="mt-4 flex flex-wrap items-center gap-3">
          <p className="text-sm text-foreground">{state?.error}</p>
          <button type="button" onClick={reload} className={SECONDARY_BUTTON}>
            Reintentar
          </button>
        </div>
      ) : (
        <>
          {data.items.length === 0 ? (
            <>
              <p className="mt-4 rounded-lg bg-teal-50 p-3 text-sm text-teal-900 dark:bg-teal-950/40 dark:text-teal-200">
                {showSettled
                  ? 'Todavía no hay pagos compartidos registrados.'
                  : upcoming.length
                    ? 'Nadie te debe nada por ahora. Cuando registres estos cobros, te deberán:'
                    : 'Nadie te debe nada por ahora.'}
              </p>
              {!showSettled && upcoming.length > 0 && (
                <section aria-label="Próximos cobros compartidos" className="mt-3">
                  <ul className="divide-y divide-border rounded-lg border border-border">
                    {upcoming.map((charge) => {
                      const due = new Date(`${charge.due_on}T12:00:00`);
                      return (
                        <li
                          key={charge.subscription_id}
                          className="flex flex-wrap items-center gap-3 p-3"
                        >
                          <span
                            aria-hidden="true"
                            className="flex h-11 w-11 shrink-0 flex-col items-center justify-center rounded-lg bg-teal-50 text-teal-800 dark:bg-teal-950 dark:text-teal-300"
                          >
                            <span className="text-base font-bold leading-none">
                              {due.getDate()}
                            </span>
                            <span className="text-[0.65rem] leading-tight">
                              {due.toLocaleDateString('es-CL', { month: 'short' }).replace('.', '')}
                            </span>
                          </span>
                          <div className="min-w-0 flex-1">
                            <p className="text-sm font-semibold text-foreground">{charge.name}</p>
                            <p className="text-xs text-muted-foreground">
                              Cobro del {formatDate(charge.due_on, true)},{' '}
                              {relativeDay(daysBetween(localToday(), charge.due_on))}
                            </p>
                          </div>
                          <ul className="flex flex-wrap gap-2">
                            {charge.parts.map((part) => (
                              <li
                                key={part.alias}
                                className="flex items-center gap-2 rounded-full bg-muted/60 py-1 pl-1 pr-3 text-sm text-foreground"
                              >
                                <Avatar name={part.alias} tone={toneOf(part.alias)} />
                                {part.alias}
                                <span className="font-bold tabular-nums">
                                  {formatMoney(part.amount, charge.currency)}
                                </span>
                              </li>
                            ))}
                          </ul>
                        </li>
                      );
                    })}
                  </ul>
                </section>
              )}
            </>
          ) : (
            currencies.map((currency) => (
              <section
                key={currency}
                className="mt-4"
                aria-label={`Pagos compartidos en ${currency}`}
              >
                <h4 className="text-xs font-bold text-foreground">{currency}</h4>
                <ul className="mt-2 divide-y divide-border rounded-lg border border-border">
                  {data.items
                    .filter((item) => item.currency === currency)
                    .map((item) => (
                      <ResponsibilityRow
                        key={item.id}
                        item={item}
                        tone={toneOf(item.participant_alias)}
                        onReimburse={() => {
                          setFeedback(null);
                          setReimbursing(item);
                        }}
                      />
                    ))}
                </ul>
              </section>
            ))
          )}
        </>
      )}

      {people && (
        <DialogShell
          title="Personas"
          description="Solo un nombre para reconocerlas. No reciben acceso ni avisos."
          onClose={() => setPeople(null)}
        >
          {people.message && (
            <p
              role="status"
              className="mb-3 text-sm font-medium text-emerald-700 dark:text-emerald-300"
            >
              {people.message}
            </p>
          )}
          <ParticipantsEditor
            token={token}
            participants={participants}
            onChanged={(message) => {
              setPeople({ message });
              reload();
            }}
            onUnauthorized={onUnauthorized}
          />
        </DialogShell>
      )}

      {reimbursing && (
        <ReimbursementDialog
          token={token}
          item={reimbursing}
          accounts={accountsFor(accounts ?? [], reimbursing.currency)}
          onClose={() => setReimbursing(null)}
          onDone={(message) => {
            setReimbursing(null);
            setFeedback(message);
            reload();
          }}
          onUnauthorized={onUnauthorized}
        />
      )}
    </Card>
  );
}

function ResponsibilityRow({
  item,
  tone,
  onReimburse,
}: {
  item: SubscriptionResponsibility;
  tone: number;
  onReimburse: () => void;
}) {
  const settled = item.status === 'settled';
  const partial = !settled && item.reimbursed_amount !== '0';
  return (
    <li className="flex flex-wrap items-center gap-3 p-3">
      <Avatar name={item.participant_alias} tone={tone} />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold text-foreground">
          {item.participant_alias}, {item.subscription_name}
        </p>
        <p className="text-xs text-muted-foreground">
          Cobro del {formatDate(item.due_on, true)}. Su parte:{' '}
          {formatMoney(item.amount, item.currency)}
          {partial && `, ya pagó ${formatMoney(item.reimbursed_amount, item.currency)}`}.
        </p>
      </div>
      <div className="flex items-center gap-3">
        <span
          className={`whitespace-nowrap rounded-full px-3 py-1 text-sm font-bold tabular-nums ${
            settled
              ? 'bg-emerald-50 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300'
              : 'bg-amber-50 text-amber-900 dark:bg-amber-950/40 dark:text-amber-200'
          }`}
        >
          {settled ? 'Saldado' : `Te debe ${formatMoney(item.pending_amount, item.currency)}`}
        </span>
        {!settled && (
          <button
            type="button"
            onClick={onReimburse}
            className={SECONDARY_BUTTON}
            aria-label={`Registrar pago de ${item.participant_alias} por ${item.subscription_name}`}
          >
            Registrar pago
          </button>
        )}
      </div>
    </li>
  );
}

function ParticipantsEditor({
  token,
  participants,
  onChanged,
  onUnauthorized,
}: {
  token: string;
  participants: SubscriptionParticipant[];
  onChanged: (message: string) => void;
  onUnauthorized: () => void;
}) {
  const [editing, setEditing] = useState<{ id: number; alias: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async (call: () => Promise<unknown>, message: string) => {
    setBusy(true);
    setError(null);
    try {
      await call();
      onChanged(message);
      return true;
    } catch (caught) {
      const apiError = asApiError(caught);
      if (apiError.status === 401) onUnauthorized();
      else setError(errorMessage(apiError));
      return false;
    } finally {
      setBusy(false);
    }
  };

  return (
    <section aria-label="Personas con las que compartes">
      {participants.length > 0 && (
        <ul className="flex flex-col gap-3">
          {participants.map((person, index) =>
            editing?.id === person.id ? (
              <li key={person.id}>
                <form
                  className="flex flex-wrap items-center gap-2"
                  onSubmit={async (event) => {
                    event.preventDefault();
                    const value = editing.alias.trim();
                    if (!value) return;
                    if (
                      await run(
                        () => renameParticipant(token, person.id, value),
                        'Guardaste el nombre.',
                      )
                    )
                      setEditing(null);
                  }}
                >
                  <input
                    aria-label={`Nuevo nombre para ${person.alias}`}
                    value={editing.alias}
                    maxLength={60}
                    onChange={(event) => setEditing({ id: person.id, alias: event.target.value })}
                    className={`${INPUT_CLASS} max-w-56`}
                  />
                  <button type="submit" disabled={busy} className={PRIMARY_BUTTON}>
                    Guardar
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditing(null)}
                    className={SECONDARY_BUTTON}
                  >
                    Volver
                  </button>
                </form>
              </li>
            ) : (
              <li key={person.id} className="flex flex-wrap items-center gap-3">
                <Avatar name={person.alias} tone={index + 1} />
                <span className="min-w-[12rem] flex-1 text-sm">
                  <span className="block font-semibold text-foreground">{person.alias}</span>
                  <span className="block text-xs text-muted-foreground">
                    {describePerson(person)}
                  </span>
                </span>
                <span className="ml-11 flex gap-2 sm:ml-0">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setEditing({ id: person.id, alias: person.alias })}
                    className={SECONDARY_BUTTON}
                    aria-label={`Renombrar a ${person.alias}`}
                  >
                    Renombrar
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      if (
                        window.confirm(
                          `¿Archivar a ${person.alias}? Sale de los repartos futuros; lo que ya te debe se mantiene.`,
                        )
                      )
                        run(
                          () => archiveParticipant(token, person.id),
                          `Archivaste a ${person.alias}.`,
                        );
                    }}
                    className={SECONDARY_BUTTON}
                    aria-label={`Archivar a ${person.alias}`}
                  >
                    Archivar
                  </button>
                </span>
              </li>
            ),
          )}
        </ul>
      )}
      <div className="mt-3">
        <AddPersonInline
          token={token}
          disabled={busy}
          onUnauthorized={onUnauthorized}
          onAdded={(person) => onChanged(`Agregaste a ${person.alias}.`)}
        />
      </div>
      <p className="mt-3 text-xs text-muted-foreground">
        Archivar no borra lo que te deben: solo deja de aparecer al repartir.
      </p>
      {error && (
        <p role="alert" className="mt-2 text-sm font-medium text-rose-700 dark:text-rose-300">
          {error}
        </p>
      )}
    </section>
  );
}

/** Notes money a person paid back for one charge; also used from Deudas. */
export function ReimbursementDialog({
  token,
  item,
  accounts,
  onClose,
  onDone,
  onUnauthorized,
}: {
  token: string;
  item: SubscriptionResponsibility;
  accounts: FinancialAccount[];
  onClose: () => void;
  onDone: (message: string) => void;
  onUnauthorized: () => void;
}) {
  const ids = useId();
  const [accountId, setAccountId] = useState(accounts[0] ? String(accounts[0].id) : '');
  const [amount, setAmount] = useState(
    formatCanonicalMoneyInput(item.pending_amount, item.currency),
  );
  const [received, setReceived] = useState('');
  const [occurredOn, setOccurredOn] = useState(localToday);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const keyFor = useIdempotencyKey();
  const account = accounts.find((option) => String(option.id) === accountId);
  // Set only when the money reached an account in another currency.
  const receivedCurrency = account && account.currency !== item.currency ? account.currency : null;
  const paidValue = canonicalMoney(amount, item.currency).value;
  const receivedValue = receivedCurrency ? canonicalMoney(received, receivedCurrency).value : null;
  // Half rounded down to the currency unit, like the backend split.
  const half = splitPreview(item.pending_amount, item.currency, 1, [1]).parts[0];

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!accountId) return setError('Elige la cuenta donde recibiste el dinero.');
    const parsed = canonicalMoney(amount, item.currency);
    if (!parsed.value) return setError(parsed.error ?? 'Escribe un monto válido.');
    const canonical = parsed.value;
    if (receivedCurrency && !receivedValue)
      return setError(
        (received.trim() && canonicalMoney(received, receivedCurrency).error) ||
          'Escribe cuánto llegó a tu cuenta.',
      );
    const payload = {
      account_id: Number(accountId),
      amount: canonical,
      ...(receivedValue && { account_amount: receivedValue }),
      occurred_on: occurredOn,
    };
    setBusy(true);
    setError(null);
    try {
      await reimburse(token, item.id, {
        ...payload,
        idempotency_key: keyFor({ id: item.id, ...payload }),
      });
      onDone(
        `Registraste que ${item.participant_alias} te pagó ${formatMoney(canonical, item.currency)}${
          receivedValue && receivedCurrency
            ? ` y recibiste ${formatMoney(receivedValue, receivedCurrency)}`
            : ''
        }.`,
      );
    } catch (caught) {
      const apiError = asApiError(caught);
      if (apiError.status === 401) return onUnauthorized();
      setError(errorMessage(apiError));
    } finally {
      setBusy(false);
    }
  };

  return (
    <DialogShell
      title={`${item.participant_alias} te paga`}
      description={`${item.subscription_name}, cobro del ${formatDate(item.due_on, true)}.`}
      onClose={onClose}
      closeDisabled={busy}
    >
      <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
        <div className="flex items-center justify-between gap-4 rounded-lg bg-amber-50 px-4 py-3 text-amber-900 dark:bg-amber-950/30 dark:text-amber-200">
          <p className="text-sm">
            Le tocaba {formatMoney(item.amount, item.currency)}
            {/[1-9]/.test(item.reimbursed_amount) && (
              <>
                <br />
                ya pagó {formatMoney(item.reimbursed_amount, item.currency)}
              </>
            )}
          </p>
          <p className="text-right">
            <span className="block text-xs">Falta</span>
            <span className="text-xl font-bold tabular-nums">
              {formatMoney(item.pending_amount, item.currency)}
            </span>
          </p>
        </div>
        <FormSection
          title="Lo que te pagó"
          note="Registra solo dinero que ya recibiste. Entra a tu cuenta y baja tu gasto en la suscripción; no cuenta como ingreso."
        >
          <div className="flex flex-col gap-1.5">
            <label htmlFor={`${ids}-amount`} className="text-xs font-bold text-popover-foreground">
              {receivedCurrency
                ? `Cuánto de la deuda te pagó (${item.currency})`
                : `Monto (${item.currency as CurrencyCode})`}
            </label>
            <input
              id={`${ids}-amount`}
              inputMode="decimal"
              value={amount}
              onChange={(event) => setAmount(formatMoneyInput(event.target.value, item.currency))}
              className={`${INPUT_CLASS} text-base font-semibold tabular-nums`}
            />
          </div>
          <div className="flex flex-wrap gap-2">
            {[
              { label: 'Todo lo que falta', value: item.pending_amount },
              { label: 'La mitad', value: half },
            ].map((option) => (
              <button
                key={option.label}
                type="button"
                onClick={() => setAmount(formatCanonicalMoneyInput(option.value, item.currency))}
                className="inline-flex min-h-9 items-center rounded-full border border-border bg-card px-3.5 text-sm text-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                {option.label}
              </button>
            ))}
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {accounts.length === 0 ? (
              <p role="alert" className="text-sm text-foreground">
                Necesitas una cuenta activa para registrarlo.
              </p>
            ) : (
              <div className="flex flex-col gap-1.5">
                <label
                  htmlFor={`${ids}-account`}
                  className="text-xs font-bold text-popover-foreground"
                >
                  Llegó a
                </label>
                <select
                  id={`${ids}-account`}
                  value={accountId}
                  onChange={(event) => {
                    setAccountId(event.target.value);
                    setReceived('');
                    setError(null);
                  }}
                  className={INPUT_CLASS}
                >
                  {accounts.map((option) => (
                    <option key={option.id} value={option.id}>
                      {option.currency === item.currency
                        ? option.name
                        : `${option.name} (${option.currency})`}
                    </option>
                  ))}
                </select>
              </div>
            )}
            <div className="flex flex-col gap-1.5">
              <label htmlFor={`${ids}-date`} className="text-xs font-bold text-popover-foreground">
                Fecha
              </label>
              <input
                id={`${ids}-date`}
                type="date"
                value={occurredOn}
                onChange={(event) => setOccurredOn(event.target.value)}
                className={INPUT_CLASS}
              />
            </div>
          </div>
          {receivedCurrency && (
            <div className="flex flex-col gap-1.5">
              <label
                htmlFor={`${ids}-received`}
                className="text-xs font-bold text-popover-foreground"
              >
                Cuánto llegó a tu cuenta ({receivedCurrency})
              </label>
              <input
                id={`${ids}-received`}
                inputMode="decimal"
                autoComplete="off"
                value={received}
                aria-describedby={`${ids}-received-hint`}
                onChange={(event) =>
                  setReceived(formatMoneyInput(event.target.value, receivedCurrency))
                }
                className={`${INPUT_CLASS} text-base font-semibold tabular-nums`}
              />
              <p id={`${ids}-received-hint`} className="text-xs text-muted-foreground">
                {paidValue && receivedValue
                  ? `Tipo de cambio: ${rateLabel(paidValue, item.currency, receivedValue, receivedCurrency)}.`
                  : `La deuda está en ${item.currency} y tu cuenta en ${receivedCurrency}: anota lo que recibiste de verdad.`}
              </p>
            </div>
          )}
        </FormSection>
        {error && (
          <p role="alert" className="text-sm font-medium text-rose-700 dark:text-rose-300">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} disabled={busy} className={SECONDARY_BUTTON}>
            Cancelar
          </button>
          <button type="submit" disabled={busy || accounts.length === 0} className={PRIMARY_BUTTON}>
            {busy ? 'Registrando…' : 'Registrar pago'}
          </button>
        </div>
      </form>
    </DialogShell>
  );
}

/** Split rule shown in a subscription's detail; editing it only affects future payments. */
export function ShareRuleSection({
  token,
  subscription,
  onSaved,
  onRule,
  onUnauthorized,
}: {
  token: string;
  subscription: Subscription;
  onSaved: (message: string) => void;
  /** Gets each loaded rule, so the detail can show the user's own part. */
  onRule?: (rule: SubscriptionShareRule) => void;
  onUnauthorized: () => void;
}) {
  const ids = useId();
  const [attempt, setAttempt] = useState(0);
  const [state, setState] =
    useState<Loaded<{ rule: SubscriptionShareRule; participants: SubscriptionParticipant[] }>>();
  const [draft, setDraft] = useState<{ owner: string; weights: Record<number, string> } | null>(
    null,
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const key = `${subscription.id}:${attempt}`;
  const loading = state?.key !== key;
  const editable = !subscription.archived_at && subscription.status !== 'cancelled';

  useEffect(() => {
    let active = true;
    Promise.all([getShareRule(token, subscription.id), listParticipants(token)])
      .then(([rule, participants]) => {
        if (!active) return;
        setState({ key, data: { rule, participants: participants.items }, error: null });
        onRule?.(rule);
      })
      .catch((caught: unknown) => {
        if (!active) return;
        const apiError = asApiError(caught);
        if (apiError.status === 401) return onUnauthorized();
        setState({ key, data: null, error: errorMessage(apiError) });
      });
    return () => {
      active = false;
    };
  }, [token, subscription.id, key, onRule, onUnauthorized]);

  const data = loading ? null : (state?.data ?? null);
  const rule = data?.rule;
  const totalParts = rule
    ? rule.owner_weight + rule.shares.reduce((sum, item) => sum + item.weight, 0)
    : 0;

  const startEditing = () => {
    if (!rule) return;
    setError(null);
    setDraft({
      owner: String(rule.owner_weight),
      weights: Object.fromEntries(
        rule.shares.map((item) => [item.participant_id, String(item.weight)]),
      ),
    });
  };

  const draftPreview = (() => {
    if (!draft || !data) return null;
    const owner = Number(draft.owner);
    const people = data.participants.filter((person) => person.id in draft.weights);
    const weights = people.map((person) => Number(draft.weights[person.id]));
    const ok = (value: number) => Number.isInteger(value) && value >= 1 && value <= 100;
    if (!people.length || !weights.every(ok) || !(owner === 0 || ok(owner))) return null;
    const split = splitPreview(subscription.amount, subscription.currency, owner, weights);
    const money = (value: string) => formatMoney(value, subscription.currency);
    return [
      ...(owner ? [{ name: 'Tú', amount: money(split.owner), weight: owner, tone: 0 }] : []),
      ...people.map((person, index) => ({
        name: person.alias,
        amount: money(split.parts[index]),
        weight: weights[index],
        tone: data.participants.indexOf(person) + 1,
      })),
    ];
  })();

  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (!draft) return;
    const owner = Number(draft.owner);
    const shares = Object.entries(draft.weights).map(([id, weight]) => ({
      participant_id: Number(id),
      weight: Number(weight),
    }));
    const valid = (value: number, min: number) =>
      Number.isInteger(value) && value >= min && value <= 100;
    if (!valid(owner, 0) || shares.some((item) => !valid(item.weight, 1))) {
      return setError('Las partes deben ser números enteros entre 1 y 100.');
    }
    if (owner === 0 && shares.length === 0)
      return setError('Si tú no pagas, marca al menos a una persona.');
    setBusy(true);
    setError(null);
    try {
      await setShareRule(token, subscription.id, { owner_weight: owner, shares });
      setDraft(null);
      setAttempt((value) => value + 1);
      onSaved(
        shares.length
          ? 'Guardaste el reparto. Se aplicará desde el próximo pago que registres.'
          : 'Ahora pagas esta suscripción completa.',
      );
    } catch (caught) {
      const apiError = asApiError(caught);
      if (apiError.status === 401) return onUnauthorized();
      setError(errorMessage(apiError));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section aria-labelledby={`${ids}-title`} className="border-t border-border pt-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id={`${ids}-title`} className="text-sm font-semibold text-foreground">
          Reparto
        </h3>
        {rule && editable && !draft && (
          <button type="button" onClick={startEditing} className={SECONDARY_BUTTON}>
            Repartir
          </button>
        )}
      </div>
      {loading ? (
        <div aria-busy="true" className="mt-3 h-10 animate-pulse rounded-lg bg-muted" />
      ) : !data || !rule ? (
        <div role="alert" className="mt-2 flex flex-wrap items-center gap-3">
          <p className="text-sm text-muted-foreground">{state?.error}</p>
          <button
            type="button"
            onClick={() => setAttempt((value) => value + 1)}
            className={SECONDARY_BUTTON}
          >
            Reintentar
          </button>
        </div>
      ) : draft ? (
        <form onSubmit={save} className="mt-3 flex flex-col gap-3" noValidate>
          <p className="text-sm text-muted-foreground">
            Cada cobro se divide según las partes: 1 y 1 es mitad y mitad. Aplica desde el próximo
            pago que registres.
          </p>
          <Toggle
            label="Yo también pago una parte"
            hint="Apágalo si solo se cobra en tu tarjeta o cuenta."
            checked={draft.owner !== '0'}
            onChange={(on) => setDraft({ ...draft, owner: on ? '1' : '0' })}
          />
          <ul className="flex flex-col gap-2">
            {draft.owner !== '0' && (
              <li className="flex items-center gap-3">
                <Avatar name="Tú" />
                <span className="flex-1 text-sm text-foreground">Tú</span>
                <WeightField
                  id={`${ids}-owner`}
                  label="Tus partes"
                  value={draft.owner}
                  min={1}
                  onChange={(value) => setDraft({ ...draft, owner: value })}
                />
                <span aria-hidden="true" className="w-8" />
              </li>
            )}
            {data.participants.map((person, index) => {
              const included = person.id in draft.weights;
              return (
                <li key={person.id} className="flex items-center gap-3">
                  <Avatar name={person.alias} tone={index + 1} />
                  <span
                    className={`flex-1 text-sm ${included ? 'text-foreground' : 'text-muted-foreground'}`}
                  >
                    {person.alias}
                  </span>
                  {included ? (
                    <>
                      <WeightField
                        id={`${ids}-p${person.id}`}
                        label={`Partes de ${person.alias}`}
                        value={draft.weights[person.id]}
                        min={1}
                        onChange={(value) =>
                          setDraft({ ...draft, weights: { ...draft.weights, [person.id]: value } })
                        }
                      />
                      <button
                        type="button"
                        aria-label={`Quitar a ${person.alias} del reparto`}
                        onClick={() => {
                          const weights = { ...draft.weights };
                          delete weights[person.id];
                          setDraft({ ...draft, weights });
                        }}
                        className="h-8 w-8 rounded-lg text-muted-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        ×
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      aria-label={`Incluir a ${person.alias}`}
                      onClick={() =>
                        setDraft({ ...draft, weights: { ...draft.weights, [person.id]: '1' } })
                      }
                      className={SECONDARY_BUTTON}
                    >
                      Incluir
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
          <AddPersonInline
            token={token}
            disabled={busy}
            onUnauthorized={onUnauthorized}
            onAdded={(person) => {
              setState((current) =>
                current?.data
                  ? {
                      ...current,
                      data: {
                        ...current.data,
                        participants: [...current.data.participants, person],
                      },
                    }
                  : current,
              );
              setDraft({ ...draft, weights: { ...draft.weights, [person.id]: '1' } });
            }}
          />
          {draftPreview && (
            <SplitPreview
              caption={`Así queda cada cobro de ${formatMoney(subscription.amount, subscription.currency)}`}
              note={
                draft.owner !== '0'
                  ? 'Si no da exacto, la diferencia de redondeo la pagas tú.'
                  : 'Si no da exacto, la diferencia de redondeo la pagan los primeros de la lista.'
              }
              rows={draftPreview}
            />
          )}
          {error && (
            <p role="alert" className="text-sm font-medium text-rose-700 dark:text-rose-300">
              {error}
            </p>
          )}
          <div className="flex gap-2">
            <button type="submit" disabled={busy} className={PRIMARY_BUTTON}>
              {busy ? 'Guardando…' : 'Guardar reparto'}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => setDraft(null)}
              className={SECONDARY_BUTTON}
            >
              Volver
            </button>
          </div>
        </form>
      ) : rule.shares.length === 0 ? (
        <p className="mt-2 text-sm text-muted-foreground">La pagas completa tú.</p>
      ) : (
        <ul className="mt-3 flex flex-col gap-2 text-sm text-foreground">
          <li className="flex items-center gap-3">
            <Avatar name="Tú" />
            <span className="flex-1">Tú</span>
            <span className="font-semibold">
              {rule.owner_weight ? `${partsLabel(rule.owner_weight)} de ${totalParts}` : 'No pagas'}
            </span>
          </li>
          {rule.shares.map((item, index) => (
            <li key={item.participant_id} className="flex items-center gap-3">
              <Avatar name={item.alias} tone={index + 1} />
              <span className="flex-1">{item.alias}</span>
              <span className="font-semibold">
                {partsLabel(item.weight)} de {totalParts}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function partsLabel(weight: number): string {
  return weight === 1 ? '1 parte' : `${weight} partes`;
}

function WeightField({
  id,
  label,
  value,
  min,
  onChange,
}: {
  id: string;
  label: string;
  value: string;
  min: number;
  onChange: (value: string) => void;
}) {
  const number = Number(value);
  const step = (delta: number) =>
    onChange(
      String(Math.min(100, Math.max(min, (Number.isFinite(number) ? number : min) + delta))),
    );
  const buttonClass =
    'h-8 w-8 rounded-lg border border-input text-base font-semibold text-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-40';
  return (
    <span className="flex items-center gap-1.5">
      <button
        type="button"
        aria-label={`Una parte menos (${label})`}
        disabled={number <= min}
        onClick={() => step(-1)}
        className={buttonClass}
      >
        −
      </button>
      <label htmlFor={id} className="sr-only">
        {label}
      </label>
      <input
        id={id}
        type="number"
        inputMode="numeric"
        min={min}
        max={100}
        step={1}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="h-8 w-12 rounded-lg border border-input bg-background text-center text-sm font-semibold tabular-nums text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      />
      <button
        type="button"
        aria-label={`Una parte más (${label})`}
        disabled={number >= 100}
        onClick={() => step(1)}
        className={buttonClass}
      >
        +
      </button>
    </span>
  );
}

export type NewShare = { people: number[]; mePays: boolean };

/** Who shares a new subscription, picked while creating it: equal parts, editable later. */
export function ShareOnCreate({
  token,
  value,
  onChange,
  amount,
  currency,
  disabled,
  onUnauthorized,
}: {
  token: string;
  value: NewShare;
  onChange: (value: NewShare) => void;
  /** Canonical amount of one charge, or null while it isn't valid yet. */
  amount: string | null;
  currency: CurrencyCode;
  disabled: boolean;
  onUnauthorized: () => void;
}) {
  const [people, setPeople] = useState<SubscriptionParticipant[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    listParticipants(token)
      .then((result) => {
        if (active) setPeople(result.items);
      })
      .catch((caught: unknown) => {
        if (!active) return;
        const apiError = asApiError(caught);
        if (apiError.status === 401) return onUnauthorized();
        setPeople([]);
        setError(errorMessage(apiError));
      });
    return () => {
      active = false;
    };
  }, [token, onUnauthorized]);

  const toggle = (id: number) =>
    onChange({
      ...value,
      people: value.people.includes(id)
        ? value.people.filter((item) => item !== id)
        : [...value.people, id],
    });
  const chosen = (people ?? []).filter((person) => value.people.includes(person.id));
  const preview =
    amount && chosen.length
      ? splitPreview(
          amount,
          currency,
          value.mePays ? 1 : 0,
          chosen.map(() => 1),
        )
      : null;

  return (
    <div className="flex flex-col gap-3">
      {people === null ? (
        <div aria-busy="true" className="h-9 animate-pulse rounded bg-muted" />
      ) : (
        people.length > 0 && (
          <div role="group" aria-label="Personas" className="flex flex-wrap gap-2">
            {people.map((person) => {
              const on = value.people.includes(person.id);
              return (
                <button
                  key={person.id}
                  type="button"
                  aria-pressed={on}
                  onClick={() => toggle(person.id)}
                  disabled={disabled}
                  className={`inline-flex min-h-9 items-center rounded-full border px-3.5 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                    on
                      ? 'border-primary bg-primary/10 font-semibold text-foreground'
                      : 'border-border bg-card text-muted-foreground hover:text-foreground'
                  }`}
                >
                  {person.alias}
                </button>
              );
            })}
          </div>
        )
      )}
      <AddPersonInline
        token={token}
        disabled={disabled}
        onUnauthorized={onUnauthorized}
        onAdded={(person) => {
          setPeople((current) => [...(current ?? []), person]);
          onChange({ ...value, people: [...value.people, person.id] });
        }}
      />
      {chosen.length > 0 && (
        <Toggle
          label="Yo también pago una parte"
          hint="Apágalo si solo se cobra en tu tarjeta o cuenta."
          checked={value.mePays}
          onChange={(mePays) => onChange({ ...value, mePays })}
          disabled={disabled}
        />
      )}
      {preview && amount && (
        <SplitPreview
          caption={`Así queda cada cobro de ${formatMoney(amount, currency)}`}
          note="En partes iguales. Lo puedes ajustar después en Repartir."
          rows={[
            ...(value.mePays
              ? [{ name: 'Tú', amount: formatMoney(preview.owner, currency), weight: 1, tone: 0 }]
              : []),
            ...chosen.map((person, index) => ({
              name: person.alias,
              amount: formatMoney(preview.parts[index], currency),
              weight: 1,
              tone: index + 1,
            })),
          ]}
        />
      )}
      {error && (
        <p role="alert" className="text-sm font-medium text-rose-700 dark:text-rose-300">
          {error}
        </p>
      )}
    </div>
  );
}

/** Creates a person right where they are needed, without leaving the form. */
function AddPersonInline({
  token,
  disabled,
  onAdded,
  onUnauthorized,
}: {
  token: string;
  disabled: boolean;
  onAdded: (person: SubscriptionParticipant) => void;
  onUnauthorized: () => void;
}) {
  const id = useId();
  const [alias, setAlias] = useState('');
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const add = async () => {
    const name = alias.trim();
    if (!name) return;
    setAdding(true);
    setError(null);
    try {
      onAdded(await createParticipant(token, name));
      setAlias('');
    } catch (caught) {
      const apiError = asApiError(caught);
      if (apiError.status === 401) return onUnauthorized();
      setError(errorMessage(apiError));
    } finally {
      setAdding(false);
    }
  };

  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-end gap-2">
        <div className="flex flex-1 flex-col gap-1">
          <label htmlFor={id} className="text-xs text-muted-foreground">
            Agregar persona
          </label>
          <input
            id={id}
            value={alias}
            maxLength={80}
            placeholder="Ej: Ana"
            onChange={(event) => setAlias(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                void add();
              }
            }}
            className={INPUT_CLASS}
            disabled={disabled || adding}
          />
        </div>
        <button
          type="button"
          onClick={() => void add()}
          disabled={disabled || adding || !alias.trim()}
          className={SECONDARY_BUTTON}
        >
          {adding ? 'Agregando…' : 'Agregar'}
        </button>
      </div>
      {error && (
        <p role="alert" className="text-sm font-medium text-rose-700 dark:text-rose-300">
          {error}
        </p>
      )}
    </div>
  );
}

function describePerson(person: SubscriptionParticipant): string {
  const shares = person.subscriptions ?? [];
  const owes = (person.owes ?? []).map((item) => formatMoney(item.amount, item.currency));
  const where = shares.length
    ? `En ${shares.length > 2 ? `${shares.slice(0, 2).join(', ')} y ${shares.length - 2} más` : shares.join(' y ')}`
    : 'No comparte nada ahora';
  return owes.length
    ? `${where}, te debe ${owes.join(' y ')}`
    : shares.length
      ? `${where}, al día`
      : where;
}
