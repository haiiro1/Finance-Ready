import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  CardBillingCycle,
  CardCurrencyBook,
  CurrencyCode,
  FinancialAccount,
  FinancialCard,
  FinancialCardType,
  FinancialInstitution,
} from '@finance-ready/shared-types';
import { Card } from '@finance-ready/ui-kit';
import {
  canonicalMoney,
  formatCanonicalMoneyInput,
  formatMoneyInput,
  normalizeMoneyInput,
  reformatMoneyInput,
} from '../transactions/money';
import {
  archiveCard,
  archiveCurrencyBook,
  createCard,
  createCurrencyBook,
  listAllBillingCycles,
  listAllCards,
  listCurrencyBooks,
  restoreCard,
  restoreCurrencyBook,
  updateBillingCycle,
  updateCard,
  updateCurrencyBook,
  type CardsApiError,
} from './cardsApi';

type Props = {
  token: string;
  logout: () => void;
  institutions: FinancialInstitution[];
  accounts: FinancialAccount[];
  createRequestId?: number;
  institutionFilterId?: number | null;
  onDataChange?: (
    cards: FinancialCard[],
    booksByCard: Record<number, CardCurrencyBook[]>,
  ) => void;
  onClearInstitutionFilter?: () => void;
};

type CardFormState = {
  mode: 'closed' | 'create' | 'edit';
  id: number | null;
  alias: string;
  type: FinancialCardType;
  institutionId: string;
  linkedAccountId: string;
  network: string;
  lastFour: string;
  expirationMonth: string;
  expirationYear: string;
  submitting: boolean;
  error: string | null;
};

type BookFormState = {
  cardId: number | null;
  bookId: number | null;
  currency: CurrencyCode;
  creditLimit: string;
  closingDay: string;
  dueDay: string;
  submitting: boolean;
  error: string | null;
};

type CycleFormState = {
  cardId: number | null;
  bookId: number | null;
  cycleId: number | null;
  periodStart: string;
  closingOn: string;
  dueOn: string;
  submitting: boolean;
  error: string | null;
};

const EMPTY_CARD_FORM: CardFormState = {
  mode: 'closed',
  id: null,
  alias: '',
  type: 'debit',
  institutionId: '',
  linkedAccountId: '',
  network: '',
  lastFour: '',
  expirationMonth: '',
  expirationYear: '',
  submitting: false,
  error: null,
};

const EMPTY_BOOK_FORM: BookFormState = {
  cardId: null,
  bookId: null,
  currency: 'CLP',
  creditLimit: '',
  closingDay: '25',
  dueDay: '10',
  submitting: false,
  error: null,
};

const EMPTY_CYCLE_FORM: CycleFormState = {
  cardId: null,
  bookId: null,
  cycleId: null,
  periodStart: '',
  closingOn: '',
  dueOn: '',
  submitting: false,
  error: null,
};

const TYPE_LABELS: Record<FinancialCardType, string> = {
  debit: 'Débito',
  credit: 'Crédito',
  prepaid: 'Prepago',
};

const CURRENCIES: CurrencyCode[] = ['CLP', 'USD', 'EUR'];

type CardBrand = 'visa' | 'mastercard' | 'amex' | 'other';

function cardBrand(network: string | null | undefined): CardBrand {
  const normalized = (network ?? '').toLowerCase().replace(/[\s-]/g, '');
  if (normalized === 'visa') return 'visa';
  if (normalized === 'mastercard' || normalized === 'master') return 'mastercard';
  if (normalized === 'americanexpress' || normalized === 'amex') return 'amex';
  return 'other';
}

function cardSurface(type: FinancialCardType): string {
  if (type === 'credit') return 'from-blue-950 to-blue-600';
  if (type === 'prepaid') return 'from-slate-900 to-violet-700';
  return 'from-slate-800 to-teal-600';
}

function apiMessage(error: CardsApiError): string {
  const messages: Record<string, string> = {
    card_alias_conflict: 'Ya existe una tarjeta con ese alias.',
    linked_account_required: 'Selecciona una cuenta corriente o de ahorro.',
    invalid_linked_account_kind: 'Débito solo admite cuentas corrientes o de ahorro.',
    linked_account_institution_mismatch:
      'La cuenta y la tarjeta deben pertenecer a la misma institución.',
    currency_book_conflict: 'Ya existe una configuración activa para esa moneda.',
    card_type_locked: 'No puedes cambiar el tipo mientras la tarjeta tenga monedas configuradas.',
    billing_cycle_locked: 'Solo puedes editar el periodo de facturación actual.',
  };
  return messages[error.code] ?? error.message;
}

function validMoney(value: string, currency: CurrencyCode, positive = true): string | null {
  return canonicalMoney(value, currency, !positive).error;
}

function formatAmount(value: string): string {
  const [whole, fraction] = value.split('.');
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return fraction ? `${grouped},${fraction}` : grouped;
}

function formatDate(value: string): string {
  const [year, month, day] = value.split('-');
  return `${day}-${month}-${year}`;
}

