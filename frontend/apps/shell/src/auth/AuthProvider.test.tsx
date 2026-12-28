// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, expect, test, vi } from 'vitest';
import type { AuthResponse } from '@finance-ready/shared-types';
import { button, byLabel, change, click, flush, render } from '../test/dom';
import { AuthProvider } from './AuthProvider';
import { login as apiLogin, refreshSession, SessionInvalidError } from './authApi';
import { useAuth } from './useAuth';

vi.mock('./authApi', async (original) => ({
  ...(await original<typeof import('./authApi')>()),
  refreshSession: vi.fn(),
  login: vi.fn(),
  logout: vi.fn(() => Promise.resolve()),
}));

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  localStorage.clear();
  document.body.innerHTML = '';
});

function Probe() {
  return <p>{useAuth().isAuthenticated ? 'dentro' : 'fuera'}</p>;
}

test('a network error while refreshing keeps the session; a rejected session ends it', async () => {
  vi.mocked(refreshSession).mockResolvedValueOnce({
    access_token: 't',
    session_expires_at: new Date(Date.now() + 30 * 60_000).toISOString(),
    user: { id: 1 },
  } as AuthResponse);
  const { container, unmount } = await render(
    <AuthProvider>
      <Probe />
    </AuthProvider>,
  );
  await flush();
  const later = async (minutes: number) => {
    vi.spyOn(Date, 'now').mockReturnValue(new Date().getTime() + minutes * 60_000);
    document.dispatchEvent(new Event('keydown'));
    await flush();
  };

  vi.mocked(refreshSession).mockRejectedValueOnce(new TypeError('Failed to fetch'));
  await later(2);
  expect(container.textContent).toContain('dentro');

  vi.mocked(refreshSession).mockRejectedValueOnce(new SessionInvalidError());
  await later(4);
  expect(container.textContent).toContain('Tu sesión expiró');
  unmount();
});

test('an expired session keeps the form mounted until signing in again or out', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const session = () =>
    ({
      access_token: 't',
      session_expires_at: new Date(Date.now() + 30 * 60_000).toISOString(),
      user: { id: 1, email: 'demo@example.com' },
    }) as AuthResponse;
  vi.mocked(refreshSession).mockResolvedValueOnce(session());
  vi.mocked(apiLogin).mockImplementation(async () => session());
  const { container } = await render(
    <AuthProvider>
      <Probe />
      <input />
    </AuthProvider>,
  );
  const field = container.querySelector('input')!;
  await change(field, 'a medio escribir');

  const expire = () => act(async () => void vi.advanceTimersByTime(31 * 60_000));
  await expire();
  expect(field.closest('[inert]')).not.toBeNull();

  await change(byLabel(container, 'Contraseña'), 'clave-de-prueba');
  await click(button(container, 'Entrar'));
  expect(container.textContent).not.toContain('Tu sesión expiró');
  expect(container.querySelector('input')).toBe(field);
  expect(field.value).toBe('a medio escribir');

  await expire();
  await click(button(container, 'Cerrar sesión'));
  expect(container.textContent).toContain('fuera');
});
