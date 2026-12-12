import { useEffect, useId, useState } from 'react';
import type { FormEvent } from 'react';
import type {
  CurrencyCode,
  FinancialAccount,
  Subscription,
  SubscriptionParticipant,
  SubscriptionResponsibility,
  SubscriptionShareRule,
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
  canonicalMoney,
  formatCanonicalMoneyInput,
  formatMoney,
  formatMoneyInput,
} from '../transactions/money';
import {
  INPUT_CLASS,
  PRIMARY_BUTTON,
  SECONDARY_BUTTON,
  asApiError,
  formatDate,
  localToday,
  useIdempotencyKey,
} from './subscriptionUi';

type Loaded<T> = { key: string; data: T | null; error: string | null };

/** Who owes you what for shared subscriptions, and the people you share with. */
export function SharedPaymentsPanel({
  token,
  accounts,
  version,
  onUnauthorized,
}: {
  token: string;
  accounts: FinancialAccount[] | null;
  /** Changes whenever a renewal may have created new responsibilities. */
  version: string;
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
  const currencies = [...new Set((data?.items ?? []).map((item) => item.currency))].sort();

  return (
    <Card className="p-4 sm:p-5" aria-busy={loading}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-foreground">Pagos compartidos</h3>
          <p className="mt-1 max-w-prose text-sm text-muted-foreground">
            Lo que otras personas te deben por suscripciones que pagas tú. Se calcula al registrar
            cada pago según el reparto de la suscripción.
          </p>
        </div>
        <label className="flex items-center gap-2 text-sm text-foreground">
          <input
            type="checkbox"
            checked={showSettled}
            onChange={(event) => setShowSettled(event.target.checked)}
            className="h-4 w-4 rounded border-input"
          />
          Incluir saldadas
        </label>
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
            <p className="mt-4 rounded-lg bg-muted/40 p-3 text-sm text-muted-foreground">
              {showSettled
                ? 'Todavía no hay pagos compartidos registrados.'
                : 'Nadie te debe nada por ahora.'}{' '}
              Para repartir una suscripción, ábrela y usa "Repartir".
            </p>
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
          <ParticipantsEditor
            token={token}
            participants={data.participants}
            onChanged={(message) => {
              setFeedback(message);
              reload();
            }}
            onUnauthorized={onUnauthorized}
          />
        </>
      )}

      {reimbursing && (
        <ReimbursementDialog
          token={token}
          item={reimbursing}
          accounts={(accounts ?? []).filter((account) => account.currency === reimbursing.currency)}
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
  onReimburse,
}: {
  item: SubscriptionResponsibility;
  onReimburse: () => void;
}) {
  const settled = item.status === 'settled';
  const partial = !settled && item.reimbursed_amount !== '0';
  return (
    <li className="flex flex-wrap items-center justify-between gap-3 p-3">
      <div className="min-w-0">
        <p className="text-sm font-semibold text-foreground">
          {item.participant_alias}, {item.subscription_name}
        </p>
        <p className="text-xs text-muted-foreground">
          Cobro del {formatDate(item.due_on, true)}. Su parte:{' '}
          {formatMoney(item.amount, item.currency)}
          {partial && `, ya devolvió ${formatMoney(item.reimbursed_amount, item.currency)}`}.
        </p>
      </div>
      <div className="flex items-center gap-3">
        <span
          className={`whitespace-nowrap text-sm font-bold tabular-nums ${
            settled ? 'text-emerald-700 dark:text-emerald-300' : 'text-foreground'
          }`}
        >
          {settled ? 'Saldado' : `Te debe ${formatMoney(item.pending_amount, item.currency)}`}
        </span>
        {!settled && (
          <button
            type="button"
            onClick={onReimburse}
            className={SECONDARY_BUTTON}
            aria-label={`Registrar reembolso de ${item.participant_alias} por ${item.subscription_name}`}
          >
            Registrar reembolso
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
  const inputId = useId();
  const [alias, setAlias] = useState('');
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

  const add = async (event: FormEvent) => {
    event.preventDefault();
    const value = alias.trim();
    if (!value) return;
    if (await run(() => createParticipant(token, value), `Agregaste a ${value}.`)) setAlias('');
  };

  return (
    <section className="mt-5 border-t border-border pt-4" aria-labelledby={`${inputId}-title`}>
      <h4 id={`${inputId}-title`} className="text-xs font-bold text-foreground">
        Personas con las que compartes
      </h4>
      <p className="mt-1 text-xs text-muted-foreground">
        Solo un nombre para reconocerlas. No reciben acceso ni avisos.
      </p>
      {participants.length > 0 && (
        <ul className="mt-3 flex flex-col gap-2">
          {participants.map((person) =>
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
              <li key={person.id} className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-sm text-foreground">{person.alias}</span>
                <span className="flex gap-2">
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
      <form onSubmit={add} className="mt-3 flex flex-wrap items-end gap-2">
        <div className="flex flex-col gap-1.5">
          <label htmlFor={inputId} className="text-xs font-bold text-foreground">
            Nombre
          </label>
          <input
            id={inputId}
            value={alias}
            maxLength={60}
            onChange={(event) => setAlias(event.target.value)}
            placeholder="Ej: Ana"
            className={`${INPUT_CLASS} max-w-56`}
          />
        </div>
        <button type="submit" disabled={busy || !alias.trim()} className={SECONDARY_BUTTON}>
          Agregar persona
        </button>
      </form>
      {error && (
        <p role="alert" className="mt-2 text-sm font-medium text-rose-700 dark:text-rose-300">
          {error}
        </p>
      )}
    </section>
  );
}

function ReimbursementDialog({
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
  const [occurredOn, setOccurredOn] = useState(localToday);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const keyFor = useIdempotencyKey();

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!accountId) return setError('Elige la cuenta donde recibiste el dinero.');
    const parsed = canonicalMoney(amount, item.currency);
    if (!parsed.value) return setError(parsed.error ?? 'Escribe un monto válido.');
    const canonical = parsed.value;
    const payload = { account_id: Number(accountId), amount: canonical, occurred_on: occurredOn };
    setBusy(true);
    setError(null);
    try {
      await reimburse(token, item.id, {
        ...payload,
        idempotency_key: keyFor({ id: item.id, ...payload }),
      });
      onDone(
        `Registraste el reembolso de ${item.participant_alias}: ${formatMoney(canonical, item.currency)}.`,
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
      title={`Reembolso de ${item.participant_alias}`}
      description={`${item.subscription_name}, cobro del ${formatDate(item.due_on, true)}. Falta ${formatMoney(
        item.pending_amount,
        item.currency,
      )}.`}
      onClose={onClose}
      closeDisabled={busy}
    >
      <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
        <p className="text-sm text-muted-foreground">
          Registra solo dinero que ya recibiste. Entra a la cuenta que elijas y baja tu gasto en la
          suscripción; no cuenta como ingreso.
        </p>
        {accounts.length === 0 ? (
          <p role="alert" className="text-sm text-foreground">
            Necesitas una cuenta activa en {item.currency} para registrar el reembolso.
          </p>
        ) : (
          <div className="flex flex-col gap-1.5">
            <label htmlFor={`${ids}-account`} className="text-xs font-bold text-popover-foreground">
              Cuenta donde lo recibiste
            </label>
            <select
              id={`${ids}-account`}
              value={accountId}
              onChange={(event) => setAccountId(event.target.value)}
              className={INPUT_CLASS}
            >
              {accounts.map((account) => (
                <option key={account.id} value={account.id}>
                  {account.name}
                </option>
              ))}
            </select>
          </div>
        )}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="flex flex-col gap-1.5">
            <label htmlFor={`${ids}-amount`} className="text-xs font-bold text-popover-foreground">
              Monto recibido ({item.currency as CurrencyCode})
            </label>
            <input
              id={`${ids}-amount`}
              inputMode="decimal"
              value={amount}
              onChange={(event) => setAmount(formatMoneyInput(event.target.value, item.currency))}
              className={INPUT_CLASS}
            />
          </div>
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
        {error && (
          <p role="alert" className="text-sm font-medium text-rose-700 dark:text-rose-300">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} disabled={busy} className={SECONDARY_BUTTON}>
            Volver
          </button>
          <button type="submit" disabled={busy || accounts.length === 0} className={PRIMARY_BUTTON}>
            {busy ? 'Registrando…' : 'Registrar reembolso'}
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
  onUnauthorized,
}: {
  token: string;
  subscription: Subscription;
  onSaved: (message: string) => void;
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
        if (active)
          setState({ key, data: { rule, participants: participants.items }, error: null });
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
  }, [token, subscription.id, key, onUnauthorized]);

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
            Indica cuántas partes paga cada uno: 1 y 1 es mitad y mitad. Al registrar cada pago,
            Finance Ready calcula los montos.
          </p>
          <label className="flex items-center gap-2 text-sm text-foreground">
            <input
              type="checkbox"
              checked={draft.owner === '0'}
              onChange={(event) => setDraft({ ...draft, owner: event.target.checked ? '0' : '1' })}
              className="h-4 w-4 rounded border-input"
            />
            Yo no pago: solo se cobra en mi tarjeta o cuenta
          </label>
          {draft.owner !== '0' && (
            <WeightField
              id={`${ids}-owner`}
              label="Tus partes"
              value={draft.owner}
              onChange={(value) => setDraft({ ...draft, owner: value })}
            />
          )}
          {data.participants.map((person) => {
            const included = person.id in draft.weights;
            return (
              <div key={person.id} className="flex flex-wrap items-end gap-3">
                <label className="flex h-10 items-center gap-2 text-sm text-foreground">
                  <input
                    type="checkbox"
                    checked={included}
                    onChange={(event) => {
                      const weights = { ...draft.weights };
                      if (event.target.checked) weights[person.id] = '1';
                      else delete weights[person.id];
                      setDraft({ ...draft, weights });
                    }}
                    className="h-4 w-4 rounded border-input"
                  />
                  {person.alias}
                </label>
                {included && (
                  <WeightField
                    id={`${ids}-p${person.id}`}
                    label={`Partes de ${person.alias}`}
                    value={draft.weights[person.id]}
                    onChange={(value) =>
                      setDraft({ ...draft, weights: { ...draft.weights, [person.id]: value } })
                    }
                  />
                )}
              </div>
            );
          })}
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
        <ul className="mt-2 flex flex-col gap-1 text-sm text-foreground">
          <li>
            {rule.owner_weight
              ? `Tú: ${partsLabel(rule.owner_weight)} de ${totalParts}`
              : 'Tú no pagas: solo se cobra en tu medio de pago.'}
          </li>
          {rule.shares.map((item) => (
            <li key={item.participant_id}>
              {item.alias}: {partsLabel(item.weight)} de {totalParts}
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
  onChange,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-xs font-bold text-popover-foreground">
        {label}
      </label>
      <input
        id={id}
        type="number"
        inputMode="numeric"
        min={0}
        max={100}
        step={1}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className={`${INPUT_CLASS} w-24`}
      />
    </div>
  );
}

export type NewShare = { people: number[]; mePays: boolean };

/** Who shares a new subscription, picked while creating it: equal parts, editable later. */
export function ShareOnCreate({
  token,
  value,
  onChange,
  disabled,
  onUnauthorized,
}: {
  token: string;
  value: NewShare;
  onChange: (value: NewShare) => void;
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

  const toggle = (id: number, checked: boolean) =>
    onChange({
      ...value,
      people: checked ? [...value.people, id] : value.people.filter((item) => item !== id),
    });

  const shared = value.people.length > 0;
  return (
    <fieldset className="flex flex-col gap-2 rounded-lg border border-border p-3">
      <legend className="px-1 text-xs font-bold text-popover-foreground">
        ¿La compartes? (opcional)
      </legend>
      {people === null ? (
        <div aria-busy="true" className="h-8 animate-pulse rounded bg-muted" />
      ) : (
        people.map((person) => (
          <label key={person.id} className="flex items-center gap-2 text-sm text-foreground">
            <input
              type="checkbox"
              checked={value.people.includes(person.id)}
              onChange={(event) => toggle(person.id, event.target.checked)}
              disabled={disabled}
              className="h-4 w-4 rounded border-input"
            />
            {person.alias}
          </label>
        ))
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
      {shared && (
        <label className="flex items-center gap-2 text-sm text-foreground">
          <input
            type="checkbox"
            checked={!value.mePays}
            onChange={(event) => onChange({ ...value, mePays: !event.target.checked })}
            disabled={disabled}
            className="h-4 w-4 rounded border-input"
          />
          Yo no pago: solo se cobra en mi tarjeta o cuenta
        </label>
      )}
      <p className="text-xs text-muted-foreground">
        {shared
          ? `Se divide en partes iguales entre ${value.people.length + (value.mePays ? 1 : 0)}. Puedes cambiar las partes después en el detalle.`
          : 'Si la pagas con otras personas, márcalas para saber cuánto te debe cada una.'}
      </p>
      {error && (
        <p role="alert" className="text-sm font-medium text-rose-700 dark:text-rose-300">
          {error}
        </p>
      )}
    </fieldset>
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
