import type { CurrencyCode } from '@finance-ready/shared-types';

const MAX_INTEGER_DIGITS = 15;

export function canonicalMoney(
  raw: string,
  currency: CurrencyCode,
): { value: string | null; error: string | null } {
  const value = raw.trim().replace(',', '.');
  if (!/^\d+(?:\.\d+)?$/.test(value)) {
    return { value: null, error: 'Ingresa un importe decimal sin símbolos ni separadores de miles.' };
  }
  const [rawInteger, rawFraction = ''] = value.split('.');
  const allowedScale = currency === 'CLP' ? 0 : 2;
  if (rawFraction.length > allowedScale) {
    return {
      value: null,
      error: currency === 'CLP' ? 'CLP no admite decimales.' : `${currency} admite hasta 2 decimales.`,
    };
  }
  const integer = rawInteger.replace(/^0+(?=\d)/, '');
  const fraction = rawFraction.replace(/0+$/, '');
  if (integer.length > MAX_INTEGER_DIGITS) {
    return { value: null, error: 'El importe excede el máximo permitido.' };
  }
  if (/^0+$/.test(integer) && (fraction === '' || /^0+$/.test(fraction))) {
    return { value: null, error: 'El importe debe ser mayor que cero.' };
  }
  return { value: fraction ? `${integer}.${fraction}` : integer, error: null };
}

export function formatMoney(amount: string, currency: CurrencyCode): string {
  const [integerPart, fractionPart = ''] = amount.split('.');
  const integer = BigInt(integerPart || '0');
  const grouped = new Intl.NumberFormat('es-CL', { maximumFractionDigits: 0 }).format(integer);
  const symbol =
    new Intl.NumberFormat('es-CL', { style: 'currency', currency })
      .formatToParts(0)
      .find((part) => part.type === 'currency')?.value ?? currency;
  const fraction = fractionPart.replace(/0+$/, '');
  return `${symbol}\u00a0${grouped}${fraction ? `,${fraction}` : ''}`;
}
