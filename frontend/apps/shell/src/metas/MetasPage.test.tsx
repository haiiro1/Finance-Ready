// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import type { FinancialAccount, Goal } from '@finance-ready/shared-types';
import { goalNews, monthlyPreview } from '../goals/goalText';
import {
  addContribution,
  createGoal,
  deleteContribution,
  listContributions,
  listGoals,
} from '../goals/goalsApi';
import { button, byLabel, change, click, flush, render } from '../test/dom';
import { MetasPage } from './MetasPage';

const auth = vi.hoisted(() => ({ token: 'token', logout: () => undefined }));
vi.mock('../auth/useAuth', () => ({ useAuth: () => auth }));
vi.mock('../settings/financialToday', () => ({ useFinancialToday: () => '2026-12-29' }));
vi.mock('../banks/banksApi', () => ({ listAllAccounts: vi.fn(async () => accounts) }));
vi.mock('../goals/goalsApi', () => ({
  listGoals: vi.fn(),
  createGoal: vi.fn(),
  updateGoal: vi.fn(),
  setGoalArchived: vi.fn(),
  listContributions: vi.fn(),
  addContribution: vi.fn(),
  deleteContribution: vi.fn(),
}));

const accounts = [
  { id: 1, name: 'Corriente', currency: 'CLP', archived_at: null },
  { id: 2, name: 'Ahorro', currency: 'CLP', archived_at: null },
  { id: 3, name: 'Dólares', currency: 'USD', archived_at: null },
] as FinancialAccount[];
const goal: Goal = {
  id: 7,
  name: 'Viaje',
  target_amount: '1000000',
  currency: 'CLP',
  target_on: '2027-06-29',
  account_id: 2,
  status: 'active',
  saved_amount: '400000',
  remaining_amount: '600000',
  has_contributions: true,
  monthly_amount: '100000',
  expected_amount: '500000',
  pace: 'behind',
  created_at: '2026-06-29T12:00:00Z',
  updated_at: '2026-06-29T12:00:00Z',
  archived_at: null,
};

const plain = (element: Element) => (element.textContent ?? '').replace(/\u00a0/g, ' ');
const open = async () => {
  const { container } = await render(
    <MemoryRouter>
      <MetasPage />
    </MemoryRouter>,
  );
  await flush();
  return container;
};

beforeEach(() => {
  vi.mocked(listGoals).mockResolvedValue({
    items: [goal],
    totals: [{ currency: 'CLP', saved_amount: '400000', target_amount: '1000000' }],
  });
  vi.mocked(listContributions).mockResolvedValue({ items: [], has_more: false });
});
afterEach(() => {
  document.body.innerHTML = '';
  vi.clearAllMocks();
});

test('shows how far each goal is and what to set aside', async () => {
  const page = await open();
  expect(plain(page)).toContain('Llevas $ 400.000 de $ 1.000.000.');
  expect(plain(page)).toContain('Vas $ 100.000 atrás. Aparta $ 100.000 al mes');
  expect(page.querySelector('li [role="img"]')?.getAttribute('aria-label')).toBe(
    'Llevas 40 %. A hoy deberías llevar 50 %',
  );
});

test('a deposit asks where the money comes from before moving it', async () => {
  vi.mocked(addContribution).mockResolvedValue({
    contribution: {} as never,
    goal: { ...goal, saved_amount: '450000' },
  });
  const page = await open();
  await click(button(page, 'Aportar'));
  await change(byLabel(page, 'Monto'), '50000');
  const source = byLabel(page, '¿De dónde sale la plata?') as unknown as HTMLSelectElement;
  expect(source.value).toBe('');
  expect([...source.options].map((item) => item.text)).toEqual([
    'Elige una opción',
    'Desde Corriente',
    'Ya está en Ahorro',
  ]);
  await change(source, '1');
  expect(plain(page)).toContain('Se anota una transferencia de Corriente a Ahorro.');
  await click(button(page.querySelector('form')!, 'Aportar'));
  await flush();
  expect(addContribution).toHaveBeenCalledWith(
    'token',
    7,
    expect.objectContaining({ kind: 'deposit', amount: '50000', account_id: 1 }),
  );
  expect(plain(page)).toContain('Aportaste $ 50.000 a Viaje.');
});

