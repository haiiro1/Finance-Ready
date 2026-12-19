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
import { DialogShell } from '../shell/DialogShell';
import {
  canonicalMoney,
  formatCanonicalMoneyInput,
  formatMoney,
  formatMoneyInput,
  normalizeMoneyInput,
  reformatMoneyInput,
} from '../transactions/money';
import { CardPaymentDialog } from './CardPaymentDialog';
import {
  formatShortDate,
  isPositiveAmount,
  loadBookReading,
  percentOf,
  subtractAmounts,
  type BookReading,
} from './cardReadings';
import { useFinancialToday } from '../settings/financialToday';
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
  onDataChange?: (cards: FinancialCard[], booksByCard: Record<number, CardCurrencyBook[]>) => void;
  /** Currency from the Dashboard due link (?pagar=CLP). */
  payCurrency?: string | null;
  onPayRequestHandled?: () => void;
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

// Stable empty list so the payment dialog does not refetch on every parent render.
const NO_CYCLES: CardBillingCycle[] = [];

const CURRENCY_NAMES: Record<CurrencyCode, string> = {
  CLP: 'En pesos',
  USD: 'En dólares',
  EUR: 'En euros',
};

type CardBrand = 'visa' | 'mastercard' | 'amex' | 'other';

function cardBrand(network: string | null | undefined): CardBrand {
  const normalized = (network ?? '').toLowerCase().replace(/[\s-]/g, '');
  if (normalized === 'visa') return 'visa';
  if (normalized === 'mastercard' || normalized === 'master') return 'mastercard';
  if (normalized === 'americanexpress' || normalized === 'amex') return 'amex';
  return 'other';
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

function formatDate(value: string): string {
  const [year, month, day] = value.split('-');
  return `${day}-${month}-${year}`;
}

function creditBookError(form: BookFormState): string | null {
  const moneyError = validMoney(form.creditLimit, form.currency);
  if (moneyError) return moneyError;
  const closing = Number.parseInt(form.closingDay, 10);
  const due = Number.parseInt(form.dueDay, 10);
  const validDay = (day: number) => Number.isInteger(day) && day >= 1 && day <= 31;
  return validDay(closing) && validDay(due)
    ? null
    : 'El cierre y el límite de pago deben estar entre los días 1 y 31.';
}

function creditBookPayload(form: BookFormState) {
  return {
    credit_limit: canonicalMoney(form.creditLimit, form.currency).value!,
    closing_day: Number.parseInt(form.closingDay, 10),
    due_day: Number.parseInt(form.dueDay, 10),
  };
}

export function CardsPanel({
  token,
  logout,
  institutions,
  accounts,
  createRequestId = 0,
  onDataChange,
  payCurrency = null,
  onPayRequestHandled,
}: Props) {
  const today = useFinancialToday(token);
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
  const [readings, setReadings] = useState<Record<number, BookReading | 'error'>>({});
  const [payTarget, setPayTarget] = useState<{
    card: FinancialCard;
    book: CardCurrencyBook;
  } | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const aliasRef = useRef<HTMLInputElement>(null);
  const handledCreateRequestId = useRef(0);
  const creditSectionRef = useRef<HTMLElement>(null);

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

  // Every reload replaces booksByCard, so debt and billed amounts refresh after each mutation.
  useEffect(() => {
    let cancelled = false;
    const creditBooks = cards
      .filter((card) => card.archived_at === null && card.type === 'credit')
      .flatMap((card) =>
        (booksByCard[card.id] ?? [])
          .filter((book) => book.archived_at === null && book.book_type === 'credit')
          .map((book) => ({ card, book })),
      );
    for (const { card, book } of creditBooks) {
      loadBookReading(token, card.id, book)
        .then((reading) => {
          if (!cancelled) setReadings((current) => ({ ...current, [book.id]: reading }));
        })
        .catch((caught: CardsApiError) => {
          if (cancelled) return;
          if (caught.status === 401) return logout();
          setReadings((current) => ({ ...current, [book.id]: 'error' }));
        });
    }
    return () => {
      cancelled = true;
    };
  }, [token, logout, cards, booksByCard]);

  const retryReading = (card: FinancialCard, book: CardCurrencyBook) => {
    setReadings((current) => {
      const next = { ...current };
      delete next[book.id];
      return next;
    });
    loadBookReading(token, card.id, book)
      .then((reading) => setReadings((current) => ({ ...current, [book.id]: reading })))
      .catch((caught: CardsApiError) => {
        if (caught.status === 401) return logout();
        setReadings((current) => ({ ...current, [book.id]: 'error' }));
      });
  };

  // Dashboard due link: the summary groups by currency, so a single billed card opens its payment
  // and anything else points at the credit cards section.
  const payRequest = (() => {
    if (!payCurrency || phase !== 'loaded') return null;
    const books = activeCards
      .filter((card) => card.type === 'credit')
      .flatMap((card) =>
        (booksByCard[card.id] ?? [])
          .filter(
            (book) =>
              book.archived_at === null &&
              book.book_type === 'credit' &&
              book.currency === payCurrency,
          )
          .map((book) => ({ card, book })),
      );
    if (books.some(({ book }) => readings[book.id] === undefined)) return null;
    const billed = books.filter(({ book }) => {
      const reading = readings[book.id];
      return reading !== 'error' && reading?.billed;
    });
    return billed.length === 1 ? billed[0] : 'section';
  })();
  useEffect(() => {
    if (payRequest !== 'section') return;
    creditSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    creditSectionRef.current?.focus({ preventScroll: true });
    onPayRequestHandled?.();
  }, [payRequest, onPayRequestHandled]);
  const activePay = payTarget ?? (payRequest === 'section' ? null : payRequest);
  const closePay = () => {
    setPayTarget(null);
    if (payRequest) onPayRequestHandled?.();
  };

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
      institutionId: activeInstitutions[0] ? String(activeInstitutions[0].id) : '',
    });
  }

  function openEdit(card: FinancialCard) {
    clearMessages();
    setManagedCardId(null);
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
    // A new credit card is saved with its first credit limit so it can show debt right away.
    const withFirstBook = cardForm.mode === 'create' && cardForm.type === 'credit';
    if (!formError && withFirstBook) formError = creditBookError(bookForm);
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
        const created = await createCard(token, payload);
        setSuccess('Tarjeta creada correctamente.');
        if (withFirstBook) {
          try {
            await createCurrencyBook(token, created.id, {
              currency: bookForm.currency,
              ...creditBookPayload(bookForm),
            });
            setBookForm(EMPTY_BOOK_FORM);
            setSuccess('Tarjeta y cupo creados correctamente.');
          } catch (caught) {
            const bookError = caught as CardsApiError;
            if (bookError.status === 401) return logout();
            // The card exists; keep the typed limit and finish it from the management dialog.
            setBookForm((current) => ({
              ...current,
              cardId: created.id,
              submitting: false,
              error: `La tarjeta se creó, pero el cupo no: ${apiMessage(bookError)}`,
            }));
            setManagedCardId(created.id);
            setSuccess('Tarjeta creada. Falta configurar su cupo.');
          }
        }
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
      creditLimit: card.type === 'credit' ? formatCanonicalMoneyInput('500000', 'CLP') : '',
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
    const formError = card.type === 'credit' ? creditBookError(bookForm) : null;
    if (formError) {
      setBookForm((current) => ({ ...current, error: formError }));
      return;
    }
    const payload =
      card.type === 'credit'
        ? creditBookPayload(bookForm)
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

  const creditCards = activeCards.filter((item) => item.type === 'credit');
  const otherCards = activeCards.filter((item) => item.type !== 'credit');
  const managedCard = activeCards.find((item) => item.id === managedCardId) ?? null;
  const institutionLabel = (card: FinancialCard) => {
    const institution = institutionById.get(card.institution_id);
    return institution?.alias || institution?.name || 'Emisor';
  };
  const managementProps = (card: FinancialCard): CardItemProps => ({
    card,
    institution: institutionById.get(card.institution_id) ?? null,
    linkedAccount: card.linked_account_id
      ? (accountById.get(card.linked_account_id) ?? null)
      : null,
    books: booksByCard[card.id] ?? [],
    cyclesByBook,
    expandedBooks,
    loadingBookId,
    busyKey,
    bookForm,
    cycleForm,
    onEdit: () => openEdit(card),
    onArchive: () => {
      setManagedCardId(null);
      setArchiveTarget(card);
    },
    onCreateBook: () => openCreateBook(card),
    onEditBook: openEditBook,
    onCancelBook: () => setBookForm(EMPTY_BOOK_FORM),
    onChangeBook: setBookForm,
    onSubmitBook: submitBook,
    onArchiveBook: (book) =>
      void mutate(
        `book-${book.id}`,
        () => archiveCurrencyBook(token, card.id, book.id),
        `Configuración ${book.currency} archivada.`,
      ),
    onRestoreBook: (book) =>
      void mutate(
        `book-${book.id}`,
        () => restoreCurrencyBook(token, card.id, book.id),
        `Configuración ${book.currency} restaurada.`,
      ),
    onToggleCycles: (book) => void toggleCycles(card.id, book.id),
    onOpenCycle: (book, cycle) => openCycle(card.id, book.id, cycle),
    onChangeCycle: setCycleForm,
    onCancelCycle: () => setCycleForm(EMPTY_CYCLE_FORM),
    onSubmitCycle: submitCycle,
    onPayBook: (book) => {
      setManagedCardId(null);
      setPayTarget({ card, book });
    },
  });
  const payCycles = activePay
    ? (() => {
        const reading = readings[activePay.book.id];
        return reading && reading !== 'error'
          ? reading.cycles
          : (cyclesByBook[activePay.book.id] ?? NO_CYCLES);
      })()
    : [];

  return (
    <div className="flex flex-col gap-8">
      {(success || error) && (
        <p
          role={error ? 'alert' : 'status'}
          className={`rounded-lg border px-3 py-2 text-sm font-semibold ${
            error
              ? 'border-rose-300 bg-rose-50 text-rose-700 dark:border-rose-800 dark:bg-rose-950/30 dark:text-rose-300'
              : 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/30 dark:text-emerald-300'
          }`}
        >
          {error ?? success}
        </p>
      )}

      {activeCards.length === 0 ? (
        <section
          aria-labelledby="cards-empty-title"
          className="rounded-xl border border-dashed p-8 text-center"
        >
          <h2 id="cards-empty-title" className="text-base font-bold text-foreground">
            Aún no tienes tarjetas
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Registra débito, crédito o prepago sin ingresar datos sensibles.
          </p>
          {activeInstitutions.length > 0 ? (
            <SmallButton primary onClick={openCreate} className="mt-4 h-10 px-4 text-sm">
              Agregar tarjeta
            </SmallButton>
          ) : (
            <p className="mt-3 text-xs text-muted-foreground">
              Primero agrega el banco o emisor de la tarjeta.
            </p>
          )}
        </section>
      ) : (
        <>
          {creditCards.length > 0 && (
            <section
              ref={creditSectionRef}
              tabIndex={-1}
              aria-labelledby="credit-cards-title"
              className="flex scroll-mt-4 flex-col gap-3 rounded-xl focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-4 focus:ring-offset-background"
            >
              <h2 id="credit-cards-title" className="text-lg font-bold text-foreground">
                Tarjetas de crédito
              </h2>
              {creditCards.map((card) => (
                <CreditCardRow
                  key={card.id}
                  card={card}
                  issuer={institutionLabel(card)}
                  books={booksByCard[card.id] ?? []}
                  readings={readings}
                  today={today}
                  onManage={() => toggleManagement(card.id)}
                  onPay={(book) => setPayTarget({ card, book })}
                  onRetry={(book) => retryReading(card, book)}
                />
              ))}
            </section>
          )}
          {otherCards.length > 0 && (
            <section aria-labelledby="other-cards-title" className="flex flex-col gap-3">
              <h2 id="other-cards-title" className="text-lg font-bold text-foreground">
                Débito y prepago
              </h2>
              <ul className="divide-y rounded-xl border border-border bg-card shadow-sm">
                {otherCards.map((card) => {
                  const linked = card.linked_account_id
                    ? accountById.get(card.linked_account_id)
                    : null;
                  const currencies = (booksByCard[card.id] ?? [])
                    .filter((book) => book.archived_at === null)
                    .map((book) => book.currency)
                    .join(' y ');
                  const detail =
                    card.type === 'debit'
                      ? `Descuenta de ${linked?.name ?? 'una cuenta no disponible'}`
                      : currencies
                        ? `Prepago en ${currencies}`
                        : 'Prepago sin moneda configurada';
                  return (
                    <li key={card.id} className="flex items-center gap-3 px-4 py-3 sm:px-6">
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-semibold text-foreground">
                          {card.alias}
                          {card.last_four ? ` •••• ${card.last_four}` : ''}
                        </p>
                        <p className="truncate text-xs text-muted-foreground">
                          {TYPE_LABELS[card.type]}, {institutionLabel(card)}. {detail}
                        </p>
                      </div>
                      {card.type === 'prepaid' && (
                        <SmallButton onClick={() => toggleManagement(card.id)} className="h-9">
                          Administrar
                        </SmallButton>
                      )}
                      <CardActionMenu
                        onEdit={() => openEdit(card)}
                        onArchive={() => setArchiveTarget(card)}
                      />
                    </li>
                  );
                })}
              </ul>
            </section>
          )}
        </>
      )}

      {archivedCards.length > 0 && (
        <details className="rounded-xl border border-border bg-card">
          <summary className="cursor-pointer px-4 py-3 text-sm font-semibold text-muted-foreground sm:px-6">
            Tarjetas archivadas ({archivedCards.length})
          </summary>
          <ul className="divide-y border-t">
            {archivedCards.map((card) => (
              <li key={card.id} className="flex items-center gap-3 px-4 py-3 sm:px-6">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold text-muted-foreground">
                    {card.alias}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {TYPE_LABELS[card.type]}. Conserva su configuración e historial.
                  </p>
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
              </li>
            ))}
          </ul>
        </details>
      )}

      {cardForm.mode !== 'closed' && (
        <DialogShell
          title={cardForm.mode === 'create' ? 'Agregar tarjeta' : 'Editar tarjeta'}
          description="No pedimos el número completo, el código de seguridad ni claves."
          onClose={() => setCardForm(EMPTY_CARD_FORM)}
          closeDisabled={cardForm.submitting}
        >
          <CardForm
            form={cardForm}
            institutions={activeInstitutions}
            accounts={activeAccounts}
            aliasRef={aliasRef}
            bookForm={bookForm}
            onChangeBook={setBookForm}
            onChange={setCardForm}
            onCancel={() => setCardForm(EMPTY_CARD_FORM)}
            onSubmit={submitCard}
          />
        </DialogShell>
      )}

      {managedCard && (
        <DialogShell
          title={`${managedCard.alias}${managedCard.last_four ? ` •••• ${managedCard.last_four}` : ''}`}
          description={`${TYPE_LABELS[managedCard.type]}, ${institutionLabel(managedCard)}`}
          onClose={() => toggleManagement(null)}
          wide
        >
          <CardManagement {...managementProps(managedCard)} />
        </DialogShell>
      )}

      {archiveTarget && (
        <DialogShell
          title={`¿Archivar ${archiveTarget.alias}?`}
          description="Dejará de estar disponible para nuevas operaciones. Su configuración, historial y deuda se conservan, y podrás restaurarla."
          onClose={() => setArchiveTarget(null)}
          closeDisabled={busyKey === `card-${archiveTarget.id}`}
        >
          <div className="flex justify-end gap-2">
            <SmallButton className="h-10 px-4 text-sm" onClick={() => setArchiveTarget(null)}>
              Cancelar
            </SmallButton>
            <SmallButton
              danger
              className="h-10 px-4 text-sm"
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
              Archivar tarjeta
            </SmallButton>
          </div>
        </DialogShell>
      )}

      {activePay && (
        <CardPaymentDialog
          token={token}
          card={activePay.card}
          book={activePay.book}
          cycles={payCycles}
          accounts={activeAccounts}
          today={today}
          onClose={closePay}
          onUnauthorized={logout}
          onPaid={(message) => {
            closePay();
            setExpandedBooks(new Set());
            setSuccess(message);
            void reload(false);
          }}
        />
      )}
    </div>
  );
}

