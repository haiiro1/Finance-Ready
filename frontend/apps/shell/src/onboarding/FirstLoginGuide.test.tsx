// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { AuthUser } from '@finance-ready/shared-types';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { button, click, flush, render } from '../test/dom';
import { ShellLayout } from '../shell/ShellLayout';
import { completeOnboarding } from '../auth/authApi';

const auth = vi.hoisted(() => ({
  user: null as AuthUser | null,
  token: 'token',
  logout: () => undefined,
  updateUser: (() => undefined) as (user: AuthUser) => void,
}));
vi.mock('../auth/useAuth', () => ({ useAuth: () => auth }));
vi.mock('../auth/authApi', () => ({ avatarSrc: () => null, completeOnboarding: vi.fn() }));
vi.mock('../ThemeSwitcher', () => ({ ThemeSwitcher: () => null }));

const newUser: AuthUser = {
  id: 1,
  email: 'ana@example.com',
  full_name: 'Ana Pérez',
  is_active: true,
  email_verified: true,
  onboarding_completed: false,
};

function Where() {
  const location = useLocation();
  return <p data-testid="where">{location.pathname + location.search}</p>;
}

let unmount: (() => void) | null = null;

async function renderShell() {
  const rendered = await render(
    <MemoryRouter initialEntries={['/dashboard']}>
      <Routes>
        <Route element={<ShellLayout />}>
          <Route path="*" element={<Where />} />
        </Route>
      </Routes>
    </MemoryRouter>,
  );
  unmount = rendered.unmount;
  return rendered;
}

const guide = () => document.querySelector('[role="dialog"]');
const where = () => document.querySelector('[data-testid="where"]')?.textContent;

beforeEach(() => {
  auth.user = { ...newUser };
  auth.updateUser = vi.fn();
  vi.mocked(completeOnboarding).mockResolvedValue({ ...newUser, onboarding_completed: true });
});

afterEach(() => {
  unmount?.();
  unmount = null;
  document.body.innerHTML = '';
  vi.clearAllMocks();
});

test('greets a new user and walks through the sections', async () => {
  await renderShell();
  expect(guide()?.textContent).toContain('Hola, Ana');
  await click(button(document, 'Empezar'));
  expect(guide()?.textContent).toContain('Las secciones de la app');
  expect(guide()?.textContent).toContain('Cuentas y tarjetas');
  expect(guide()?.textContent).toContain('Suscripciones');
  await click(button(document, 'Atrás'));
  expect(guide()?.textContent).toContain('Hola, Ana');
});

test('skipping hides the guide and saves it as done', async () => {
  await renderShell();
  await click(button(document, 'Omitir guía'));
  await flush();
  expect(guide()).toBeNull();
  expect(completeOnboarding).toHaveBeenCalledWith('token');
  expect(auth.updateUser).toHaveBeenCalledWith(
    expect.objectContaining({ onboarding_completed: true }),
  );
});

test('Escape skips, but a click on the backdrop does not', async () => {
  await renderShell();
  await click(guide()!);
  expect(guide()).not.toBeNull();
  await act(async () => {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
  });
  await flush();
  expect(guide()).toBeNull();
  expect(completeOnboarding).toHaveBeenCalledTimes(1);
});

test('the last step starts the guided setup in Cuentas y tarjetas', async () => {
  await renderShell();
  await click(button(document, 'Empezar'));
  await click(button(document, 'Siguiente'));
  expect(guide()?.textContent).toContain('Configura lo básico');
  expect(guide()?.textContent).toContain('Registra tu primer movimiento');
  await click(button(document, 'Empezar configuración'));
  await flush();
  expect(guide()).toBeNull();
  expect(where()).toBe('/bancos-tarjetas?configurar=cuenta');
  expect(completeOnboarding).toHaveBeenCalledTimes(1);
});

test('finishing later stays on the current page', async () => {
  await renderShell();
  await click(button(document, 'Empezar'));
  await click(button(document, 'Siguiente'));
  await click(button(document, 'Lo haré después'));
  await flush();
  expect(guide()).toBeNull();
  expect(where()).toBe('/dashboard');
});

test('stays hidden when saving fails', async () => {
  vi.mocked(completeOnboarding).mockRejectedValue(new Error('offline'));
  await renderShell();
  await click(button(document, 'Omitir guía'));
  await flush();
  expect(guide()).toBeNull();
  expect(auth.updateUser).not.toHaveBeenCalled();
});

test('does not appear once completed', async () => {
  auth.user = { ...newUser, onboarding_completed: true };
  await renderShell();
  expect(guide()).toBeNull();
});
