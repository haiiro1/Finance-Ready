// @vitest-environment jsdom
import { afterEach, expect, test, vi } from 'vitest';
import type { AuthResponse } from '@finance-ready/shared-types';
import { flush, render } from '../test/dom';
import { AuthProvider } from './AuthProvider';
import { refreshSession, SessionInvalidError } from './authApi';
import { useAuth } from './useAuth';

vi.mock('./authApi', async (original) => ({
  ...(await original<typeof import('./authApi')>()),
  refreshSession: vi.fn(),
  logout: vi.fn(() => Promise.resolve()),
}));

afterEach(() => {
  vi.useRealTimers();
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
  const { container } = await render(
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
  expect(container.textContent).toContain('fuera');
});
