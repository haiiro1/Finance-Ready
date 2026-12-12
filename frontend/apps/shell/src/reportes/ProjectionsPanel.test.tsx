// @vitest-environment jsdom
import { afterEach, expect, test, vi } from 'vitest';
import type { ProjectionReport } from '@finance-ready/shared-types';
import { button, change, click, flush, render } from '../test/dom';
import { ProjectionsPanel } from './ProjectionsPanel';
import { getProjections } from './reportsApi';

vi.mock('./reportsApi', () => ({ getProjections: vi.fn() }));

const base: ProjectionReport = {
  generated_at: '2026-12-12T12:00:00Z',
  timezone: 'America/Santiago',
  cutoff_on: '2026-12-12',
  horizon_months: 3,
  horizon_end: '2027-03-12',
  sources: ['loans', 'subscriptions'],
  errors: { cards: 'x' },
  items: [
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
    {
      source: 'subscription_renewal',
      source_id: 1,
      parent_id: 1,
      label: 'iCloud',
      due_on: '2026-12-18',
      amount: '2.99',
      currency: 'USD',
      direction: 'payable',
      overdue: false,
    },
  ],
  overdue: [{ currency: 'CLP', payable: '0', receivable: '50000' }],
  months: [
    {
      month: '2026-12',
      currency: 'USD',
      payable: '2.99',
      receivable: '0',
      payable_by_source: { subscription_renewal: '2.99' },
    },
  ],
  limitations: ['Solo incluye compromisos registrados.'],
};
const plain = (value: string | null | undefined) => (value ?? '').replace(/\s/g, '');

afterEach(() => {
  document.body.innerHTML = '';
  vi.clearAllMocks();
});

test('shows partial sources, overdue apart and each currency separately', async () => {
  vi.mocked(getProjections).mockResolvedValue(base);
  const { container } = await render(
    <ProjectionsPanel token="t" currency="all" onUnauthorized={() => undefined} />,
  );
  await flush();
  const text = plain(container.textContent);
  expect(text).toContain('Incluye:Préstamos,Suscripciones');
  expect(container.querySelector('[role="alert"]')?.textContent).toContain('Tarjetas');
  expect(text).toContain('CompromisosenCLP');
  expect(text).toContain('CompromisosenUSD');
  expect(text).toContain('Vencidosinpagar:tedeben$50.000');
  expect(text).toContain('US$2,99');
  expect(container.textContent).toContain('Solo incluye compromisos registrados.');

  await change(container.querySelector('select')!, '12');
  await flush();
  expect(getProjections).toHaveBeenLastCalledWith('t', 12);
});

test('filters by currency, shows an honest empty state and retries errors', async () => {
  vi.mocked(getProjections)
    .mockRejectedValueOnce({ status: 500, code: 'x', message: '', field: null })
    .mockResolvedValue({ ...base, errors: {}, items: [], overdue: [], months: [] });
  const { container } = await render(
    <ProjectionsPanel token="t" currency="USD" onUnauthorized={() => undefined} />,
  );
  await flush();
  expect(container.textContent).toContain('No se pudieron cargar los compromisos');
  await click(button(container, 'Reintentar'));
  await flush();
  expect(container.textContent).toContain('No tienes cuotas');
  expect(container.textContent).not.toContain('$0');
});
