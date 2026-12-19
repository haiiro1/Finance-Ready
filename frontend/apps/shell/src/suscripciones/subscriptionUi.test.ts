import { expect, test } from 'vitest';
import { nextCharges, splitPreview } from './subscriptionUi';

test('split preview matches the backend rounding rules', () => {
  expect(splitPreview('10000', 'CLP', 1, [1, 1])).toEqual({
    owner: '3334',
    parts: ['3333', '3333'],
  });
  expect(splitPreview('10000', 'CLP', 0, [1, 1, 1])).toEqual({
    owner: '0',
    parts: ['3334', '3333', '3333'],
  });
  expect(splitPreview('10.00', 'USD', 1, [1, 1])).toEqual({
    owner: '3.34',
    parts: ['3.33', '3.33'],
  });
  expect(splitPreview('9990', 'CLP', 1, [])).toEqual({ owner: '9990', parts: [] });
});

test('next charges clamp month ends and start from today', () => {
  expect(nextCharges('2026-01-31', 'monthly', 1, '2026-02-10')).toEqual([
    '2026-02-28',
    '2026-03-31',
    '2026-04-30',
  ]);
  expect(nextCharges('2027-03-01', 'yearly', 1, '2026-12-12', 2)).toEqual([
    '2027-03-01',
    '2028-03-01',
  ]);
  expect(nextCharges('2026-12-01', 'weekly', 2, '2026-12-12', 2)).toEqual([
    '2026-12-15',
    '2026-12-29',
  ]);
});
