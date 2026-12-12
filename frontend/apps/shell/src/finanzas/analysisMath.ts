/** Exact decimal-string helpers for bar widths; amounts never become floats. */
function decimalToScaled(value: string): bigint {
  const negative = value.startsWith('-');
  const unsigned = negative || value.startsWith('+') ? value.slice(1) : value;
  const [integer, fraction = ''] = unsigned.split('.');
  const scaled = BigInt(integer || '0') * 10_000n + BigInt(fraction.padEnd(4, '0').slice(0, 4));
  return negative ? -scaled : scaled;
}

function magnitude(value: string): bigint {
  const scaled = decimalToScaled(value);
  return scaled < 0n ? -scaled : scaled;
}

export function maxMagnitude(values: string[]): bigint {
  return values.reduce((maximum, value) => {
    const current = magnitude(value);
    return current > maximum ? current : maximum;
  }, 0n);
}

export function compareMagnitude(left: string, right: string): number {
  const leftValue = magnitude(left);
  const rightValue = magnitude(right);
  if (leftValue === rightValue) return 0;
  return leftValue > rightValue ? 1 : -1;
}

export function visualPercentage(value: string, maximum: bigint): string {
  const current = magnitude(value);
  if (current === 0n || maximum === 0n) return '0%';
  const percentage = (current * 100n) / maximum;
  return `${percentage === 0n ? 1n : percentage}%`;
}

export function formatMonth(value: string): string {
  const [year, rawMonth] = value.split('-');
  const month = Number(rawMonth);
  const labels = [
    'enero',
    'febrero',
    'marzo',
    'abril',
    'mayo',
    'junio',
    'julio',
    'agosto',
    'septiembre',
    'octubre',
    'noviembre',
    'diciembre',
  ];
  return month >= 1 && month <= 12 ? `${labels[month - 1]} ${year}` : value;
}