function CardForm({
  form,
  institutions,
  accounts,
  aliasRef,
  bookForm,
  onChangeBook,
  onChange,
  onCancel,
  onSubmit,
}: {
  form: CardFormState;
  institutions: FinancialInstitution[];
  accounts: FinancialAccount[];
  aliasRef: React.RefObject<HTMLInputElement | null>;
  bookForm: BookFormState;
  onChangeBook: React.Dispatch<React.SetStateAction<BookFormState>>;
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
    <form onSubmit={onSubmit} className="grid gap-4 md:grid-cols-2">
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
      {form.mode === 'create' && form.type === 'credit' && (
        <fieldset className="grid gap-4 rounded-lg border border-border p-4 md:col-span-2 md:grid-cols-2">
          <legend className="px-1 text-sm font-bold text-foreground">Primer cupo</legend>
          <BookFields
            idPrefix="first-book"
            cardType="credit"
            form={bookForm}
            disabled={form.submitting}
            onChange={onChangeBook}
          />
          <p className="text-xs text-muted-foreground md:col-span-2">
            Si usas la tarjeta en otra moneda, agrégala después desde Administrar.
          </p>
        </fieldset>
      )}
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
  onPayBook: (book: CardCurrencyBook) => void;
};

function CreditCardRow({
  card,
  issuer,
  books,
  readings,
  today,
  onManage,
  onPay,
  onRetry,
}: {
  card: FinancialCard;
  issuer: string;
  books: CardCurrencyBook[];
  readings: Record<number, BookReading | 'error'>;
  today: string;
  onManage: () => void;
  onPay: (book: CardCurrencyBook) => void;
  onRetry: (book: CardCurrencyBook) => void;
}) {
  const creditBooks = books.filter(
    (book) => book.archived_at === null && book.book_type === 'credit',
  );
  return (
    <article className="rounded-xl border border-border bg-card p-4 shadow-sm sm:p-5">
      <header className="flex items-start gap-3">
        <span className="flex h-9 min-w-14 items-center justify-center rounded-md bg-slate-900 px-2 text-white">
          <CardBrandMark network={card.network} />
        </span>
        <div className="min-w-0 flex-1">
          <h3 className="truncate text-base font-bold text-foreground">
            {card.alias}
            {card.last_four ? ` •••• ${card.last_four}` : ''}
          </h3>
          <p className="truncate text-xs text-muted-foreground">Crédito, {issuer}</p>
        </div>
        <SmallButton onClick={onManage} className="h-9">
          Administrar
        </SmallButton>
      </header>
      {creditBooks.length === 0 ? (
        <p className="mt-4 text-sm text-muted-foreground">
          Sin cupo configurado.{' '}
          <button
            type="button"
            onClick={onManage}
            className="font-semibold text-primary underline-offset-2 hover:underline"
          >
            Configúralo para ver tu deuda
          </button>
        </p>
      ) : (
        <div className="mt-4 flex flex-col gap-5">
          {creditBooks.map((book) => (
            <BookSummary
              key={book.id}
              book={book}
              reading={readings[book.id]}
              showCurrency={creditBooks.length > 1}
              today={today}
              onPay={() => onPay(book)}
              onRetry={() => onRetry(book)}
            />
          ))}
        </div>
      )}
    </article>
  );
}

function BookSummary({
  book,
  reading,
  showCurrency,
  today,
  onPay,
  onRetry,
}: {
  book: CardCurrencyBook;
  reading: BookReading | 'error' | undefined;
  showCurrency: boolean;
  today: string;
  onPay: () => void;
  onRetry: () => void;
}) {
  const currency = book.currency;
  const limit = book.credit_limit ?? '0';
  if (reading === undefined) {
    return (
      <p role="status" className="text-sm text-muted-foreground">
        Cargando deuda en {currency}…
      </p>
    );
  }
  if (reading === 'error') {
    return (
      <p className="text-sm text-muted-foreground">
        No pudimos cargar la deuda en {currency}.{' '}
        <button
          type="button"
          onClick={onRetry}
          className="min-h-11 font-semibold text-primary hover:underline sm:min-h-0"
        >
          Reintentar
        </button>
      </p>
    );
  }
  const used = reading.obligation;
  const available = subtractAmounts(limit, used);
  const openCycle = reading.cycles.find((cycle) => cycle.status === 'open');
  const overdue = reading.billed !== null && reading.billed.cycle.due_on < today;
  return (
    <section aria-label={`Deuda en ${currency}`} className="flex flex-col gap-3">
      {showCurrency && (
        <p className="text-xs font-semibold text-muted-foreground">{CURRENCY_NAMES[currency]}</p>
      )}
      <div>
        <p className="text-sm text-foreground">
          Debes <span className="font-bold tabular-nums">{formatMoney(used, currency)}</span> de un
          cupo de <span className="tabular-nums">{formatMoney(limit, currency)}</span>
        </p>
        <div
          className="mt-2 h-2 overflow-hidden rounded-full bg-muted"
          role="meter"
          aria-label="Cupo usado"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percentOf(used, limit)}
        >
          <div
            className="h-full rounded-full bg-amber-500"
            style={{ width: `${percentOf(used, limit)}%` }}
          />
        </div>
        <p className="mt-1 text-xs text-muted-foreground">
          Disponible{' '}
          <span className="font-semibold tabular-nums text-foreground">
            {formatMoney(available, currency)}
          </span>
        </p>
      </div>
      {reading.billed ? (
        <div
          className={`flex flex-wrap items-center justify-between gap-3 rounded-lg border px-3 py-2.5 ${
            overdue
              ? 'border-rose-300 bg-rose-50 dark:border-rose-800 dark:bg-rose-950/30'
              : 'border-amber-300 bg-amber-50 dark:border-amber-800 dark:bg-amber-950/30'
          }`}
        >
          <p
            className={`text-sm ${overdue ? 'text-rose-800 dark:text-rose-300' : 'text-amber-900 dark:text-amber-200'}`}
          >
            Facturado{' '}
            <span className="font-bold tabular-nums">
              {formatMoney(reading.billed.pending, currency)}
            </span>
            .{' '}
            {overdue
              ? `Venció el ${formatShortDate(reading.billed.cycle.due_on)}.`
              : `Paga hasta el ${formatShortDate(reading.billed.cycle.due_on)}.`}
          </p>
          <SmallButton primary onClick={onPay} className="h-9">
            Pagar
          </SmallButton>
        </div>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-muted-foreground">
          <span>
            Sin pagos pendientes.
            {openCycle ? ` Se factura el ${formatShortDate(openCycle.closing_on)}.` : ''}
          </span>
          {isPositiveAmount(used) && (
            <SmallButton onClick={onPay} className="h-8">
              Adelantar pago
            </SmallButton>
          )}
        </div>
      )}
    </section>
  );
}

