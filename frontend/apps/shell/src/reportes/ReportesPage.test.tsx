// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import type {
  FinancialSummaryGroup,
  ObservedReport,
  ProjectionReport,
} from '@finance-ready/shared-types';
import { button, click, flush, render } from '../test/dom';
import { ReportesPage } from './ReportesPage';
import { getObservedReport, getProjections } from './reportsApi';
import { localToday, presetPeriod } from './reportPeriods';

const auth = vi.hoisted(() => ({ token: 'token', logout: () => undefined }));
vi.mock('../auth/useAuth', () => ({ useAuth: () => auth }));
vi.mock('../transactions/categoriesApi', () => ({
  listAllCategories: vi.fn(async () => [{ id: 3, name: 'Comida', type: 'expense' }]),
}));
vi.mock('./reportsApi', () => ({ getObservedReport: vi.fn(), getProjections: vi.fn() }));

function group(currency: 'CLP' | 'USD', values: Partial<FinancialSummaryGroup>) {
  return {
    currency,
    income: '0',
    expense: '0',
    cash_inflow: '0',
    cash_outflow: '0',
    result_net: '0',
    cash_variation: '0',
    opening_position: '0',
    current_position: '0',
    event_count: 0,
    ...values,
  } as FinancialSummaryGroup;
}

const report: ObservedReport = {
  generated_at: '2026-12-12T12:00:00Z',
  timezone: 'America/Santiago',
  default_currency: 'CLP',
  from_date: '2026-12-01',
  to_date: '2026-12-31',
  cutoff_on: '2026-12-12',
  is_partial: true,
  comparison_from: '2026-11-01',
  comparison_to: '2026-11-12',
  activity: {
    groups: [
      group('CLP', { income: '800000', expense: '123456', result_net: '676544', event_count: 4 }),
      group('USD', { expense: '12.5', event_count: 1 }),
    ],
    monthly: [
      {
        month: '2026-12',
        currency: 'CLP',
        income: '800000',
        expense: '123456',
        cash_inflow: '0',
        cash_outflow: '0',
      },
    ],
    expenses_by_category: [{ category_id: 3, currency: 'CLP', amount: '123456' }],
  },
  comparison: {
    groups: [group('CLP', { expense: '99000', event_count: 2 })],
    monthly: [],
    expenses_by_category: [],
  },
  positions: [{ currency: 'CLP', position: '1500000', account_count: 2 }],
  cards: null,
  loans: [
    {
      currency: 'CLP',
      payable_principal: '900000',
      receivable_principal: '50000',
      loan_count: 2,
      next_payable: null,
      next_receivable: null,
    },
  ],
  installments: [
    {
      currency: 'CLP',
      direction: 'borrowed',
      overdue_count: 1,
      overdue_amount: '45000',
      upcoming_count: 0,
      upcoming_amount: '0',
    },
  ],
  errors: { cards: 'No se pudo cargar este bloque. Reintenta la carga completa.' },
};

// Ignores spaces (formatMoney uses a non-breaking one after the symbol).
const plain = (value: string | null) => (value ?? '').replace(/\s/g, '');

const projection: ProjectionReport = {
  generated_at: '2026-12-12T12:00:00Z',
  timezone: 'America/Santiago',
  cutoff_on: '2026-12-12',
  horizon_months: 3,
  horizon_end: '2027-03-12',
  sources: ['loans', 'subscriptions'],
  errors: { cards: 'No se pudo cargar esta fuente.' },
  items: [
    {
      source: 'subscription_renewal',
      source_id: 1,
      parent_id: 1,
      label: 'Streaming',
      due_on: '2026-12-20',
      amount: '9990',
      currency: 'CLP',
      direction: 'payable',
      overdue: false,
    },
    {
      source: 'loan_installment',
      source_id: 4,
      parent_id: 2,
      label: 'Préstamo a Ana, cuota 1',
      due_on: '2026-12-01',
      amount: '50000',
      currency: 'CLP',
      direction: 'receivable',
      overdue: true,
    },
  ],
  overdue: [{ currency: 'CLP', payable: '0', receivable: '50000' }],
  months: [
    {
      month: '2026-12',
      currency: 'CLP',
      payable: '9990',
      receivable: '0',
      payable_by_source: { subscription_renewal: '9990' },
    },
  ],
  limitations: ['Solo incluye compromisos registrados.'],
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-12T12:00:00') });
  vi.mocked(getObservedReport).mockReset();
});
afterEach(() => {
  vi.useRealTimers();
  document.body.innerHTML = '';
});

