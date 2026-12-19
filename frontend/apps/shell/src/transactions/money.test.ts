import { describe, expect, test } from 'vitest';
import {
  canonicalMoney,
  formatCanonicalMoneyInput,
  formatMoney,
  formatMoneyInput,
  reformatMoneyInput,
} from './money';

describe('canonicalMoney', () => {
  test('CLP has no decimals and drops thousands separators', () => {
    expect(canonicalMoney('1.250.000', 'CLP')).toEqual({ value: '1250000', error: null });
    expect(canonicalMoney('1250,5', 'CLP').value).toBeNull();
  });

  test.each(['USD', 'EUR'] as const)(
    '%s accepts up to 2 decimals with comma or dot',
    (currency) => {
      expect(canonicalMoney('1.250,50', currency).value).toBe('1250.5');
      expect(canonicalMoney('49.99', currency).value).toBe('49.99');
      expect(canonicalMoney('0,05', currency).value).toBe('0.05');
      expect(canonicalMoney('1,234', currency).value).toBeNull();
    },
  );

  test('keeps amounts beyond float precision as exact strings', () => {
    // 999999999999999.99 is not representable as a double; a Number round trip would change it.
    expect(Number('999999999999999.99').toString()).not.toBe('999999999999999.99');
    expect(canonicalMoney('999.999.999.999.999,99', 'USD').value).toBe('999999999999999.99');
  });

  test('rejects zero, letters and oversized amounts', () => {
    expect(canonicalMoney('0', 'CLP').value).toBeNull();
    expect(canonicalMoney('0', 'CLP', true).value).toBe('0');
    expect(canonicalMoney('12a', 'USD').value).toBeNull();
    expect(canonicalMoney('1234567890123456', 'CLP').error).toBe('El monto es demasiado grande.');
  });
});

describe('formatMoney', () => {
  test('formats decimal strings without converting them to number', () => {
    expect(formatMoney('1250000', 'CLP')).toBe('$ 1.250.000');
    expect(formatMoney('-86.40', 'USD')).toBe('− US$ 86,40');
    expect(formatMoney('0.10', 'EUR')).toBe('EUR\u00a00,10');
    expect(formatMoney('20.00', 'USD')).toBe('US$\u00a020');
    expect(formatMoney('999999999999999.99', 'EUR')).toBe('EUR 999.999.999.999.999,99');
  });
});

describe('money inputs', () => {
  test('format while typing and round trip from canonical values', () => {
    expect(formatMoneyInput('1250000', 'CLP')).toBe('1.250.000');
    expect(formatMoneyInput('1250,505', 'USD')).toBe('1.250,50');
    expect(formatCanonicalMoneyInput('1250.5', 'EUR')).toBe('1.250,50');
  });

  test('switching to CLP drops values that need decimals', () => {
    expect(reformatMoneyInput('10,50', 'USD', 'CLP')).toBe('');
    expect(reformatMoneyInput('10,00', 'USD', 'CLP')).toBe('10');
  });
});
