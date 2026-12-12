import { expect, test } from 'vitest';
import { sumAmounts } from './cardReadings';
import { checkCardReadings } from './cardReadings.check';

test('card reading helpers', () => checkCardReadings());

test('totals are exact where float addition is not', () => {
  expect(0.1 + 0.2).not.toBe(0.3);
  expect(sumAmounts(['0.1', '0.2'])).toBe('0.3');
  expect(sumAmounts(['999999999999999.99', '0.01'])).toBe('1000000000000000');
});
