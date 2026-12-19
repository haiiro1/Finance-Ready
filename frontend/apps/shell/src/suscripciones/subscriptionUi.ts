import { useRef } from 'react';
import type { TransactionsApiError } from '../transactions/transactionsApi';

export const INPUT_CLASS =
  'h-10 w-full rounded-lg border border-input bg-background px-3 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-60';
export const SECONDARY_BUTTON =
  'inline-flex h-10 items-center justify-center rounded-lg border border-input px-3.5 text-sm font-semibold text-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50';
export const PRIMARY_BUTTON =
  'inline-flex h-10 items-center justify-center rounded-lg bg-primary px-4 text-sm font-bold text-primary-foreground hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50';

export function asApiError(error: unknown): TransactionsApiError {
  if (error !== null && typeof error === 'object' && 'code' in error) {
    return error as TransactionsApiError;
  }
  return { status: null, code: 'unexpected_error', message: '', field: null };
}

export function createKey(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') return globalThis.crypto.randomUUID();
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

/** Same intent keeps the same idempotency key, so a retry after a lost response is not duplicated. */
export function useIdempotencyKey() {
  const attempt = useRef<{ fingerprint: string; key: string } | null>(null);
  return (payload: unknown) => {
    const fingerprint = JSON.stringify(payload);
    if (attempt.current?.fingerprint !== fingerprint) {
      attempt.current = { fingerprint, key: createKey() };
    }
    return attempt.current.key;
  };
}

export function formatDate(value: string, withYear = false): string {
  const date = new Date(`${value}T12:00:00`);
  const sameYear = date.getFullYear() === new Date().getFullYear();
  return new Intl.DateTimeFormat('es-CL', {
    day: 'numeric',
    month: 'short',
    ...(withYear || !sameYear ? { year: 'numeric' } : {}),
  }).format(date);
}

export function localToday(): string {
  const now = new Date();
  const offset = now.getTimezoneOffset() * 60000;
  return new Date(now.getTime() - offset).toISOString().slice(0, 10);
}

/** Whole days from `from` to `to`, both YYYY-MM-DD. */
export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

export function relativeDay(days: number): string {
  if (days === 0) return 'hoy';
  if (days === 1) return 'mañana';
  if (days < 0) return days === -1 ? 'ayer' : `hace ${-days} días`;
  return `en ${days} días`;
}

const MINOR_DIGITS: Record<string, number> = { CLP: 0 };

function toMinor(amount: string, digits: number): bigint {
  const [whole, fraction = ''] = amount.replace('-', '').split('.');
  return BigInt(whole + fraction.padEnd(digits, '0').slice(0, digits));
}

function fromMinor(value: bigint, digits: number): string {
  if (!digits) return value.toString();
  const text = value.toString().padStart(digits + 1, '0');
  return `${text.slice(0, -digits)}.${text.slice(-digits)}`;
}

/**
 * Preview of the backend's split (subscriptions/sharing.py `split`): each part is rounded down
 * to the currency unit; the residue stays with the owner, or goes to the first participants
 * when the owner pays nothing. The backend still computes the real amounts when a charge is paid.
 */
export function splitPreview(
  amount: string,
  currency: string,
  ownerWeight: number,
  weights: number[],
): { owner: string; parts: string[] } {
  const digits = MINOR_DIGITS[currency] ?? 2;
  const total = toMinor(amount, digits);
  const sum = BigInt(ownerWeight + weights.reduce((a, b) => a + b, 0));
  if (!sum || !weights.length) return { owner: fromMinor(total, digits), parts: [] };
  const parts = weights.map((weight) => (total * BigInt(weight)) / sum);
  let residue = total - parts.reduce((a, b) => a + b, 0n);
  if (ownerWeight === 0) {
    for (let index = 0; residue > 0n; index = (index + 1) % parts.length, residue -= 1n) {
      parts[index] += 1n;
    }
  }
  return {
    owner: fromMinor(ownerWeight === 0 ? 0n : residue, digits),
    parts: parts.map((part) => fromMinor(part, digits)),
  };
}

/** Next `count` charge dates from today, mirroring the backend calendar (month ends clamp). */
export function nextCharges(
  anchor: string,
  frequency: 'weekly' | 'monthly' | 'yearly',
  interval: number,
  today: string,
  count = 3,
): string[] {
  const [y, m, d] = anchor.split('-').map(Number);
  const at = (step: number): string => {
    if (frequency === 'weekly') {
      return new Date(Date.UTC(y, m - 1, d + step * 7 * interval)).toISOString().slice(0, 10);
    }
    const months = m - 1 + step * interval * (frequency === 'yearly' ? 12 : 1);
    const year = y + Math.floor(months / 12);
    const month = ((months % 12) + 12) % 12;
    const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
    return new Date(Date.UTC(year, month, Math.min(d, last))).toISOString().slice(0, 10);
  };
  let step = 0;
  // Walk back to the first charge on or after today, whether the anchor is past or future.
  while (step > -5000 && at(step - 1) >= today) step -= 1;
  while (at(step) < today) step += 1;
  return Array.from({ length: count }, (_, index) => at(step + index));
}
