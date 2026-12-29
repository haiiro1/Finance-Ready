// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import type { AuthUser } from '@finance-ready/shared-types';
import { closeAccount, getAccountDeletionPolicy } from '../auth/authApi';
import { getFinancialPreferences, updateFinancialPreferences } from '../settings/settingsApi';
import { button, byLabel, change, click, flush, render } from '../test/dom';
import { ConfiguracionPage } from './ConfiguracionPage';

const auth = vi.hoisted(() => ({
  user: null as AuthUser | null,
  token: 'token',
  logout: vi.fn(),
  updateUser: vi.fn(),
}));
vi.mock('../auth/useAuth', () => ({ useAuth: () => auth }));
vi.mock('../auth/authApi', () => ({
  avatarSrc: () => null,
  closeAccount: vi.fn(),
  getAccountDeletionPolicy: vi.fn(),
}));
vi.mock('../settings/settingsApi', () => ({
  getFinancialPreferences: vi.fn(),
  updateFinancialPreferences: vi.fn(),
}));

const preferences = {
  id: 1,
  default_currency: 'CLP' as const,
  timezone: 'America/Santiago',
  locale: 'es-CL',
  created_at: '',
  updated_at: '',
};
const policy = { enabled: true, grace_period_days: 14, suspension_days: [30, 90, 180] };

let unmount: (() => void) | null = null;

async function open() {
  const rendered = await render(
    <MemoryRouter>
      <ConfiguracionPage />
    </MemoryRouter>,
  );
  unmount = rendered.unmount;
  await flush();
}

const row = (label: string) =>
  document.querySelector<HTMLButtonElement>(`button[aria-label$=": ${label}"]`)!;
const dialog = () => document.querySelector('[role="dialog"]')!;

beforeEach(() => {
  auth.user = {
    id: 1,
    email: 'ana@example.com',
    full_name: 'Ana',
    is_active: true,
    email_verified: true,
  };
  vi.mocked(getFinancialPreferences).mockResolvedValue(preferences);
  vi.mocked(getAccountDeletionPolicy).mockResolvedValue(policy);
  vi.mocked(closeAccount).mockResolvedValue({
    message: '',
    deletion_requested_at: '',
    deletion_scheduled_for: '2027-03-29T00:00:00Z',
    grace_period_days: 90,
    revoked_sessions: 1,
  });
});

afterEach(() => {
  unmount?.();
  unmount = null;
  document.body.innerHTML = '';
  vi.clearAllMocks();
});

test('suspends for the chosen term only after the confirmation is typed', async () => {
  await open();
  await click(row('Suspender la cuenta'));
  await click(button(dialog(), '90 días'));
  await change(byLabel(dialog(), 'Tu contraseña'), 'Secret123');
  expect(button(dialog(), 'Suspender').disabled).toBe(true);
  await change(byLabel(dialog(), 'Confirmación'), 'SUSPENDER ana@example.com');
  await click(button(dialog(), 'Suspender'));
  await flush();
  expect(closeAccount).toHaveBeenCalledWith('token', {
    current_password: 'Secret123',
    confirmation: 'SUSPENDER ana@example.com',
    suspend_days: 90,
  });
  expect(auth.logout).toHaveBeenCalled();
});

test('deleting sends no term', async () => {
  await open();
  await click(row('Eliminar la cuenta'));
  expect(dialog().textContent).toContain('14 días');
  await change(byLabel(dialog(), 'Tu contraseña'), 'Secret123');
  await change(byLabel(dialog(), 'Confirmación'), 'ELIMINAR ana@example.com');
  await click(button(dialog(), 'Eliminar'));
  await flush();
  expect(closeAccount).toHaveBeenCalledWith('token', {
    current_password: 'Secret123',
    confirmation: 'ELIMINAR ana@example.com',
  });
});

test('suspending and deleting stay blocked while the server has them off', async () => {
  vi.mocked(getAccountDeletionPolicy).mockResolvedValue({ ...policy, enabled: false });
  await open();
  expect(row('Suspender la cuenta').disabled).toBe(true);
  expect(row('Eliminar la cuenta').disabled).toBe(true);
  expect(document.body.textContent).toContain('Todavía no está disponible');
});

test('saves the currency and shows it in its row', async () => {
  vi.mocked(updateFinancialPreferences).mockResolvedValue({
    ...preferences,
    default_currency: 'EUR',
  });
  await open();
  await click(row('Moneda principal'));
  await change(byLabel(dialog(), 'Moneda'), 'EUR');
  await click(button(dialog(), 'Guardar'));
  await flush();
  expect(vi.mocked(updateFinancialPreferences).mock.calls[0]?.[1]).toEqual({
    default_currency: 'EUR',
    timezone: 'America/Santiago',
    locale: 'es-CL',
  });
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(document.querySelector('[role="status"]')?.textContent).toBe('Euro, guardado');
});

test('a failed save keeps the dialog open with what was typed', async () => {
  vi.mocked(updateFinancialPreferences).mockRejectedValue({
    status: 422,
    message: 'Zona horaria inválida',
    field: 'timezone',
  });
  await open();
  await click(row('Moneda principal'));
  await change(byLabel(dialog(), 'Zona horaria'), 'Marte/Base');
  await click(button(dialog(), 'Guardar'));
  await flush();
  expect(dialog().querySelector('[role="alert"]')?.textContent).toBe('Zona horaria inválida');
  expect(byLabel(dialog(), 'Zona horaria').value).toBe('Marte/Base');
  expect(document.activeElement).toBe(byLabel(dialog(), 'Zona horaria'));
});

test('links to the first steps', async () => {
  await open();
  const link = document.querySelector('a[aria-label="Ver de nuevo: Guía de inicio"]');
  expect(link?.getAttribute('href')).toBe('/primeros-pasos');
});