test('a goal without an account only records', async () => {
  vi.mocked(listGoals).mockResolvedValue({ items: [{ ...goal, account_id: null }], totals: [] });
  vi.mocked(addContribution).mockResolvedValue({ contribution: {} as never, goal });
  const page = await open();
  await click(button(page, 'Aportar'));
  expect(page.querySelector('select')).toBeNull();
  expect(plain(page)).toContain('Solo se anota en la meta. Tus saldos no cambian.');
  await change(byLabel(page, 'Monto'), '50000');
  await click(button(page.querySelector('form')!, 'Aportar'));
  expect(vi.mocked(addContribution).mock.calls[0][2]).not.toHaveProperty('account_id');
});

test('deleting a contribution says where the money goes back', async () => {
  vi.mocked(listContributions).mockResolvedValue({
    items: [
      {
        id: 5,
        goal_id: 7,
        kind: 'deposit',
        amount: '50000',
        occurred_on: '2026-12-01',
        note: null,
        event_id: 90,
        from_account_id: 1,
        to_account_id: 2,
        created_at: '2026-12-01T00:00:00Z',
      },
    ],
    has_more: false,
  });
  vi.mocked(deleteContribution).mockResolvedValue(goal);
  const page = await open();
  await click(button(page, /^Viaje/));
  await flush();
  await click(button(page, 'Borrar'));
  expect(plain(page)).toContain('La plata vuelve a Corriente.');
  expect(deleteContribution).not.toHaveBeenCalled();
  await click(button(page, 'Sí, borrar'));
  expect(deleteContribution).toHaveBeenCalledWith('token', 7, 5);
});

test('creates the first goal and previews the monthly amount', async () => {
  vi.mocked(listGoals).mockResolvedValue({ items: [], totals: [] });
  vi.mocked(createGoal).mockResolvedValue(goal);
  const page = await open();
  expect(plain(page)).toContain('Aún no tienes metas.');
  await click(button(page, 'Nueva meta'));
  await change(byLabel(page, '¿Qué quieres lograr?'), 'Viaje');
  await change(byLabel(page, '¿Cuánto necesitas juntar?'), '600000');
  await change(byLabel(page, '¿Para cuándo?'), '2027-06-29');
  expect(plain(page)).toContain('tendrías que apartar $ 100.000 al mes.');
  await click(button(page, 'Crear meta'));
  await flush();
  expect(createGoal).toHaveBeenCalledWith('token', {
    name: 'Viaje',
    target_amount: '600000',
    currency: 'CLP',
    target_on: '2027-06-29',
    account_id: null,
  });
});

test('a failed load can be retried', async () => {
  vi.mocked(listGoals).mockRejectedValueOnce({ status: 500, code: 'unexpected_error' });
  const page = await open();
  expect(page.querySelector('[role="alert"]')?.textContent).toContain('No pudimos cargar');
  await click(button(page, 'Reintentar'));
  await flush();
  expect(plain(page)).toContain('Viaje');
  expect(page.querySelector('[role="alert"]')).toBeNull();
});

test('the preview rounds up and the status covers every pace', () => {
  expect(monthlyPreview('1000', 'CLP', '2026-01-15', '2026-04-15')).toBe('334');
  expect(monthlyPreview('10', 'USD', '2026-01-15', '2026-04-16')).toBe('2.50');
  expect(monthlyPreview('0.05', 'USD', '2026-01-15', '2026-01-20')).toBe('0.05');
  const text = (changes: Partial<Goal>) =>
    goalNews({ ...goal, ...changes }).text.replace(/\u00a0/g, ' ');
  expect(text({ remaining_amount: '0' })).toBe('Lograda');
  expect(text({ target_on: null, pace: null })).toBe('Te faltan $ 600.000');
  expect(text({ pace: 'overdue' })).toMatch(/^Venció el .*\. Te faltan \$ 600\.000$/);
  expect(text({ pace: 'on_track', expected_amount: '400000' })).toContain('Vas al día.');
  expect(text({ pace: 'on_track', expected_amount: '1' })).toContain('$ 399.999 adelante');
});

test('the bar grows with any contribution and a new goal shows no mark at zero', async () => {
  const fresh = { ...goal, expected_amount: '0', pace: 'on_track' as const };
  const bar = async (saved_amount: string) => {
    document.body.innerHTML = '';
    vi.mocked(listGoals).mockResolvedValue({ items: [{ ...fresh, saved_amount }], totals: [] });
    const page = await open();
    expect(plain(page)).not.toContain('Lo amarillo');
    const parts = page.querySelectorAll<HTMLElement>('li [role="img"] > span');
    expect(parts).toHaveLength(1);
    return parts[0].style.width;
  };
  expect(await bar('100000')).toContain('10%');
  expect(await bar('104000')).toContain('10.4%');
});
