// @vitest-environment jsdom
import { useState } from 'react';
import { afterEach, expect, test, vi } from 'vitest';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { button, click, flush, render } from '../test/dom';
import { DialogActions, DialogShell } from './DialogShell';
import { MorePage } from './MorePage';
import { ShellLayout } from './ShellLayout';

const logout = vi.hoisted(() => vi.fn());
const desktop = vi.hoisted(() => ({ current: false }));
vi.mock('../auth/useAuth', () => ({
  useAuth: () => ({
    user: { full_name: 'Ana Pérez', email: 'ana@example.com', onboarding_completed: true },
    token: 'token',
    logout,
    updateUser: () => undefined,
  }),
}));
vi.mock('../auth/authApi', () => ({ avatarSrc: () => null, completeOnboarding: vi.fn() }));
vi.mock('../ThemeSwitcher', () => ({ ThemeSwitcher: () => null }));
vi.mock('./useIsDesktop', () => ({ useIsDesktop: () => desktop.current }));

afterEach(() => {
  document.body.innerHTML = '';
  vi.clearAllMocks();
});

let mounts = 0;
function Movements() {
  const [visit] = useState(() => ++mounts);
  return <p data-testid="visit">{visit}</p>;
}

const renderAt = (path: string) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route element={<ShellLayout />}>
          <Route path="/finanzas" element={<Movements />} />
          <Route path="/mas" element={<MorePage />} />
          <Route path="*" element={<p>Otra sección</p>} />
        </Route>
      </Routes>
    </MemoryRouter>,
  );
const tab = (label: string) =>
  [...document.querySelectorAll('#tab-bar a')].find((item) => item.textContent === label)!;

test('marks "Más" as current in the sections that live there', async () => {
  const { unmount } = await renderAt('/reportes');
  expect(tab('Más').getAttribute('aria-current')).toBe('page');
  expect(tab('Inicio').getAttribute('aria-current')).toBeNull();
  unmount();
});

test('"Anotar" opens Movimientos anew even when it is already open', async () => {
  const { unmount } = await renderAt('/finanzas');
  const visit = () => document.querySelector('[data-testid="visit"]')?.textContent;
  const first = visit();
  await click(tab('Movimientos'));
  await flush();
  expect(visit()).toBe(first);
  await click(tab('Anotar'));
  await flush();
  expect(visit()).not.toBe(first);
  unmount();
});

test('"Más" links to the other sections and signs out', async () => {
  const { container, unmount } = await renderAt('/mas');
  await flush();
  const paths = [...container.querySelectorAll('main a')].map((item) => item.getAttribute('href'));
  expect(paths).toEqual([
    '/prestamos-deudas',
    '/suscripciones',
    '/metas',
    '/reportes',
    '/configuracion',
  ]);
  await click(button(container.querySelector('main')!, 'Cerrar sesión'));
  expect(logout).toHaveBeenCalledTimes(1);
  unmount();
});

test('"Más" sends computers to Inicio, since the sidebar has it all', async () => {
  desktop.current = true;
  const { container, unmount } = await renderAt('/mas');
  await flush();
  desktop.current = false;
  expect(container.querySelector('main')?.textContent).toBe('Otra sección');
  unmount();
});

test('a dialog closes, goes back and keeps its actions', async () => {
  const onClose = vi.fn();
  const onBack = vi.fn();
  const { container, unmount } = await render(
    <DialogShell title="Tu cuenta" description="Elige tu banco." onClose={onClose} onBack={onBack}>
      <form>
        <DialogActions>
          <button type="submit">Guardar</button>
        </DialogActions>
      </form>
    </DialogShell>,
  );
  await click(button(container, 'Volver'));
  await click(button(container, 'Cerrar'));
  expect([onBack.mock.calls.length, onClose.mock.calls.length]).toEqual([1, 1]);
  expect(button(container, 'Guardar')).toBeTruthy();
  unmount();
});
