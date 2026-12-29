import type { CurrencyCode, SharedPart } from '@finance-ready/shared-types';
import { isPositiveAmount, subtractAmounts } from '../cards/cardReadings';
import { canonicalMoney } from './money';

export type SharedPartDraft = { on: boolean; person: string; amount: string };

export const EMPTY_SHARED_PART: SharedPartDraft = { on: false, person: '', amount: '' };

/** The part of an expense someone else owes, checked against the canonical total. */
export function parseSharedPart(
  draft: SharedPartDraft,
  total: string,
  currency: CurrencyCode,
): { shared?: SharedPart; error?: string } {
  if (!draft.on) return {};
  if (!draft.person.trim()) return { error: 'Escribe de quién es la otra parte.' };
  if (!draft.amount.trim()) return { error: `Escribe cuánto te debe ${draft.person.trim()}.` };
  const parsed = canonicalMoney(draft.amount, currency);
  if (!parsed.value) return { error: parsed.error ?? 'Revisa cuánto te debe.' };
  if (isPositiveAmount(subtractAmounts(parsed.value, total))) {
    return { error: 'Lo que te debe no puede ser más que el total del gasto.' };
  }
  return { shared: { person: draft.person.trim(), amount: parsed.value } };
}
