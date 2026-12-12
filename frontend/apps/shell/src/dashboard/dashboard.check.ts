import { DashboardApiError, getDashboard } from './dashboardApi';
import { formatMoney } from '../transactions/money';

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

// Explicit Vite-browser check; fetch is restored even if an assertion fails.
export async function checkDashboard() {
  const originalFetch = globalThis.fetch;
  const signal = new AbortController().signal;
  try {
    const partial = {
      generated_at: '2026-12-01T12:00:00Z',
      cutoff_on: '2026-12-01',
      from_date: '2026-12-01',
      to_date: '2026-12-01',
      timezone: 'America/Santiago',
      locale: 'es-CL',
      default_currency: 'CLP',
      accounts: [],
      cards: null,
      loans: [],
      activity: null,
      errors: { cards: 'Unavailable', activity: 'Unavailable' },
      schedule_basis: 'current_persisted_schedules',
    };
    globalThis.fetch = async (input, init) => {
      assert(String(input).endsWith('/transactions/dashboard'), 'Unexpected endpoint');
      assert(
        (init?.headers as Record<string, string>).Authorization === 'Bearer test-token',
        'Missing auth',
      );
      assert(
        init?.signal === signal && init.cache === 'no-store',
        'Missing cancellation or cache policy',
      );
      return new Response(JSON.stringify(partial));
    };
    const result = await getDashboard('test-token', signal);
    assert(
      result.cards === null && result.errors.cards === 'Unavailable',
      'Partial failure must stay explicit',
    );
    assert(result.cutoff_on === result.to_date, 'Inconsistent cutoff');
    for (const status of [401, 403, 500]) {
      globalThis.fetch = async () => new Response('', { status });
      let failed = false;
      try {
        await getDashboard('test-token', signal);
      } catch (error) {
        assert(
          error instanceof DashboardApiError && error.status === status,
          'Incorrect HTTP error',
        );
        failed = true;
      }
      assert(failed, 'Expected HTTP failure');
    }
    globalThis.fetch = async () => {
      throw new TypeError('offline');
    };
    let offline = false;
    try {
      await getDashboard('test-token', signal);
    } catch (error) {
      offline = error instanceof DashboardApiError && error.status === null;
    }
    assert(offline, 'Expected network failure');
    const large = formatMoney('9007199254740993123.45', 'USD', 'en-US');
    assert(large.includes('9,007,199,254,740,993,123.45'), 'Monetary precision was lost');
    assert(formatMoney('1234.50', 'USD', 'en-US').includes('1,234.5'), 'Locale not applied');
    return 'Dashboard checks passed';
  } finally {
    globalThis.fetch = originalFetch;
  }
}
