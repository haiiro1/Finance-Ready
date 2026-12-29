/** The same day `months` later (or earlier), clamped to the length of that month. */
export function shiftMonths(value: string, months: number): string {
  const [year, month, day] = value.split('-').map(Number);
  const index = year * 12 + month - 1 + months;
  const targetYear = Math.floor(index / 12);
  const targetMonth = index - targetYear * 12 + 1;
  const lastDay = new Date(targetYear, targetMonth, 0).getDate();
  return `${targetYear}-${String(targetMonth).padStart(2, '0')}-${String(Math.min(day, lastDay)).padStart(2, '0')}`;
}

/** Exact `amount × count` for a canonical amount with up to two decimals. */
export function timesAmount(amount: string, count: number): string {
  const [whole, fraction = ''] = amount.split('.');
  const cents = (BigInt(whole + fraction.padEnd(2, '0')) * BigInt(count))
    .toString()
    .padStart(3, '0');
  const decimals = cents.slice(-2).replace(/0+$/, '');
  return decimals ? `${cents.slice(0, -2)}.${decimals}` : cents.slice(0, -2);
}