function CardManagement(props: CardItemProps) {
  const activeBooks = props.books.filter((item) => item.archived_at === null);
  const archivedBooks = props.books.filter((item) => item.archived_at !== null);
  return (
    <div>
      <div className="flex flex-wrap gap-2 border-b pb-4">
        <SmallButton onClick={props.onEdit}>Editar tarjeta</SmallButton>
        <SmallButton danger onClick={props.onArchive}>
          Archivar tarjeta
        </SmallButton>
      </div>

      {props.card.type === 'debit' ? (
        <div className="mt-4 flex items-center justify-between gap-4 rounded-xl bg-muted/35 p-4">
          <div>
            <p className="text-xs font-semibold text-muted-foreground">Cuenta vinculada</p>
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
              <p className="text-xs font-semibold text-muted-foreground">Monedas archivadas</p>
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
    </div>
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
              Límite {formatMoney(book.credit_limit ?? '0', book.currency)}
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
              onPay={() => props.onPayBook(book)}
            />
          )}
        </>
      )}
    </div>
  );
}

/** Currency, credit limit and billing days: shared by the book form and the card's first book. */
function BookFields({
  idPrefix,
  cardType,
  form,
  disabled = form.submitting,
  onChange,
}: {
  idPrefix: string;
  cardType: FinancialCardType;
  form: BookFormState;
  disabled?: boolean;
  onChange: React.Dispatch<React.SetStateAction<BookFormState>>;
}) {
  return (
    <>
      <FormField label="Moneda" htmlFor={`${idPrefix}-currency`} required>
        <select
          id={`${idPrefix}-currency`}
          value={form.currency}
          disabled={disabled || form.bookId !== null}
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
      {cardType === 'credit' && (
        <>
          <FormField label="Límite de crédito" htmlFor={`${idPrefix}-limit`} required>
            <input
              id={`${idPrefix}-limit`}
              inputMode="decimal"
              value={form.creditLimit}
              disabled={disabled}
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
          <FormField label="Día de cierre" htmlFor={`${idPrefix}-closing`} required>
            <input
              id={`${idPrefix}-closing`}
              inputMode="numeric"
              value={form.closingDay}
              disabled={disabled}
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
          <FormField label="Día límite de pago" htmlFor={`${idPrefix}-due`} required>
            <input
              id={`${idPrefix}-due`}
              inputMode="numeric"
              value={form.dueDay}
              disabled={disabled}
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
    </>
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
      <BookFields
        idPrefix={`book-${card.id}`}
        cardType={card.type}
        form={form}
        onChange={onChange}
      />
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
  onPay,
}: {
  cardId: number;
  book: CardCurrencyBook;
  cycles: CardBillingCycle[];
  form: CycleFormState;
  onOpen: (book: CardCurrencyBook, cycle: CardBillingCycle) => void;
  onChange: React.Dispatch<React.SetStateAction<CycleFormState>>;
  onCancel: () => void;
  onSubmit: (event: React.FormEvent) => void;
  onPay: () => void;
}) {
  const firstOpenCycleId = [...cycles].reverse().find((cycle) => cycle.status === 'open')?.id;
  return (
    <div className="mt-3 border-t pt-3">
      <p className="mb-2 text-xs font-semibold text-muted-foreground">Períodos de facturación</p>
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
                  Cierre {formatDate(cycle.closing_on)}, paga hasta {formatDate(cycle.due_on)}
                </p>
              </div>
              <span
                className={`rounded-md px-2 py-1 text-[10px] font-bold ${cycle.status === 'paid' ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300' : cycle.status === 'closed' ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300' : 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300'}`}
              >
                {cycle.status === 'open'
                  ? 'En curso'
                  : cycle.status === 'closed'
                    ? 'Facturado'
                    : 'Pagado'}
              </span>
            </div>
            {cycle.id === firstOpenCycleId && (
              <SmallButton className="mt-2" onClick={() => onOpen(book, cycle)}>
                Ajustar fechas
              </SmallButton>
            )}
            {cycle.status === 'closed' && (
              <SmallButton primary className="mt-2" onClick={onPay}>
                Pagar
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
    <span className="max-w-24 truncate text-xs font-bold text-white">
      {network?.trim() || 'Finance Ready'}
    </span>
  );
}

const inputClass =
  'h-10 rounded-lg border bg-background px-3 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-ring disabled:cursor-not-allowed disabled:opacity-50';
