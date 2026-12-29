// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { AuthUser } from '@finance-ready/shared-types';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { button, click, flush, render } from '../test/dom';
import { ShellLayout } from '../shell/ShellLayout';
import { completeOnboarding } from '../auth/authApi';
import { FirstStepsPage } from './FirstStepsPage';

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

async function open(path = '/dashboard') {
  const rendered = await render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route element={<ShellLayout />}>
          <Route path="/primeros-pasos" element={<FirstStepsPage />} />
          <Route path="*" element={<Where />} />
        </Route>
      </Routes>
    </MemoryRouter>,
  );
  unmount = rendered.unmount;
  await flush();
  return rendered.container;
}

const title = () => document.querySelector('main h1')?.textContent;
const where = () => document.querySelector('[data-testid="where"]')?.textContent;
const choice = (text: string) =>
  [...document.querySelectorAll('main button')].find((item) => item.textContent?.includes(text))!;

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

test('a new user starts there, with Inicio marked in the menu', async () => {
  await open();
  expect(title()).toBe('Partamos por lo que tienes');
  expect(document.querySelector('#tab-bar [aria-current="page"]')?.textContent).toBe('Inicio');
  expect(completeOnboarding).not.toHaveBeenCalled();
});

test('other sections open as usual for a new user', async () => {
  await open('/reportes');
  expect(where()).toBe('/reportes');
});

test.each([
  ['Una cuenta del banco', '/bancos-tarjetas?configurar=cuenta'],
  ['Una tarjeta', '/bancos-tarjetas?configurar=tarjeta'],
  ['Plata en efectivo', '/bancos-tarjetas?agregar=efectivo'],
])('"%s" opens its form and saves that the user has been here', async (text, path) => {
  await open();
  await click(choice(text));
  await flush();
  expect(where()).toBe(path);
  expect(completeOnboarding).toHaveBeenCalledWith('token');
  expect(auth.updateUser).toHaveBeenCalledWith(
    expect.objectContaining({ onboarding_completed: true }),
  );
});

test('looking around first reaches Inicio even when saving fails', async () => {
  vi.mocked(completeOnboarding).mockRejectedValue(new Error('offline'));
  const container = await open();
  await click(button(container.querySelector('main')!, 'Prefiero mirar primero'));
  await flush();
  expect(where()).toBe('/dashboard');
  expect(auth.updateUser).not.toHaveBeenCalled();
});

test('anyone can open it again without saving it twice', async () => {
  auth.user = { ...newUser, onboarding_completed: true };
  const container = await open('/primeros-pasos');
  expect(title()).toBe('Partamos por lo que tienes');
  await click(button(container.querySelector('main')!, 'Prefiero mirar primero'));
  await flush();
  expect(where()).toBe('/dashboard');
  expect(completeOnboarding).not.toHaveBeenCalled();
});