export function CardsPanel({
  token,
  logout,
  institutions,
  accounts,
  createRequestId = 0,
  institutionFilterId = null,
  onDataChange,
  onClearInstitutionFilter,
}: Props) {
  const [phase, setPhase] = useState<'loading' | 'loaded' | 'error'>('loading');
  const [cards, setCards] = useState<FinancialCard[]>([]);
  const [booksByCard, setBooksByCard] = useState<Record<number, CardCurrencyBook[]>>({});
  const [cyclesByBook, setCyclesByBook] = useState<Record<number, CardBillingCycle[]>>({});
  const [expandedBooks, setExpandedBooks] = useState<Set<number>>(new Set());
  const [loadingBookId, setLoadingBookId] = useState<number | null>(null);
  const [cardForm, setCardForm] = useState<CardFormState>(EMPTY_CARD_FORM);
  const [bookForm, setBookForm] = useState<BookFormState>(EMPTY_BOOK_FORM);
  const [cycleForm, setCycleForm] = useState<CycleFormState>(EMPTY_CYCLE_FORM);
  const [archiveTarget, setArchiveTarget] = useState<FinancialCard | null>(null);
  const [managedCardId, setManagedCardId] = useState<number | null>(null);
  const [restoringId, setRestoringId] = useState<number | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const aliasRef = useRef<HTMLInputElement>(null);
  const handledCreateRequestId = useRef(0);

  const activeInstitutions = useMemo(
    () => institutions.filter((item) => item.archived_at === null),
    [institutions],
  );
  const activeAccounts = useMemo(
    () => accounts.filter((item) => item.archived_at === null),
    [accounts],
  );
  const institutionById = useMemo(
    () => new Map(institutions.map((item) => [item.id, item])),
    [institutions],
  );
  const accountById = useMemo(() => new Map(accounts.map((item) => [item.id, item])), [accounts]);
  const activeCards = cards.filter((item) => item.archived_at === null);
  const archivedCards = cards.filter((item) => item.archived_at !== null);
  const visibleCards = institutionFilterId
    ? activeCards.filter((item) => item.institution_id === institutionFilterId)
    : activeCards;
  const visibleArchivedCards = institutionFilterId
    ? archivedCards.filter((item) => item.institution_id === institutionFilterId)
    : archivedCards;
  const filteredInstitution = institutionFilterId
    ? (institutionById.get(institutionFilterId) ?? null)
    : null;

  const reload = useCallback(
    async (showLoading = true) => {
      if (showLoading) setPhase('loading');
      try {
        const nextCards = await listAllCards(token);
        const entries = await Promise.all(
          nextCards
            .filter((item) => item.archived_at === null && item.type !== 'debit')
            .map(
              async (item) => [item.id, (await listCurrencyBooks(token, item.id)).items] as const,
            ),
        );
        const nextBooks = Object.fromEntries(entries);
        setCards(nextCards);
        setBooksByCard(nextBooks);
        onDataChange?.(nextCards, nextBooks);
        setError(null);
        setPhase('loaded');
      } catch (caught) {
        const apiError = caught as CardsApiError;
        if (apiError.status === 401) return logout();
        setError(apiMessage(apiError));
        setPhase('error');
      }
    },
    [token, logout, onDataChange],
  );

  useEffect(() => {
    let cancelled = false;
    listAllCards(token)
      .then(async (nextCards) => {
        const entries = await Promise.all(
          nextCards
            .filter((item) => item.archived_at === null && item.type !== 'debit')
            .map(
              async (item) => [item.id, (await listCurrencyBooks(token, item.id)).items] as const,
            ),
        );
        return { nextCards, entries };
      })
      .then(({ nextCards, entries }) => {
        if (cancelled) return;
        const nextBooks = Object.fromEntries(entries);
        setCards(nextCards);
        setBooksByCard(nextBooks);
        onDataChange?.(nextCards, nextBooks);
        setError(null);
        setPhase('loaded');
      })
      .catch((caught: CardsApiError) => {
        if (cancelled) return;
        if (caught.status === 401) {
          logout();
          return;
        }
        setError(apiMessage(caught));
        setPhase('error');
      });
    return () => {
      cancelled = true;
    };
  }, [token, logout, onDataChange]);

  useEffect(() => {
    if (cardForm.mode !== 'closed') aliasRef.current?.focus();
  }, [cardForm.mode]);

  useEffect(() => {
    if (createRequestId === 0 || createRequestId === handledCreateRequestId.current) return;
    handledCreateRequestId.current = createRequestId;
    setSuccess(null);
    setError(null);
    setBookForm(EMPTY_BOOK_FORM);
    setCycleForm(EMPTY_CYCLE_FORM);
    setCardForm({
      ...EMPTY_CARD_FORM,
      mode: 'create',
      institutionId: activeInstitutions[0] ? String(activeInstitutions[0].id) : '',
    });
  }, [createRequestId, activeInstitutions]);

  function clearMessages() {
    setSuccess(null);
    setError(null);
  }

  function toggleManagement(cardId: number | null) {
    setBookForm(EMPTY_BOOK_FORM);
    setCycleForm(EMPTY_CYCLE_FORM);
    setManagedCardId((current) => (cardId !== null && current !== cardId ? cardId : null));
  }

  function openCreate() {
    clearMessages();
    setBookForm(EMPTY_BOOK_FORM);
    setCycleForm(EMPTY_CYCLE_FORM);
    setCardForm({
      ...EMPTY_CARD_FORM,
      mode: 'create',
      institutionId:
        filteredInstitution?.archived_at === null
          ? String(filteredInstitution.id)
          : activeInstitutions[0]
            ? String(activeInstitutions[0].id)
            : '',
    });
  }

  function openEdit(card: FinancialCard) {
    clearMessages();
    setBookForm(EMPTY_BOOK_FORM);
    setCycleForm(EMPTY_CYCLE_FORM);
    setCardForm({
      mode: 'edit',
      id: card.id,
      alias: card.alias,
      type: card.type,
      institutionId: String(card.institution_id),
      linkedAccountId: card.linked_account_id ? String(card.linked_account_id) : '',
      network: card.network ?? '',
      lastFour: card.last_four ?? '',
      expirationMonth: card.expiration_month ? String(card.expiration_month) : '',
      expirationYear: card.expiration_year ? String(card.expiration_year) : '',
      submitting: false,
      error: null,
    });
  }

  async function submitCard(event: React.FormEvent) {
    event.preventDefault();
    const alias = cardForm.alias.trim();
    let formError: string | null = null;
    if (!alias) formError = 'El alias es obligatorio.';
    if (!cardForm.institutionId) formError = 'Selecciona una institución activa.';
    if (cardForm.type === 'debit' && !cardForm.linkedAccountId) {
      formError = 'Selecciona la cuenta vinculada para débito.';
    }
    if (cardForm.lastFour && !/^\d{4}$/.test(cardForm.lastFour)) {
      formError = 'Los últimos cuatro deben contener exactamente cuatro dígitos.';
    }
    if (Boolean(cardForm.expirationMonth) !== Boolean(cardForm.expirationYear)) {
      formError = 'Mes y año de vencimiento deben ingresarse juntos.';
    }
    const expirationMonth = cardForm.expirationMonth
      ? Number.parseInt(cardForm.expirationMonth, 10)
      : null;
    const expirationYear = cardForm.expirationYear
      ? Number.parseInt(cardForm.expirationYear, 10)
      : null;
    if (expirationMonth !== null && (expirationMonth < 1 || expirationMonth > 12)) {
      formError = 'El mes debe estar entre 1 y 12.';
    }
    if (formError) {
      setCardForm((current) => ({ ...current, error: formError }));
      return;
    }
    const payload = {
      institution_id: Number.parseInt(cardForm.institutionId, 10),
      linked_account_id:
        cardForm.type === 'debit' ? Number.parseInt(cardForm.linkedAccountId, 10) : null,
      alias,
      type: cardForm.type,
      network: cardForm.network.trim() || null,
      last_four: cardForm.lastFour || null,
      expiration_month: expirationMonth,
      expiration_year: expirationYear,
    };
    setCardForm((current) => ({ ...current, submitting: true, error: null }));
    try {
      if (cardForm.mode === 'create') {
        await createCard(token, payload);
        setSuccess('Tarjeta creada correctamente.');
      } else if (cardForm.id !== null) {
        await updateCard(token, cardForm.id, payload);
        setSuccess('Tarjeta actualizada correctamente.');
      }
      setCardForm(EMPTY_CARD_FORM);
      await reload(false);
    } catch (caught) {
      const apiError = caught as CardsApiError;
      if (apiError.status === 401) return logout();
      setCardForm((current) => ({ ...current, submitting: false, error: apiMessage(apiError) }));
    }
  }

  function openCreateBook(card: FinancialCard) {
    clearMessages();
    setCycleForm(EMPTY_CYCLE_FORM);
    setBookForm({
      ...EMPTY_BOOK_FORM,
      cardId: card.id,
      creditLimit:
        card.type === 'credit' ? formatCanonicalMoneyInput('500000', 'CLP') : '',
    });
  }

  function openEditBook(book: CardCurrencyBook) {
    clearMessages();
    setCycleForm(EMPTY_CYCLE_FORM);
    setBookForm({
      cardId: book.card_id,
      bookId: book.id,
      currency: book.currency,
      creditLimit: book.credit_limit
        ? formatCanonicalMoneyInput(book.credit_limit, book.currency)
        : '',
      closingDay: book.closing_day ? String(book.closing_day) : '',
      dueDay: book.due_day ? String(book.due_day) : '',
      submitting: false,
      error: null,
    });
  }

  async function submitBook(event: React.FormEvent) {
    event.preventDefault();
    if (bookForm.cardId === null) return;
    const card = cards.find((item) => item.id === bookForm.cardId);
    if (!card) return;
    let formError: string | null = null;
    if (card.type === 'credit') {
      formError = validMoney(bookForm.creditLimit, bookForm.currency);
      const closing = Number.parseInt(bookForm.closingDay, 10);
      const due = Number.parseInt(bookForm.dueDay, 10);
      if (!formError && (closing < 1 || closing > 31 || due < 1 || due > 31)) {
        formError = 'El cierre y el límite de pago deben estar entre los días 1 y 31.';
      }
    }
    if (formError) {
      setBookForm((current) => ({ ...current, error: formError }));
      return;
    }
    const creditLimit =
      card.type === 'credit'
        ? canonicalMoney(bookForm.creditLimit, bookForm.currency).value!
        : null;
    const payload =
      card.type === 'credit'
        ? {
            credit_limit: creditLimit,
            closing_day: Number.parseInt(bookForm.closingDay, 10),
            due_day: Number.parseInt(bookForm.dueDay, 10),
          }
        : { credit_limit: null, closing_day: null, due_day: null };
    setBookForm((current) => ({ ...current, submitting: true, error: null }));
    try {
      if (bookForm.bookId === null) {
        await createCurrencyBook(token, card.id, { currency: bookForm.currency, ...payload });
        setSuccess(`Configuración ${bookForm.currency} creada.`);
      } else {
        await updateCurrencyBook(token, card.id, bookForm.bookId, payload);
        setSuccess(`Configuración ${bookForm.currency} actualizada.`);
      }
      setBookForm(EMPTY_BOOK_FORM);
      await reload(false);
    } catch (caught) {
      const apiError = caught as CardsApiError;
      if (apiError.status === 401) return logout();
      setBookForm((current) => ({ ...current, submitting: false, error: apiMessage(apiError) }));
    }
  }

  async function mutate(key: string, action: () => Promise<unknown>, message: string) {
    setBusyKey(key);
    clearMessages();
    try {
      await action();
      setSuccess(message);
      await reload(false);
    } catch (caught) {
      const apiError = caught as CardsApiError;
      if (apiError.status === 401) return logout();
      setError(apiMessage(apiError));
    } finally {
      setBusyKey(null);
    }
  }

  async function toggleCycles(cardId: number, bookId: number) {
    if (expandedBooks.has(bookId)) {
      setExpandedBooks((current) => {
        const next = new Set(current);
        next.delete(bookId);
        return next;
      });
      return;
    }
    setLoadingBookId(bookId);
    clearMessages();
    try {
      const cycles = await listAllBillingCycles(token, cardId, bookId);
      setCyclesByBook((current) => ({ ...current, [bookId]: cycles }));
      setExpandedBooks((current) => new Set(current).add(bookId));
    } catch (caught) {
      const apiError = caught as CardsApiError;
      if (apiError.status === 401) return logout();
      setError(apiMessage(apiError));
    } finally {
      setLoadingBookId(null);
    }
  }

  function openCycle(cardId: number, bookId: number, cycle: CardBillingCycle) {
    clearMessages();
    setCycleForm({
      cardId,
      bookId,
      cycleId: cycle.id,
      periodStart: cycle.period_start,
      closingOn: cycle.closing_on,
      dueOn: cycle.due_on,
      submitting: false,
      error: null,
    });
  }

  async function submitCycle(event: React.FormEvent) {
    event.preventDefault();
    if (cycleForm.cardId === null || cycleForm.bookId === null || cycleForm.cycleId === null) {
      return;
    }
    if (!cycleForm.periodStart || !cycleForm.closingOn || !cycleForm.dueOn) {
      setCycleForm((current) => ({ ...current, error: 'Completa las tres fechas.' }));
      return;
    }
    setCycleForm((current) => ({ ...current, submitting: true, error: null }));
    try {
      await updateBillingCycle(token, cycleForm.cardId, cycleForm.bookId, cycleForm.cycleId, {
        period_start: cycleForm.periodStart,
        closing_on: cycleForm.closingOn,
        due_on: cycleForm.dueOn,
      });
      const cycles = await listAllBillingCycles(token, cycleForm.cardId, cycleForm.bookId);
      setCyclesByBook((current) => ({ ...current, [cycleForm.bookId!]: cycles }));
      setCycleForm(EMPTY_CYCLE_FORM);
      setSuccess('Periodo de facturación actualizado.');
    } catch (caught) {
      const apiError = caught as CardsApiError;
      if (apiError.status === 401) return logout();
      setCycleForm((current) => ({ ...current, submitting: false, error: apiMessage(apiError) }));
    }
  }

  if (phase === 'loading') {
    return <PanelMessage text="Cargando tarjetas y periodos de facturación…" />;
  }
  if (phase === 'error') {
    return (
      <PanelMessage text={error ?? 'No pudimos cargar las tarjetas.'} error>
        <SmallButton primary onClick={() => void reload()}>
          Reintentar
        </SmallButton>
      </PanelMessage>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      {success && (
        <p
          role="status"
          className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm font-semibold text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/30 dark:text-emerald-300"
        >
          {success}
        </p>
      )}
      {error && (
        <p
          role="alert"
          className="rounded-lg border border-rose-300 bg-rose-50 px-3 py-2 text-sm font-semibold text-rose-700 dark:border-rose-800 dark:bg-rose-950/30 dark:text-rose-300"
        >
          {error}
        </p>
      )}

      {archiveTarget && (
        <Card
          className="border-amber-300 bg-amber-50 p-4 dark:border-amber-800 dark:bg-amber-950/25"
          role="alertdialog"
          aria-labelledby="archive-card-title"
        >
          <h3 id="archive-card-title" className="text-sm font-bold text-foreground">
            ¿Archivar {archiveTarget.alias}?
          </h3>
          <p className="mt-1 text-xs text-muted-foreground">
            Dejará de estar disponible para nuevas operaciones. Su configuración e historial se
            conservan y podrás restaurarla.
          </p>
          <div className="mt-3 flex gap-2">
            <SmallButton
              danger
              disabled={busyKey === `card-${archiveTarget.id}`}
              onClick={() => {
                const target = archiveTarget;
                setArchiveTarget(null);
                void mutate(
                  `card-${target.id}`,
                  () => archiveCard(token, target.id),
                  'Tarjeta archivada.',
                );
              }}
            >
              Confirmar archivo
            </SmallButton>
            <SmallButton onClick={() => setArchiveTarget(null)}>Cancelar</SmallButton>
          </div>
        </Card>
      )}

      {cardForm.mode !== 'closed' && (
        <CardForm
          form={cardForm}
          institutions={activeInstitutions}
          accounts={activeAccounts}
          aliasRef={aliasRef}
          onChange={setCardForm}
          onCancel={() => setCardForm(EMPTY_CARD_FORM)}
          onSubmit={submitCard}
        />
      )}

      <section aria-labelledby="cards-heading">
        {filteredInstitution ? (
          <div className="mb-4 flex items-center justify-between gap-3">
            <div>
              <p className="text-xs font-semibold text-muted-foreground">Tarjetas de</p>
              <h3 id="cards-heading" className="text-lg font-bold text-foreground">
                {filteredInstitution.alias || filteredInstitution.name}
              </h3>
            </div>
            <SmallButton onClick={onClearInstitutionFilter}>Ver todas</SmallButton>
          </div>
        ) : (
          <h3 id="cards-heading" className="sr-only">Mis tarjetas</h3>
        )}
        {activeInstitutions.length === 0 && (
          <p className="mb-4 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-300">
            Primero crea una institución activa para registrar una tarjeta.
          </p>
        )}
        {visibleCards.length === 0 ? (
          <div className="mt-4 rounded-lg border border-dashed p-8 text-center">
            <h4 className="text-sm font-bold text-foreground">
              {filteredInstitution
                ? 'Este banco aún no tiene tarjetas'
                : 'Aún no tienes tarjetas'}
            </h4>
            <p className="mt-1 text-xs text-muted-foreground">
              Registra débito, crédito o prepago sin ingresar datos sensibles.
            </p>
            {activeInstitutions.length > 0 && (
              <SmallButton primary onClick={openCreate} className="mt-4">
                Nueva tarjeta
              </SmallButton>
            )}
          </div>
        ) : (
          <div className="grid grid-cols-[repeat(auto-fill,minmax(290px,1fr))] items-start gap-4">
            {visibleCards.map((card) => (
              <CardItem
                key={card.id}
                card={card}
                institution={institutionById.get(card.institution_id) ?? null}
                linkedAccount={
                  card.linked_account_id ? (accountById.get(card.linked_account_id) ?? null) : null
                }
                books={booksByCard[card.id] ?? []}
                cyclesByBook={cyclesByBook}
                expandedBooks={expandedBooks}
                loadingBookId={loadingBookId}
                busyKey={busyKey}
                bookForm={bookForm}
                cycleForm={cycleForm}
                managed={managedCardId === card.id}
                onManage={() => toggleManagement(card.id)}
                onEdit={() => openEdit(card)}
                onArchive={() => setArchiveTarget(card)}
                onCreateBook={() => openCreateBook(card)}
                onEditBook={openEditBook}
                onCancelBook={() => setBookForm(EMPTY_BOOK_FORM)}
                onChangeBook={setBookForm}
                onSubmitBook={submitBook}
                onArchiveBook={(book) =>
                  void mutate(
                    `book-${book.id}`,
                    () => archiveCurrencyBook(token, card.id, book.id),
                    `Configuración ${book.currency} archivada.`,
                  )
                }
                onRestoreBook={(book) =>
                  void mutate(
                    `book-${book.id}`,
                    () => restoreCurrencyBook(token, card.id, book.id),
                    `Configuración ${book.currency} restaurada.`,
                  )
                }
                onToggleCycles={(book) => void toggleCycles(card.id, book.id)}
                onOpenCycle={(book, cycle) => openCycle(card.id, book.id, cycle)}
                onChangeCycle={setCycleForm}
                onCancelCycle={() => setCycleForm(EMPTY_CYCLE_FORM)}
                onSubmitCycle={submitCycle}
              />
            ))}
          </div>
        )}

        {managedCardId !== null &&
          visibleCards
            .filter((card) => card.id === managedCardId)
            .map((card) => (
              <CardManagement
                key={card.id}
                card={card}
                institution={institutionById.get(card.institution_id) ?? null}
                linkedAccount={
                  card.linked_account_id ? (accountById.get(card.linked_account_id) ?? null) : null
                }
                books={booksByCard[card.id] ?? []}
                cyclesByBook={cyclesByBook}
                expandedBooks={expandedBooks}
                loadingBookId={loadingBookId}
                busyKey={busyKey}
                bookForm={bookForm}
                cycleForm={cycleForm}
                managed
                onManage={() => toggleManagement(null)}
                onEdit={() => openEdit(card)}
                onArchive={() => {
                  setManagedCardId(null);
                  setArchiveTarget(card);
                }}
                onCreateBook={() => openCreateBook(card)}
                onEditBook={openEditBook}
                onCancelBook={() => setBookForm(EMPTY_BOOK_FORM)}
                onChangeBook={setBookForm}
                onSubmitBook={submitBook}
                onArchiveBook={(book) =>
                  void mutate(
                    `book-${book.id}`,
                    () => archiveCurrencyBook(token, card.id, book.id),
                    `Configuración ${book.currency} archivada.`,
                  )
                }
                onRestoreBook={(book) =>
                  void mutate(
                    `book-${book.id}`,
                    () => restoreCurrencyBook(token, card.id, book.id),
                    `Configuración ${book.currency} restaurada.`,
                  )
                }
                onToggleCycles={(book) => void toggleCycles(card.id, book.id)}
                onOpenCycle={(book, cycle) => openCycle(card.id, book.id, cycle)}
                onChangeCycle={setCycleForm}
                onCancelCycle={() => setCycleForm(EMPTY_CYCLE_FORM)}
                onSubmitCycle={submitCycle}
              />
            ))}
      </section>

      {visibleArchivedCards.length > 0 && (
        <Card className="p-4 opacity-85 lg:p-5">
          <h3 className="text-sm font-bold text-muted-foreground">Tarjetas archivadas</h3>
          <p className="mt-1 text-xs text-muted-foreground">
            Conservan su configuración e historial.
          </p>
          <div className="mt-3 flex flex-col gap-2">
            {visibleArchivedCards.map((card) => (
              <div
                key={card.id}
                className="flex items-center gap-3 rounded-lg border border-dashed p-3"
              >
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-bold text-muted-foreground line-through">
                    {card.alias}
                  </p>
                  <p className="text-xs text-muted-foreground">{TYPE_LABELS[card.type]}</p>
                </div>
                <SmallButton
                  disabled={restoringId === card.id}
                  onClick={() => {
                    setRestoringId(card.id);
                    void mutate(
                      `restore-${card.id}`,
                      () => restoreCard(token, card.id),
                      'Tarjeta restaurada.',
                    ).finally(() => setRestoringId(null));
                  }}
                >
                  {restoringId === card.id ? 'Restaurando…' : 'Restaurar'}
                </SmallButton>
              </div>
            ))}
          </div>
        </Card>
      )}
    </div>
  );
}

function CardForm({
  form,
  institutions,
  accounts,
  aliasRef,
  onChange,
  onCancel,
  onSubmit,
}: {
  form: CardFormState;
  institutions: FinancialInstitution[];
  accounts: FinancialAccount[];
  aliasRef: React.RefObject<HTMLInputElement | null>;
  onChange: React.Dispatch<React.SetStateAction<CardFormState>>;
  onCancel: () => void;
  onSubmit: (event: React.FormEvent) => void;
}) {
  const eligibleAccounts = accounts.filter(
    (item) =>
      (item.kind === 'checking' || item.kind === 'savings') &&
      String(item.institution_id) === form.institutionId,
  );
  return (
    <Card className="border-primary/30 p-4 shadow-sm lg:p-5">
      <div>
        <h3 className="text-base font-bold text-foreground">
          {form.mode === 'create' ? 'Nueva tarjeta' : 'Editar tarjeta'}
        </h3>
        <p className="mt-1 text-xs text-muted-foreground">
          Nunca solicitamos número completo, CVV, PIN ni credenciales bancarias.
        </p>
      </div>
      <form onSubmit={onSubmit} className="mt-4 grid gap-4 md:grid-cols-2">
        <FormField label="Alias" htmlFor="card-alias" required>
          <input
            ref={aliasRef}
            id="card-alias"
            value={form.alias}
            disabled={form.submitting}
            onChange={(event) =>
              onChange((current) => ({ ...current, alias: event.target.value, error: null }))
            }
            className={inputClass}
            placeholder="Ej: Visa principal"
          />
        </FormField>
        <FormField label="Tipo" htmlFor="card-type" required>
          <select
            id="card-type"
            value={form.type}
            disabled={form.submitting}
            onChange={(event) =>
              onChange((current) => ({
                ...current,
                type: event.target.value as FinancialCardType,
                linkedAccountId: '',
                error: null,
              }))
            }
            className={inputClass}
          >
            <option value="debit">Débito</option>
            <option value="credit">Crédito</option>
            <option value="prepaid">Prepago</option>
          </select>
          <p className="text-xs text-muted-foreground">
            {form.type === 'debit'
              ? 'Usa directamente una cuenta vinculada.'
              : form.type === 'credit'
                ? 'Usa un límite y periodos de facturación distintos por moneda.'
                : 'Mantiene saldo propio por moneda, sin periodo de facturación.'}
          </p>
        </FormField>
        <FormField label="Institución" htmlFor="card-institution" required>
          <select
            id="card-institution"
            value={form.institutionId}
            disabled={form.submitting}
            onChange={(event) =>
              onChange((current) => ({
                ...current,
                institutionId: event.target.value,
                linkedAccountId: '',
                error: null,
              }))
            }
            className={inputClass}
          >
            <option value="">Selecciona una institución</option>
            {institutions.map((item) => (
              <option key={item.id} value={item.id}>
                {item.alias || item.name}
              </option>
            ))}
          </select>
        </FormField>
        {form.type === 'debit' && (
          <FormField label="Cuenta vinculada" htmlFor="card-account" required>
            <select
              id="card-account"
              value={form.linkedAccountId}
              disabled={form.submitting}
              onChange={(event) =>
                onChange((current) => ({
                  ...current,
                  linkedAccountId: event.target.value,
                  error: null,
                }))
              }
              className={inputClass}
            >
              <option value="">Selecciona una cuenta</option>
              {eligibleAccounts.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name} · {item.currency}
                </option>
              ))}
            </select>
            {form.institutionId && eligibleAccounts.length === 0 && (
              <p className="text-xs text-amber-700 dark:text-amber-400">
                Esta institución no tiene cuentas corrientes o de ahorro activas.
              </p>
            )}
          </FormField>
        )}
        <FormField label="Marca de la tarjeta (opcional)" htmlFor="card-network">
          <div className="flex items-center gap-2">
            <input
              id="card-network"
              list="card-network-options"
              value={form.network}
              disabled={form.submitting}
              onChange={(event) =>
                onChange((current) => ({ ...current, network: event.target.value, error: null }))
              }
              className={`${inputClass} min-w-0 flex-1`}
              placeholder="Visa, Mastercard…"
            />
            {form.network.trim() && (
              <span className="flex h-10 min-w-20 items-center justify-center rounded-lg border bg-slate-900 px-3 text-white shadow-sm">
                <CardBrandMark network={form.network} />
              </span>
            )}
          </div>
          <datalist id="card-network-options">
            <option value="Visa" />
            <option value="Mastercard" />
            <option value="American Express" />
            <option value="Diners Club" />
          </datalist>
          <p className="text-xs text-muted-foreground">
            Al escribir una marca conocida verás su identificación visual. No necesitamos el número
            completo para reconocerla.
          </p>
        </FormField>
        <FormField label="Últimos cuatro opcionales" htmlFor="card-last-four">
          <input
            id="card-last-four"
            inputMode="numeric"
            maxLength={4}
            value={form.lastFour}
            disabled={form.submitting}
            onChange={(event) =>
              onChange((current) => ({
                ...current,
                lastFour: event.target.value.replace(/\D/g, ''),
                error: null,
              }))
            }
            className={inputClass}
            placeholder="4242"
          />
        </FormField>
        <FormField label="Mes de vencimiento" htmlFor="card-exp-month">
          <input
            id="card-exp-month"
            inputMode="numeric"
            value={form.expirationMonth}
            disabled={form.submitting}
            onChange={(event) =>
              onChange((current) => ({
                ...current,
                expirationMonth: event.target.value.replace(/\D/g, ''),
                error: null,
              }))
            }
            className={inputClass}
            placeholder="12"
          />
        </FormField>
        <FormField label="Año de vencimiento" htmlFor="card-exp-year">
          <input
            id="card-exp-year"
            inputMode="numeric"
            value={form.expirationYear}
            disabled={form.submitting}
            onChange={(event) =>
              onChange((current) => ({
                ...current,
                expirationYear: event.target.value.replace(/\D/g, ''),
                error: null,
              }))
            }
            className={inputClass}
            placeholder="2030"
          />
        </FormField>
        {form.error && (
          <p role="alert" className="text-xs font-semibold text-destructive md:col-span-2">
            {form.error}
          </p>
        )}
        <div className="flex gap-2 border-t pt-4 md:col-span-2">
          <SmallButton primary type="submit" disabled={form.submitting}>
            {form.submitting ? 'Guardando…' : 'Guardar tarjeta'}
          </SmallButton>
          <SmallButton type="button" disabled={form.submitting} onClick={onCancel}>
            Cancelar
          </SmallButton>
        </div>
      </form>
    </Card>
  );
}

