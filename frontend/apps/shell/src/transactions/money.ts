import type { CurrencyCode, FinancialAccount } from '@finance-ready/shared-types';

const MAX_INTEGER_DIGITS = 15;

function decimalSeparatorIndex(value: string, currency: CurrencyCode): number {
  if (currency === 'CLP') return -1;
  const commaIndex = value.lastIndexOf(',');
  if (commaIndex >= 0) return commaIndex;

  const dotIndex = value.lastIndexOf('.');
  if (dotIndex < 0) return -1;
  const decimalDigits = value.length - dotIndex - 1;
  return decimalDigits <= 2 ? dotIndex : -1;
}

export function formatMoneyInput(raw: string, currency: CurrencyCode): string {
  const value = raw.replace(/[^\d.,]/g, '');
  if (!value) return '';

  if (currency === 'CLP') {
    const digits = value.replace(/\D/g, '').replace(/^0+(?=\d)/, '');
    return digits.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  }

  const separatorIndex = value.lastIndexOf(',');
  const hasDecimals = separatorIndex >= 0;
  const integerSource = hasDecimals ? value.slice(0, separatorIndex) : value;
  const fractionSource = hasDecimals ? value.slice(separatorIndex + 1) : '';
  const integer = (integerSource.replace(/\D/g, '') || '0').replace(/^0+(?=\d)/, '');
  const grouped = integer.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  const fraction = fractionSource.replace(/\D/g, '').slice(0, 2);
  return hasDecimals ? `${grouped},${fraction}` : grouped;
}

export function formatCanonicalMoneyInput(value: string, currency: CurrencyCode): string {
  if (!value) return '';
  const [integer, fraction] = value.split('.');
  if (currency === 'CLP') return formatMoneyInput(integer, currency);
  return formatMoneyInput(`${integer},${(fraction ?? '').padEnd(2, '0').slice(0, 2)}`, currency);
}

export function canonicalMoney(
  raw: string,
  currency: CurrencyCode,
  allowZero = false,
): { value: string | null; error: string | null } {
  const localized = raw.trim().replace(/\s/g, '');
  if (!/^[\d.,]+$/.test(localized)) {
    return { value: null, error: 'Escribe un monto válido usando solo números.' };
  }
  if (currency === 'CLP' && localized.includes(',')) {
    return { value: null, error: 'Los montos en CLP no usan decimales.' };
  }

  const separatorIndex = decimalSeparatorIndex(localized, currency);
  const integerSource = separatorIndex >= 0 ? localized.slice(0, separatorIndex) : localized;
  const fractionSource = separatorIndex >= 0 ? localized.slice(separatorIndex + 1) : '';
  const integerDigits = integerSource.replace(/[.,]/g, '');
  const fractionDigits = fractionSource.replace(/[.,]/g, '');
  const value = fractionDigits ? `${integerDigits}.${fractionDigits}` : integerDigits;
  if (!/^\d+(?:\.\d+)?$/.test(value)) {
    return { value: null, error: 'Escribe un monto válido usando solo números.' };
  }
  const [rawInteger, rawFraction = ''] = value.split('.');
  const allowedScale = currency === 'CLP' ? 0 : 2;
  if (rawFraction.length > allowedScale) {
    return {
      value: null,
      error:
        currency === 'CLP'
          ? 'Los montos en CLP no usan decimales.'
          : `Usa hasta 2 decimales para ${currency}.`,
    };
  }
  const integer = rawInteger.replace(/^0+(?=\d)/, '');
  const fraction = rawFraction.replace(/0+$/, '');
  if (integer.length > MAX_INTEGER_DIGITS) {
    return { value: null, error: 'El monto es demasiado grande.' };
  }
  if (!allowZero && /^0+$/.test(integer) && (fraction === '' || /^0+$/.test(fraction))) {
    return { value: null, error: 'El monto debe ser mayor que cero.' };
  }
  return { value: fraction ? `${integer}.${fraction}` : integer, error: null };
}

export function normalizeMoneyInput(
  raw: string,
  currency: CurrencyCode,
  allowZero = false,
): string {
  if (!raw.trim()) return '';
  const parsed = canonicalMoney(raw, currency, allowZero);
  return parsed.value ? formatCanonicalMoneyInput(parsed.value, currency) : raw;
}

export function reformatMoneyInput(
  raw: string,
  currentCurrency: CurrencyCode,
  nextCurrency: CurrencyCode,
  allowZero = false,
): string {
  if (!raw.trim()) return '';
  const parsed = canonicalMoney(raw, currentCurrency, allowZero);
  if (!parsed.value) return '';
  const fraction = parsed.value.split('.')[1] ?? '';
  if (nextCurrency === 'CLP' && /[1-9]/.test(fraction)) return '';
  return formatCanonicalMoneyInput(parsed.value, nextCurrency);
}

export function formatMoney(amount: string, currency: CurrencyCode, locale = 'es-CL'): string {
  const negative = amount.startsWith('-');
  const unsigned = negative || amount.startsWith('+') ? amount.slice(1) : amount;
  const [integerPart, fractionPart = ''] = unsigned.split('.');
  const integer = BigInt(integerPart || '0');
  const grouped = new Intl.NumberFormat(locale, { maximumFractionDigits: 0 }).format(integer);
  const symbol =
    new Intl.NumberFormat(locale, { style: 'currency', currency })
      .formatToParts(0)
      .find((part) => part.type === 'currency')?.value ?? currency;
  // Whole amounts stay short (US$ 20); cents always show two digits (US$ 86,40, not 86,4).
  const trimmed = fractionPart.replace(/0+$/, '');
  const fraction = trimmed ? trimmed.padEnd(2, '0') : '';
  const decimal =
    new Intl.NumberFormat(locale).formatToParts(1.1).find((part) => part.type === 'decimal')
      ?.value ?? ',';
  return `${negative ? '− ' : ''}${symbol}\u00a0${grouped}${fraction ? `${decimal}${fraction}` : ''}`;
}

/** Active accounts to settle a debt: those in its currency first, then the ones that exchange. */
export function accountsFor(
  accounts: FinancialAccount[],
  currency: CurrencyCode,
): FinancialAccount[] {
  const active = accounts.filter((item) => item.archived_at === null);
  return [
    ...active.filter((item) => item.currency === currency),
    ...active.filter((item) => item.currency !== currency),
  ];
}

/** "$ 1.043,49 por USD": the rate behind both amounts, to compare with the bank receipt. */
export function rateLabel(
  paid: string,
  currency: CurrencyCode,
  charged: string,
  chargedCurrency: CurrencyCode,
): string {
  const rate = Number(charged) / Number(paid);
  return rate >= 1
    ? `${formatMoney(rate.toFixed(2), chargedCurrency)} por ${currency}`
    : `${formatMoney((1 / rate).toFixed(2), currency)} por ${chargedCurrency}`;
}
