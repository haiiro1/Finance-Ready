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