type CardItemProps = {
  card: FinancialCard;
  institution: FinancialInstitution | null;
  linkedAccount: FinancialAccount | null;
  books: CardCurrencyBook[];
  cyclesByBook: Record<number, CardBillingCycle[]>;
  expandedBooks: Set<number>;
  loadingBookId: number | null;
  busyKey: string | null;
  bookForm: BookFormState;
  cycleForm: CycleFormState;
  managed: boolean;
  onManage: () => void;
  onEdit: () => void;
  onArchive: () => void;
  onCreateBook: () => void;
  onEditBook: (book: CardCurrencyBook) => void;
  onCancelBook: () => void;
  onChangeBook: React.Dispatch<React.SetStateAction<BookFormState>>;
  onSubmitBook: (event: React.FormEvent) => void;
  onArchiveBook: (book: CardCurrencyBook) => void;
  onRestoreBook: (book: CardCurrencyBook) => void;
  onToggleCycles: (book: CardCurrencyBook) => void;
  onOpenCycle: (book: CardCurrencyBook, cycle: CardBillingCycle) => void;
  onChangeCycle: React.Dispatch<React.SetStateAction<CycleFormState>>;
  onCancelCycle: () => void;
  onSubmitCycle: (event: React.FormEvent) => void;
};

function CardItem(props: CardItemProps) {
  const activeBooks = props.books.filter((item) => item.archived_at === null);
  const currencies =
    props.card.type === 'debit'
      ? props.linkedAccount?.currency
      : activeBooks.map((book) => book.currency).join(' · ');
  return (
    <article
      className={`self-start rounded-2xl border bg-card p-3 ${props.managed ? 'border-primary/60 ring-2 ring-primary/10' : 'border-border/80'}`}
    >
      <div
        className={`relative flex min-h-44 flex-col justify-between overflow-hidden rounded-xl bg-gradient-to-br p-4 text-white ${cardSurface(props.card.type)}`}
      >
        <span
          className="absolute -right-10 -top-12 h-36 w-36 rounded-full bg-white/10"
          aria-hidden="true"
        />
        <span
          className="absolute -bottom-16 -left-8 h-32 w-32 rounded-full bg-black/10"
          aria-hidden="true"
        />
        <div className="relative flex items-start justify-between gap-3">
          <span className="rounded-full border border-white/20 bg-white/10 px-2.5 py-1 text-[10px] font-bold uppercase tracking-wide backdrop-blur-sm">
            {TYPE_LABELS[props.card.type]}
            {currencies ? ` · ${currencies}` : ''}
          </span>
          <CardBrandMark network={props.card.network} />
        </div>
        <div className="relative my-5">
          <p className="text-xs font-medium text-white/70">{props.card.alias}</p>
          <p className="mt-1 font-mono text-lg font-semibold tracking-[0.18em]">
            •••• {props.card.last_four || '••••'}
          </p>
        </div>
        <div className="relative flex items-end justify-between gap-3">
          <div className="min-w-0">
            <p className="text-[9px] font-bold uppercase tracking-widest text-white/60">Emisor</p>
            <p className="truncate text-xs font-semibold">
              {props.institution?.alias || props.institution?.name || 'Institución'}
            </p>
          </div>
          {props.card.expiration_month && (
            <div className="shrink-0 text-right">
              <p className="text-[9px] font-bold uppercase tracking-widest text-white/60">Vence</p>
              <p className="text-xs font-semibold">
                {String(props.card.expiration_month).padStart(2, '0')}/
                {String(props.card.expiration_year).slice(-2)}
              </p>
            </div>
          )}
        </div>
      </div>
      {props.card.type === 'debit' && (
        <div className="mt-3 flex min-h-16 items-center justify-between gap-3 px-1 text-xs">
          <span className="text-muted-foreground">Descuenta de</span>
          <span className="truncate font-bold text-foreground">
            {props.linkedAccount?.name ?? 'No disponible'}
          </span>
        </div>
      )}
      {props.card.type !== 'debit' && (
        <div className="mt-3 flex min-h-16 flex-col justify-center gap-2 px-1 text-xs">
          {activeBooks.length === 0 ? (
            <span className="text-xs text-muted-foreground">Sin monedas configuradas</span>
          ) : (
            activeBooks.map((book) => (
              <div key={book.id} className="flex items-center justify-between gap-3">
                <span className="text-muted-foreground">Cupo {book.currency}</span>
                <span className="font-bold text-foreground tabular-nums">
                  {book.credit_limit
                    ? `${formatAmount(book.credit_limit)} ${book.currency}`
                    : 'Sin cupo registrado'}
                </span>
              </div>
            ))
          )}
        </div>
      )}
      <div className="mt-3 flex items-center justify-between border-t pt-3">
        <SmallButton primary={props.managed} onClick={props.onManage} className="h-9">
          {props.managed ? 'Cerrar administración' : 'Administrar'}
        </SmallButton>
        <CardActionMenu onEdit={props.onEdit} onArchive={props.onArchive} />
      </div>
    </article>
  );
}

