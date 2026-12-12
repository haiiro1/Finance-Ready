export type PeriodPreset = 'month' | 'previous' | 'quarter' | 'year' | 'custom';

export type Period = { from: string; to: string };

function iso(year: number, month: number, day: number): string {
  // month is 0-based and may overflow; Date.UTC normalizes it.
  return new Date(Date.UTC(year, month, day)).toISOString().slice(0, 10);
}

/** Whole calendar periods relative to `today` (YYYY-MM-DD in the user's financial timezone). */
export function presetPeriod(preset: Exclude<PeriodPreset, 'custom'>, today: string): Period {
  const [year, month] = today.split('-').map(Number);
  const m = month - 1;
  switch (preset) {
    case 'month':
      return { from: iso(year, m, 1), to: iso(year, m + 1, 0) };
    case 'previous':
      return { from: iso(year, m - 1, 1), to: iso(year, m, 0) };
    case 'quarter':
      return { from: iso(year, m - 2, 1), to: iso(year, m + 1, 0) };
    case 'year':
      return { from: iso(year, 0, 1), to: iso(year, 11, 31) };
  }
}

export function localToday(): string {
  const now = new Date();
  return iso(now.getFullYear(), now.getMonth(), now.getDate());
}

export function formatDay(value: string): string {
  return new Intl.DateTimeFormat('es-CL', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(new Date(`${value}T12:00:00`));
}
