// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { FinancialSummaryGroup, ObservedReport } from '@finance-ready/shared-types';
import { button, change, click, flush, render } from '../test/dom';
import { ReportesPage } from './ReportesPage';
import { getObservedReport } from './reportsApi';
import { presetPeriod } from './reportPeriods';

const auth = vi.hoisted(() => ({ token: 'token', logout: () => undefined }));
vi.mock('../auth/useAuth', () => ({ useAuth: () => auth }));
vi.mock('../transactions/categoriesApi', () => ({
  listAllCategories: vi.fn(async () => [{ id: 3, name: 'Comida', type: 'expense' }]),
}));
vi.mock('./reportsApi', () => ({ getObservedReport: vi.fn() }));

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

beforeEach(() => {
  vi.mocked(getObservedReport).mockReset();
});
afterEach(() => {
  document.body.innerHTML = '';
});

test('shows observed totals per currency, comparison and obligations without demo data', async () => {
  vi.mocked(getObservedReport).mockResolvedValue(report);
  const { container } = await render(<ReportesPage />);
  await flush();
  const text = plain(container.textContent);
  expect(text).not.toMatch(/demo|ejemplo/i);
  expect(text).toContain('PeríodoenCLP');
  expect(text).toContain('PeríodoenUSD');
  expect(text).toContain('$123.456');
  expect(text).toContain('$99.000'); // previous period
  expect(text).toContain('sigueencurso');
  expect(text).toContain('Comida');

  await click(button(container, 'Obligaciones'));
  const panel = container.querySelector('#panel-obligations')!;
  expect(plain(panel.textContent)).toContain('$1.500.000');
  expect(plain(panel.textContent)).toContain('$900.000');
  expect(plain(panel.textContent)).toContain('$50.000');
  expect(panel.textContent).toContain('1 vencida');
  // A failing block says so; the others still show their data.
  expect(panel.querySelector('[role="alert"]')?.textContent).toContain('No se pudo cargar');

  await click(button(container, 'Proyecciones'));
  expect(container.querySelector('#panel-projections')?.textContent).toContain(
    'aún no disponibles',
  );
});

test('currency filter keeps one currency and a load error can be retried', async () => {
  vi.mocked(getObservedReport)
    .mockRejectedValueOnce({ status: 500, code: 'x', message: 'x', field: null })
    .mockResolvedValue(report);
  const { container } = await render(<ReportesPage />);
  await flush();
  expect(container.querySelector('[role="alert"]')?.textContent).toContain(
    'No se pudo cargar el reporte',
  );
  await click(button(container, 'Reintentar'));
  await flush();
  const currency = [...container.querySelectorAll('select')][1];
  await change(currency, 'USD');
  expect(plain(container.textContent)).toContain('PeríodoenUSD');
  expect(plain(container.textContent)).not.toContain('PeríodoenCLP');
});

test('presets request whole calendar periods', async () => {
  vi.mocked(getObservedReport).mockResolvedValue(report);
  const { container } = await render(<ReportesPage />);
  await flush();
  await change(container.querySelector('select')!, 'previous');
  await flush();
  const last = vi.mocked(getObservedReport).mock.calls.at(-1)![1];
  expect(last.from.endsWith('-01')).toBe(true);
  expect(presetPeriod('previous', '2026-03-15')).toEqual({ from: '2026-02-01', to: '2026-02-28' });
  expect(presetPeriod('quarter', '2026-01-10')).toEqual({ from: '2025-11-01', to: '2026-01-31' });
  expect(presetPeriod('year', '2026-07-04')).toEqual({ from: '2026-01-01', to: '2026-12-31' });
});