function CardManagement(props: CardItemProps) {
  const activeBooks = props.books.filter((item) => item.archived_at === null);
  const archivedBooks = props.books.filter((item) => item.archived_at !== null);
  return (
    <section className="mt-6 rounded-2xl border border-border/70 bg-card p-4 shadow-sm lg:p-5">
      <div className="flex flex-col gap-3 border-b pb-4 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <p className="text-[11px] font-bold uppercase tracking-wider text-primary">
            Administrar tarjeta
          </p>
          <h4 className="mt-1 text-lg font-bold text-foreground">{props.card.alias}</h4>
          <p className="text-xs text-muted-foreground">
            {props.institution?.alias || props.institution?.name || 'Institución'} ·{' '}
            {TYPE_LABELS[props.card.type]}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <SmallButton onClick={props.onEdit}>Editar tarjeta</SmallButton>
          <SmallButton danger onClick={props.onArchive}>
            Archivar tarjeta
          </SmallButton>
          <SmallButton onClick={props.onManage}>Cerrar</SmallButton>
        </div>
      </div>

      {props.card.type === 'debit' ? (
        <div className="mt-4 flex items-center justify-between gap-4 rounded-xl bg-muted/35 p-4">
          <div>
            <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
              Cuenta vinculada
            </p>
            <p className="mt-1 text-sm font-bold text-foreground">
              {props.linkedAccount?.name ?? 'Cuenta no disponible'}
            </p>
          </div>
          <p className="max-w-sm text-right text-xs text-muted-foreground">
            Las compras se descuentan directamente de esta cuenta.
          </p>
        </div>
      ) : (
        <div className="mt-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h5 className="text-sm font-bold text-foreground">Monedas y facturación</h5>
              <p className="text-xs text-muted-foreground">
                Define límites y fechas solo para las monedas que utiliza esta tarjeta.
              </p>
            </div>
            <SmallButton primary onClick={props.onCreateBook}>
              Agregar moneda
            </SmallButton>
          </div>
          {props.bookForm.cardId === props.card.id && (
            <BookForm
              card={props.card}
              form={props.bookForm}
              onChange={props.onChangeBook}
              onCancel={props.onCancelBook}
              onSubmit={props.onSubmitBook}
            />
          )}
          {activeBooks.length === 0 ? (
            <p className="mt-4 rounded-xl border border-dashed p-5 text-center text-xs text-muted-foreground">
              Aún no hay monedas configuradas.
            </p>
          ) : (
            <div className="mt-4 grid gap-3 lg:grid-cols-2">
              {activeBooks.map((book) => (
                <BookItem key={book.id} {...props} book={book} />
              ))}
            </div>
          )}
          {archivedBooks.length > 0 && (
            <div className="mt-4 border-t border-dashed pt-4">
              <p className="text-[11px] font-bold uppercase tracking-wide text-muted-foreground">
                Monedas archivadas
              </p>
              <div className="mt-2 flex flex-wrap gap-2">
                {archivedBooks.map((book) => (
                  <div
                    key={book.id}
                    className="flex items-center gap-3 rounded-lg border border-dashed px-3 py-2 text-xs text-muted-foreground"
                  >
                    <span>{book.currency}</span>
                    <SmallButton
                      disabled={props.busyKey === `book-${book.id}`}
                      onClick={() => props.onRestoreBook(book)}
                    >
                      Restaurar
                    </SmallButton>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

function BookItem(props: CardItemProps & { book: CardCurrencyBook }) {
  const { book } = props;
  const cycles = props.cyclesByBook[book.id] ?? [];
  return (
    <div className="rounded-xl bg-muted/35 p-3.5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <p className="text-sm font-bold text-foreground">{book.currency}</p>
          {book.book_type === 'credit' ? (
            <p className="flex items-center gap-1 text-xs text-muted-foreground">
              Límite {formatAmount(book.credit_limit ?? '0')} {book.currency}
              <Help
                id={`limit-${book.id}`}
                label="¿Qué es el límite de crédito?"
                text="Monto máximo autorizado para esta tarjeta y moneda."
              />
            </p>
          ) : (
            <p className="text-xs text-muted-foreground">Saldo derivado de movimientos</p>
          )}
        </div>
        <div className="flex flex-wrap gap-1.5">
          <SmallButton onClick={() => props.onEditBook(book)}>Editar moneda</SmallButton>
          <SmallButton
            danger
            disabled={props.busyKey === `book-${book.id}`}
            onClick={() => props.onArchiveBook(book)}
          >
            Archivar moneda
          </SmallButton>
        </div>
      </div>
      {book.book_type === 'credit' && (
        <>
          <dl className="mt-3 grid gap-3 rounded-lg border border-border/60 bg-background/50 p-3 text-xs sm:grid-cols-2">
            <div className="border-l-2 border-primary/40 pl-2.5">
              <dt className="flex items-center gap-1 text-muted-foreground">
                Día de cierre{' '}
                <Help
                  id={`closing-${book.id}`}
                  label="¿Qué es el cierre?"
                  text="Último día en que una compra entra al periodo de facturación actual."
                />
              </dt>
              <dd className="mt-0.5 font-bold text-foreground">Día {book.closing_day}</dd>
            </div>
            <div className="border-l-2 border-primary/40 pl-2.5">
              <dt className="flex items-center gap-1 text-muted-foreground">
                Día límite de pago{' '}
                <Help
                  id={`due-${book.id}`}
                  label="¿Qué es la fecha límite de pago?"
                  text="Día previsto para pagar el periodo ya facturado."
                />
              </dt>
              <dd className="mt-0.5 font-bold text-foreground">Día {book.due_day}</dd>
            </div>
          </dl>
          <SmallButton
            className="mt-3"
            disabled={props.loadingBookId === book.id}
            onClick={() => props.onToggleCycles(book)}
          >
            {props.loadingBookId === book.id
              ? 'Cargando…'
              : props.expandedBooks.has(book.id)
                ? 'Ocultar periodos'
                : 'Ver periodos'}
          </SmallButton>
          {props.expandedBooks.has(book.id) && (
            <Cycles
              cardId={props.card.id}
              book={book}
              cycles={cycles}
              form={props.cycleForm}
              onOpen={props.onOpenCycle}
              onChange={props.onChangeCycle}
              onCancel={props.onCancelCycle}
              onSubmit={props.onSubmitCycle}
            />
          )}
        </>
      )}
    </div>
  );
}

function BookForm({
  card,
  form,
  onChange,
  onCancel,
  onSubmit,
}: {
  card: FinancialCard;
  form: BookFormState;
  onChange: React.Dispatch<React.SetStateAction<BookFormState>>;
  onCancel: () => void;
  onSubmit: (event: React.FormEvent) => void;
}) {
  return (
    <form
      onSubmit={onSubmit}
      className="mt-3 grid gap-3 rounded-lg border border-primary/25 bg-background p-3 sm:grid-cols-2"
    >
      <FormField label="Moneda" htmlFor={`book-currency-${card.id}`} required>
        <select
          id={`book-currency-${card.id}`}
          value={form.currency}
          disabled={form.submitting || form.bookId !== null}
          onChange={(event) =>
            onChange((current) => ({
              ...current,
              currency: event.target.value as CurrencyCode,
              creditLimit: reformatMoneyInput(
                current.creditLimit,
                current.currency,
                event.target.value as CurrencyCode,
              ),
              error: null,
            }))
          }
          className={inputClass}
        >
          {CURRENCIES.map((currency) => (
            <option key={currency}>{currency}</option>
          ))}
        </select>
      </FormField>
      {card.type === 'credit' && (
        <>
          <FormField label="Límite de crédito" htmlFor={`book-limit-${card.id}`} required>
            <input
              id={`book-limit-${card.id}`}
              inputMode="decimal"
              value={form.creditLimit}
              disabled={form.submitting}
              onChange={(event) =>
                onChange((current) => ({
                  ...current,
                  creditLimit: formatMoneyInput(event.target.value, current.currency),
                  error: null,
                }))
              }
              onBlur={() =>
                onChange((current) => ({
                  ...current,
                  creditLimit: normalizeMoneyInput(current.creditLimit, current.currency),
                }))
              }
              className={inputClass}
              placeholder={form.currency === 'CLP' ? '500.000' : '2.500,00'}
            />
          </FormField>
          <FormField label="Día de cierre" htmlFor={`book-closing-${card.id}`} required>
            <input
              id={`book-closing-${card.id}`}
              inputMode="numeric"
              value={form.closingDay}
              disabled={form.submitting}
              onChange={(event) =>
                onChange((current) => ({
                  ...current,
                  closingDay: event.target.value.replace(/\D/g, ''),
                  error: null,
                }))
              }
              className={inputClass}
            />
          </FormField>
          <FormField label="Día límite de pago" htmlFor={`book-due-${card.id}`} required>
            <input
              id={`book-due-${card.id}`}
              inputMode="numeric"
              value={form.dueDay}
              disabled={form.submitting}
              onChange={(event) =>
                onChange((current) => ({
                  ...current,
                  dueDay: event.target.value.replace(/\D/g, ''),
                  error: null,
                }))
              }
              className={inputClass}
            />
          </FormField>
        </>
      )}
      {card.type === 'prepaid' && (
        <p className="text-xs text-muted-foreground sm:col-span-2">
          Prepago no usa límite de crédito ni periodo de facturación. Su saldo vendrá de los
          movimientos registrados.
        </p>
      )}
      {form.error && (
        <p role="alert" className="text-xs font-semibold text-destructive sm:col-span-2">
          {form.error}
        </p>
      )}
      <div className="flex gap-2 sm:col-span-2">
        <SmallButton primary type="submit" disabled={form.submitting}>
          {form.submitting
            ? 'Guardando…'
            : form.bookId
              ? 'Guardar configuración'
              : 'Agregar moneda'}
        </SmallButton>
        <SmallButton type="button" disabled={form.submitting} onClick={onCancel}>
          Cancelar
        </SmallButton>
      </div>
    </form>
  );
}

function Cycles({
  cardId,
  book,
  cycles,
  form,
  onOpen,
  onChange,
  onCancel,
  onSubmit,
}: {
  cardId: number;
  book: CardCurrencyBook;
  cycles: CardBillingCycle[];
  form: CycleFormState;
  onOpen: (book: CardCurrencyBook, cycle: CardBillingCycle) => void;
  onChange: React.Dispatch<React.SetStateAction<CycleFormState>>;
  onCancel: () => void;
  onSubmit: (event: React.FormEvent) => void;
}) {
  const firstOpenCycleId = [...cycles].reverse().find((cycle) => cycle.status === 'open')?.id;
  return (
    <div className="mt-3 border-t pt-3">
      <p className="mb-2 text-[11px] font-bold uppercase tracking-wide text-muted-foreground">
        Periodos de facturación
      </p>
      {cycles.length === 0 ? (
        <p className="text-xs text-muted-foreground">No hay periodos de facturación disponibles.</p>
      ) : (
        cycles.map((cycle) => (
          <div key={cycle.id} className="mb-2 rounded-lg border bg-background p-3">
            <div className="flex items-start justify-between gap-2">
              <div>
                <p className="text-xs font-bold text-foreground">
                  {formatDate(cycle.period_start)} → {formatDate(cycle.period_end)}
                </p>
                <p className="mt-1 text-[11px] text-muted-foreground">
                  Cierre {formatDate(cycle.closing_on)} · Pago hasta {formatDate(cycle.due_on)}
                </p>
              </div>
              <span
                className={`rounded-md px-2 py-1 text-[10px] font-bold ${cycle.status === 'paid' ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300' : cycle.status === 'closed' ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300' : 'bg-sky-100 text-sky-700 dark:bg-sky-950/50 dark:text-sky-300'}`}
              >
                {cycle.status === 'open'
                  ? 'En curso'
                  : cycle.status === 'closed'
                    ? 'Cerrado'
                    : 'Pagado'}
              </span>
            </div>
            {cycle.id === firstOpenCycleId && (
              <SmallButton className="mt-2" onClick={() => onOpen(book, cycle)}>
                Ajustar fechas
              </SmallButton>
            )}
            {form.cardId === cardId && form.bookId === book.id && form.cycleId === cycle.id && (
              <form onSubmit={onSubmit} className="mt-3 grid gap-2 border-t pt-3 sm:grid-cols-3">
                <FormField label="Inicio del periodo" htmlFor={`cycle-start-${cycle.id}`}>
                  <input
                    id={`cycle-start-${cycle.id}`}
                    type="date"
                    value={form.periodStart}
                    disabled={form.submitting}
                    onChange={(event) =>
                      onChange((current) => ({
                        ...current,
                        periodStart: event.target.value,
                        error: null,
                      }))
                    }
                    className={inputClass}
                  />
                </FormField>
                <FormField label="Fecha de cierre" htmlFor={`cycle-close-${cycle.id}`}>
                  <input
                    id={`cycle-close-${cycle.id}`}
                    type="date"
                    value={form.closingOn}
                    disabled={form.submitting}
                    onChange={(event) =>
                      onChange((current) => ({
                        ...current,
                        closingOn: event.target.value,
                        error: null,
                      }))
                    }
                    className={inputClass}
                  />
                </FormField>
                <FormField label="Fecha límite de pago" htmlFor={`cycle-due-${cycle.id}`}>
                  <input
                    id={`cycle-due-${cycle.id}`}
                    type="date"
                    value={form.dueOn}
                    disabled={form.submitting}
                    onChange={(event) =>
                      onChange((current) => ({
                        ...current,
                        dueOn: event.target.value,
                        error: null,
                      }))
                    }
                    className={inputClass}
                  />
                </FormField>
                {form.error && (
                  <p role="alert" className="text-xs font-semibold text-destructive sm:col-span-3">
                    {form.error}
                  </p>
                )}
                <div className="flex gap-2 sm:col-span-3">
                  <SmallButton primary type="submit" disabled={form.submitting}>
                    Guardar fechas
                  </SmallButton>
                  <SmallButton type="button" onClick={onCancel}>
                    Cancelar
                  </SmallButton>
                </div>
              </form>
            )}
          </div>
        ))
      )}
    </div>
  );
}

function Help({ id, label, text }: { id: string; label: string; text: string }) {
  const [open, setOpen] = useState(false);
  return (
    <span
      className="relative inline-flex"
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
    >
      <button
        type="button"
        aria-label={label}
        aria-controls={id}
        aria-expanded={open}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onClick={() => setOpen(true)}
        className="inline-flex h-4 w-4 items-center justify-center rounded-full border border-muted-foreground/40 text-[10px] font-bold text-muted-foreground hover:border-primary hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        ?
      </button>
      <span
        id={id}
        role="tooltip"
        className={`pointer-events-none absolute bottom-full left-0 z-40 mb-2 w-64 rounded-lg border bg-popover px-3 py-2 text-left text-xs font-normal leading-relaxed text-popover-foreground shadow-md ${open ? 'visible opacity-100' : 'invisible opacity-0'}`}
      >
        {text}
      </span>
    </span>
  );
}

function FormField({
  label,
  htmlFor,
  required = false,
  children,
}: {
  label: string;
  htmlFor: string;
  required?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={htmlFor} className="text-xs font-bold text-foreground">
        {label} {required && <span aria-hidden="true">*</span>}
      </label>
      {children}
    </div>
  );
}

function PanelMessage({
  text,
  error = false,
  children,
}: {
  text: string;
  error?: boolean;
  children?: React.ReactNode;
}) {
  return (
    <Card className="flex min-h-48 flex-col items-center justify-center gap-3 p-6 text-center">
      <p
        role={error ? 'alert' : 'status'}
        className={`text-sm ${error ? 'text-destructive' : 'text-muted-foreground'}`}
      >
        {text}
      </p>
      {children}
    </Card>
  );
}

function SmallButton({
  primary = false,
  danger = false,
  className = '',
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { primary?: boolean; danger?: boolean }) {
  const tone = primary
    ? 'border-primary bg-primary text-primary-foreground hover:bg-primary/90'
    : danger
      ? 'border-rose-300 bg-transparent text-rose-700 hover:bg-rose-50 dark:border-rose-700 dark:bg-rose-950/30 dark:text-rose-300 dark:hover:bg-rose-950/60'
      : 'border-border bg-background text-foreground hover:bg-muted';
  return (
    <button
      className={`inline-flex h-8 items-center justify-center rounded-lg border px-3 text-xs font-bold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50 ${tone} ${className}`}
      {...props}
    />
  );
}

function CardActionMenu({ onEdit, onArchive }: { onEdit: () => void; onArchive: () => void }) {
  const detailsRef = useRef<HTMLDetailsElement>(null);
  function select(action: () => void) {
    if (detailsRef.current) detailsRef.current.open = false;
    action();
  }
  return (
    <details ref={detailsRef} className="relative">
      <summary
        aria-label="Más acciones"
        aria-haspopup="menu"
        className="grid h-8 w-8 cursor-pointer list-none place-items-center rounded-lg text-lg font-bold leading-none text-muted-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        ···
      </summary>
      <div
        role="menu"
        className="absolute bottom-full right-0 z-50 mb-1 w-36 rounded-xl border bg-popover p-1.5 text-popover-foreground shadow-lg"
      >
        <button
          type="button"
          role="menuitem"
          onClick={() => select(onEdit)}
          className="block w-full rounded-lg px-3 py-2 text-left text-sm font-semibold hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          Editar
        </button>
        <button
          type="button"
          role="menuitem"
          onClick={() => select(onArchive)}
          className="block w-full rounded-lg px-3 py-2 text-left text-sm font-semibold text-destructive hover:bg-destructive/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          Archivar
        </button>
      </div>
    </details>
  );
}

function CardBrandMark({ network }: { network: string | null }) {
  const brand = cardBrand(network);
  if (brand === 'visa') {
    return (
      <span
        role="img"
        aria-label="Visa"
        className="text-lg font-black italic leading-none tracking-tighter text-white"
      >
        VISA
      </span>
    );
  }
  if (brand === 'mastercard') {
    return (
      <span role="img" aria-label="Mastercard" className="relative block h-7 w-11">
        <span className="absolute left-0 top-0 h-7 w-7 rounded-full bg-red-500" />
        <span className="absolute right-0 top-0 h-7 w-7 rounded-full bg-amber-400/95 mix-blend-screen" />
      </span>
    );
  }
  if (brand === 'amex') {
    return (
      <span
        role="img"
        aria-label="American Express"
        className="rounded border border-white/70 px-1.5 py-1 text-center text-[8px] font-black leading-[0.8rem] tracking-tight text-white"
      >
        AMERICAN
        <br />
        EXPRESS
      </span>
    );
  }
  return (
    <span className="max-w-24 truncate text-[10px] font-black uppercase tracking-wider text-white">
      {network?.trim() || 'Finance Ready'}
    </span>
  );
}

const inputClass =
  'h-10 rounded-lg border bg-background px-3 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-ring disabled:cursor-not-allowed disabled:opacity-50';
