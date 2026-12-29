// @vitest-environment jsdom
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, test, vi } from 'vitest';
import type { FinancialDashboard, ProjectionReport } from '@finance-ready/shared-types';
import { getProjections } from '../reportes/reportsApi';
import { button, click, flush, render } from '../test/dom';
import { DashboardPage } from './DashboardPage';
import { DashboardApiError, getDashboard } from './dashboardApi';

vi.mock('../auth/useAuth', () => ({
  useAuth: () => ({ user: { id: 1, email: 'dani@example.com' }, token: 't', logout: vi.fn() }),
}));
vi.mock('../goals/goalsApi', () => ({
  listGoals: vi.fn(async () => ({ items: [], totals: [] })),
}));
vi.mock('../reportes/reportsApi', () => ({ getProjections: vi.fn() }));
vi.mock('./dashboardApi', async (original) => ({
  ...(await original<typeof import('./dashboardApi')>()),
  getDashboard: vi.fn(),
}));

const dashboard: FinancialDashboard = {
  generated_at: '2026-12-29T12:00:00Z',
  cutoff_on: '2026-12-29',
  from_date: '2026-12-01',
  to_date: '2026-12-29',
  timezone: 'America/Santiago',
  locale: 'es-CL',
  default_currency: 'CLP',
  accounts: [
    { currency: 'CLP', position: '412300', account_count: 2 },
    { currency: 'USD', position: '120.5', account_count: 1 },
  ],
  cards: [],
  loans: [],
  activity: null,
  errors: {},
  schedule_basis: 'current_persisted_schedules',
};

const report: ProjectionReport = {
  generated_at: '2026-12-29T12:00:00Z',
  timezone: 'America/Santiago',
  cutoff_on: '2026-12-29',
  horizon_months: 1,
  horizon_end: '2027-01-29',
  sources: ['loans', 'cards', 'subscriptions'],
  errors: {},
  items: Array.from({ length: 8 }, (_, index) => ({
    source: 'loan_installment' as const,
    source_id: index,
    parent_id: index,
    label: `Deuda ${index}, cuota 1`,
    name: `Deuda ${index}`,
    due_on: `2027-01-0${index + 1}`,
    amount: '1000',
    currency: 'CLP' as const,
    direction: 'payable' as const,
    overdue: false,
  })),
  overdue: [],
  months: [],
  limitations: [],
};

const plain = (element: Element | null) => (element?.textContent ?? '').replace(/\u00a0/g, ' ');
const open = async () => {
  const { container } = await render(
    <MemoryRouter>
      <DashboardPage />
    </MemoryRouter>,
  );
  await flush();
  return container;
};

afterEach(() => {
  document.body.innerHTML = '';
  vi.clearAllMocks();
});

test('shows the balance and what is due with one request each', async () => {
  vi.mocked(getDashboard).mockResolvedValue(dashboard);
  vi.mocked(getProjections).mockResolvedValue(report);
  const page = await open();
  expect(plain(page.querySelector('h1'))).toBe('Hoy tienes en tus cuentas $ 412.300');
  expect(plain(page)).toContain('y US$ 120,50');
  expect(plain(page)).toContain('Te alcanza para lo que viene y te quedan $ 404.300.');

  expect(page.querySelectorAll('li')).toHaveLength(6);
  await click(button(page, 'Ver 2 más'));
  expect(page.querySelectorAll('li')).toHaveLength(8);
  expect(getDashboard).toHaveBeenCalledTimes(1);
  expect(getProjections).toHaveBeenCalledTimes(1);
});

test('a failed list keeps the balance and retries only the list', async () => {
  vi.mocked(getDashboard).mockResolvedValue(dashboard);
  vi.mocked(getProjections).mockRejectedValueOnce(new Error('x')).mockResolvedValue(report);
  const page = await open();
  expect(plain(page)).toContain('$ 412.300');
  expect(page.querySelector('[role="alert"]')?.textContent).toContain('próximos pagos');
  await click(button(page, 'Reintentar'));
  await flush();
  expect(page.querySelectorAll('li')).toHaveLength(6);
  expect(getDashboard).toHaveBeenCalledTimes(1);
});

test('a failed balance never shows a zero', async () => {
  vi.mocked(getDashboard)
    .mockRejectedValueOnce(new DashboardApiError('Sin conexión.', null))
    .mockResolvedValue(dashboard);
  vi.mocked(getProjections).mockResolvedValue(report);
  const page = await open();
  expect(plain(page.querySelector('h1'))).toBe('No pudimos cargar tu saldo');
  await click(button(page, 'Reintentar'));
  await flush();
  expect(plain(page.querySelector('h1'))).toContain('$ 412.300');
  expect(getProjections).toHaveBeenCalledTimes(1);
});

test('starts a new user with their first account', async () => {
  vi.mocked(getDashboard).mockResolvedValue({
    ...dashboard,
    accounts: [{ currency: 'CLP', position: '0', account_count: 1 }],
  });
  vi.mocked(getProjections).mockResolvedValue({ ...report, items: [] });
  const page = await open();
  expect(plain(page.querySelector('nav a'))).toBe('Agregar cuenta o tarjeta');
  expect(plain(page)).toContain('Agrega tu primera cuenta');
});
