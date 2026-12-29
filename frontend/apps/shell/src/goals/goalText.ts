import type { CurrencyCode, Goal } from '@finance-ready/shared-types';
import { isPositiveAmount, subtractAmounts } from '../cards/cardReadings';
import { formatDate } from '../suscripciones/subscriptionUi';
import { formatMoney } from '../transactions/money';
import type { TransactionsApiError } from '../transactions/transactionsApi';

/** Spanish text for the API's error codes; the backend's own messages are in English. */
export function goalError(error: TransactionsApiError): string {
  const messages: Record<string, string> = {
    withdrawal_exceeds_saved: 'No puedes sacar más de lo que llevas ahorrado en esta meta.',
    currency_locked: 'La moneda no se puede cambiar cuando ya hay aportes.',
    currency_mismatch: 'La cuenta debe estar en la misma moneda que la meta.',
    target_date_past: 'Elige una fecha que todavía no llegue.',
    date_in_future: 'La fecha no puede ser posterior a hoy.',
    goal_archived: 'La meta está archivada. Restáurala para cambiarla.',
    goal_account_archived: 'La cuenta de la meta está archivada. Edita la meta y elige otra.',
    goal_limit_reached: 'Llegaste al máximo de 200 metas.',
    contribution_limit_reached: 'Esta meta llegó al máximo de aportes.',
    contribution_reconciled:
      'Este movimiento ya está marcado como revisado. Anota el movimiento contrario.',
    idempotency_conflict: 'Los datos cambiaron desde el intento anterior. Intenta de nuevo.',
    invalid_currency_scale: 'Revisa los decimales del monto.',
  };
  if (messages[error.code]) return messages[error.code];
  if (error.code === 'network_error') return error.message;
  if (error.status === 404) return 'Algo que elegiste ya no está disponible. Actualiza la página.';
  if (error.status === 422) return 'Revisa los datos ingresados.';
  if (error.status === 429) return 'Hiciste muchos cambios seguidos. Espera un minuto.';
  return 'No se pudo completar la operación. Intenta de nuevo.';
}

/** Monthly contributions that still fit before the date, same rule as `months_left` in the API. */
function monthsLeft(today: string, targetOn: string): number {
  const [y, m, d] = today.split('-').map(Number);
  const [ty, tm, td] = targetOn.split('-').map(Number);
  return Math.max(1, (ty - y) * 12 + tm - m + (td > d ? 1 : 0));
}

/** What to set aside each month, rounded up. Only a preview: the API sends the saved goal's. */
export function monthlyPreview(
  remaining: string,
  currency: CurrencyCode,
  today: string,
  targetOn: string,
): string {
  const digits = currency === 'CLP' ? 0 : 2;
  const [whole, fraction = ''] = remaining.split('.');
  const months = BigInt(monthsLeft(today, targetOn));
  const minor = BigInt(whole + fraction.padEnd(digits, '0').slice(0, digits));
  const text = ((minor + months - 1n) / months).toString().padStart(digits + 1, '0');
  return digits ? `${text.slice(0, -digits)}.${text.slice(-digits)}` : text;
}

/** How the goal is going, in words: the bar alone would depend on telling its colors apart. */
export function goalNews(goal: Goal): { text: string; tone: 'ok' | 'behind' | 'overdue' } {
  const money = (amount: string) => formatMoney(amount, goal.currency);
  if (!isPositiveAmount(goal.remaining_amount)) return { text: 'Lograda', tone: 'ok' };
  const missing = `Te faltan ${money(goal.remaining_amount)}`;
  if (!goal.target_on || !goal.pace) return { text: missing, tone: 'ok' };
  if (goal.pace === 'overdue')
    return { text: `Venció el ${formatDate(goal.target_on)}. ${missing}`, tone: 'overdue' };
  const step =
    goal.monthly_amount === goal.remaining_amount
      ? `${missing} antes del ${formatDate(goal.target_on)}`
      : `Aparta ${money(goal.monthly_amount ?? '0')} al mes`;
  const ahead = subtractAmounts(goal.saved_amount, goal.expected_amount ?? '0');
  if (goal.pace === 'behind')
    return { text: `Vas ${money(ahead.replace('-', ''))} atrás. ${step}`, tone: 'behind' };
  return {
    text: `${isPositiveAmount(ahead) ? `Vas ${money(ahead)} adelante` : 'Vas al día'}. ${step}`,
    tone: 'ok',
  };
}
