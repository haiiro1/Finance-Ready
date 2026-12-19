import { afterEach, describe, expect, test, vi } from 'vitest';
import { payLoan } from '../loans/loansApi';
import { createManualFinancialEvent } from './transactionsApi';
import { createFinancialCategory } from './categoriesApi';

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

// Each API module parses errors on its own; all must give the same shape to the UI.
const calls = {
  transactions: () =>
    createManualFinancialEvent('t', {
      kind: 'manual_expense',
      account_id: 1,
      category_id: 1,
      amount: '10.50',
      currency: 'USD',
      occurred_on: '2026-12-12',
      description: 'x',
    }),
  loans: () =>
    payLoan('t', 1, {
      account_id: 1,
      installment_id: 1,
      principal_amount: '100',
      result_category_id: null,
      occurred_on: '2026-12-12',
      description: 'x',
      idempotency_key: 'k',
    }),
  categories: () =>
    createFinancialCategory('t', { name: 'x', type: 'expense', color_token: 'slate' }),
};

afterEach(() => vi.unstubAllGlobals());

describe.each(Object.entries(calls))('%s API errors', (_name, call) => {
  test('domain error keeps code, message and field', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        json(409, {
          detail: {
            code: 'idempotency_conflict',
            message: 'Ya enviada',
            field: 'idempotency_key',
          },
        }),
      ),
    );
    await expect(call()).rejects.toEqual({
      status: 409,
      code: 'idempotency_conflict',
      message: 'Ya enviada',
      field: 'idempotency_key',
    });
  });

  test('FastAPI validation list keeps the message and points to the field', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          json(422, { detail: [{ loc: ['body', 'amount'], msg: 'Invalid decimal' }] }),
        ),
    );
    await expect(call()).rejects.toMatchObject({
      status: 422,
      code: 'validation_error',
      message: 'Invalid decimal',
      field: 'amount',
    });
  });

  test('empty or non JSON 5xx body falls back to a readable message', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(new Response('<html>Bad gateway</html>', { status: 502 })),
    );
    const error = (await call().catch((caught: unknown) => caught)) as {
      status: number;
      message: string;
    };
    expect(error.status).toBe(502);
    expect(error.message).toMatch(/servidor/i);
  });

  test('network failure is reported without a status', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
    await expect(call()).rejects.toMatchObject({ status: null, code: 'network_error' });
  });
});

test('amounts are sent as the same decimal strings', async () => {
  const fetchMock = vi.fn().mockResolvedValue(json(201, {}));
  vi.stubGlobal('fetch', fetchMock);
  await calls.transactions();
  const body = JSON.parse(fetchMock.mock.calls[0][1].body as string) as { amount: unknown };
  expect(body.amount).toBe('10.50');
});

test('a new movement can carry an idempotency key', async () => {
  const fetchMock = vi.fn().mockResolvedValue(json(201, {}));
  vi.stubGlobal('fetch', fetchMock);
  await createManualFinancialEvent(
    't',
    {
      kind: 'manual_income',
      account_id: 1,
      category_id: 1,
      amount: '5',
      currency: 'CLP',
      occurred_on: '2026-12-12',
      description: 'x',
    },
    'key-1',
  );
  const body = JSON.parse(fetchMock.mock.calls[0][1].body as string) as {
    idempotency_key: unknown;
  };
  expect(body.idempotency_key).toBe('key-1');
});