beforeEach(() => {
  vi.mocked(getProjections).mockReset().mockResolvedValue(projection);
});

test('shows spending by category, the comparison and what is already committed', async () => {
  vi.mocked(getObservedReport).mockResolvedValue(report);
  const { container } = await render(
    <MemoryRouter>
      <ReportesPage />
    </MemoryRouter>,
  );
  await flush();
  const text = plain(container.textContent);
  expect(text).not.toMatch(/demo|ejemplo/i);
  expect(text).toContain('Comida');
  expect(text).toContain('$123.456');
  // 123.456 now against 99.000 over the same days of November.
  expect(text).toContain(plain('Gastaste $ 24.456 más que a esta altura de noviembre.'));
  expect(container.querySelector('[aria-label^="Dic: entró"]')).not.toBeNull();
  expect(text).toContain(plain('Streaming'));
  expect(text).toContain('$9.990');
  // A failing source says so; the rest still shows.
  expect(container.querySelector('[role="alert"]')?.textContent).toContain('las tarjetas');
  expect(getProjections).toHaveBeenCalledWith('token', 3);
});

test('a load error can be retried', async () => {
  vi.mocked(getObservedReport)
    .mockRejectedValueOnce({ status: 500, code: 'x', message: 'x', field: null })
    .mockRejectedValueOnce({ status: 500, code: 'x', message: 'x', field: null })
    .mockResolvedValue(report);
  const { container } = await render(
    <MemoryRouter>
      <ReportesPage />
    </MemoryRouter>,
  );
  await flush();
  expect(container.querySelector('[role="alert"]')?.textContent).toContain(
    'No se pudo cargar el reporte',
  );
  await click(button(container, 'Reintentar'));
  await flush();
  expect(container.textContent).toContain('Comida');
});

test('presets request whole calendar periods', async () => {
  vi.mocked(getObservedReport).mockResolvedValue(report);
  const { container } = await render(
    <MemoryRouter>
      <ReportesPage />
    </MemoryRouter>,
  );
  await flush();
  await click(button(container, 'Mes anterior'));
  await flush();
  const last = vi.mocked(getObservedReport).mock.calls.at(-1)![1];
  expect(last).toEqual(presetPeriod('previous', localToday()));
  expect(presetPeriod('previous', '2026-03-15')).toEqual({ from: '2026-02-01', to: '2026-02-28' });
  expect(presetPeriod('quarter', '2026-01-10')).toEqual({ from: '2025-11-01', to: '2026-01-31' });
  expect(presetPeriod('year', '2026-07-04')).toEqual({ from: '2026-01-01', to: '2026-12-31' });
});

test('the year view walks past and coming years without asking twice', async () => {
  vi.mocked(getObservedReport).mockResolvedValue(report);
  const { container } = await render(
    <MemoryRouter>
      <ReportesPage />
    </MemoryRouter>,
  );
  await flush();
  const arrow = (label: string) =>
    container.querySelector<HTMLButtonElement>(`[aria-label="${label}"]`)!;
  await click(button(container, 'Por año'));
  await flush();
  expect(container.textContent).toContain('Previsto para lo que queda de 2026');

  // A past year: only what was recorded, and its months come with the same report.
  vi.mocked(getObservedReport).mockClear();
  await click(arrow('Año anterior'));
  await flush();
  expect(vi.mocked(getObservedReport).mock.calls).toEqual([
    ['token', { from: '2025-01-01', to: '2025-12-31' }],
  ]);
  expect(container.textContent).toContain('En qué gastaste en 2025');
  expect(container.textContent).not.toContain('Previsto');

  // A coming year: only what is expected.
  vi.mocked(getObservedReport).mockClear();
  await click(arrow('Año siguiente'));
  await click(arrow('Año siguiente'));
  await flush();
  expect(getObservedReport).not.toHaveBeenCalled();
  expect(getProjections).toHaveBeenLastCalledWith('token', { year: 2027 });
  expect(container.textContent).toContain('Previsto para 2027');
  expect(container.textContent).not.toContain('En qué gastaste');
});
