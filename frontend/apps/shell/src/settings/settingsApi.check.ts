import type { FinancialPreferences } from '@finance-ready/shared-types';
import {
  getFinancialPreferences,
  updateFinancialPreferences,
  type SettingsApiError,
} from './settingsApi';

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

// Run explicitly in the Vite development browser; no runner dependency or real HTTP requests.
export async function checkSettingsApi() {
  const originalFetch = globalThis.fetch;
  const signal = new AbortController().signal;
  const preferences: FinancialPreferences = {
    id: 1,
    default_currency: 'CLP',
    timezone: 'America/Santiago',
    locale: 'es-CL',
    created_at: '2026-12-01T00:00:00Z',
    updated_at: '2026-12-01T00:00:00Z',
  };
  try {
    const requests: RequestInit[] = [];
    globalThis.fetch = async (_input, init) => {
      requests.push(init ?? {});
      return new Response(JSON.stringify(preferences));
    };
    const loaded = await getFinancialPreferences('test-token', signal);
    assert(loaded.default_currency === 'CLP', 'GET must preserve the saved currency');
    const getRequest = requests[0];
    assert(getRequest?.method === 'GET', 'Loading must use GET');
    assert(
      (getRequest.headers as Record<string, string>).Authorization === 'Bearer test-token',
      'Missing auth',
    );
    await updateFinancialPreferences(
      'test-token',
      {
        default_currency: 'USD',
        timezone: 'UTC',
        locale: 'en-US',
      },
      signal,
    );
    const patchRequest = requests[1];
    assert(patchRequest?.method === 'PATCH', 'Saving must use PATCH');
    const payload = JSON.parse(String(patchRequest.body)) as Record<string, unknown>;
    assert(
      Object.keys(payload).sort().join(',') === 'default_currency,locale,timezone',
      'Unsupported fields',
    );

    async function expectError(status: number | null, field: string | null) {
      let caught = false;
      try {
        await getFinancialPreferences('test-token', signal);
      } catch (failure) {
        const error = failure as SettingsApiError;
        assert(error.status === status && error.field === field, 'Incorrect error contract');
        assert(error.message.length > 0, 'Missing error message');
        caught = true;
      }
      assert(caught, 'Expected failure, received success');
    }

    for (const status of [401, 403, 500]) {
      globalThis.fetch = async () => new Response('not json', { status });
      await expectError(status, null);
    }
    globalThis.fetch = async () =>
      new Response(
        JSON.stringify({
          detail: [{ loc: ['body', 'timezone'], msg: 'Invalid IANA timezone' }],
        }),
        { status: 422 },
      );
    await expectError(422, 'timezone');
    globalThis.fetch = async () => {
      throw new TypeError('offline');
    };
    await expectError(null, null);
    globalThis.fetch = async () => new Response('{}');
    await expectError(200, null);
    return 'Settings API checks passed';
  } finally {
    globalThis.fetch = originalFetch;
  }
}
