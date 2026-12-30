import type { SubscriptionFrequency } from '@finance-ready/shared-types';
import type { TransactionsApiError } from '../transactions/transactionsApi';

/** Spanish text for the API's error codes; the backend's own messages are in English. */
export function errorMessage(error: TransactionsApiError): string {
  const messages: Record<string, string> = {
    renewal_not_due: 'Ese cobro ya no es el próximo. Cierra y vuelve a abrir la suscripción.',
    renewal_already_recorded: 'Ese cobro o ese gasto ya quedó registrado en otra renovación.',
    currency_locked: 'La moneda no se puede cambiar después de registrar cobros.',
    currency_mismatch: 'La moneda no coincide con la de la suscripción.',
    account_required: 'Elige la cuenta desde la que salió el pago.',
    category_required: 'Elige una categoría de gasto.',
    subscription_active: 'Pausa o cancela la suscripción antes de archivarla.',
    subscription_cancelled: 'La suscripción está cancelada.',
    subscription_archived: 'La suscripción está archivada.',
    subscription_paused: 'Reanuda la suscripción para registrar cobros.',
    event_already_shared:
      'Ese gasto ya tiene una parte anotada en Deudas. Elige otro o regístralo sin esa parte, para no contar lo mismo dos veces.',
    event_not_linkable: 'Solo puedes vincular gastos o compras con tarjeta.',
    idempotency_conflict: 'Los datos cambiaron desde el intento anterior. Intenta de nuevo.',
    invalid_currency_scale: 'Revisa los decimales del monto.',
    single_instrument: 'Elige una cuenta o una tarjeta, no ambas.',
    participant_archived: 'Esa persona está archivada. Elige otra o vuelve a agregarla.',
    subscription_not_editable: 'La suscripción está cancelada o archivada.',
    reimbursement_exceeds_pending: 'El monto es mayor a lo que falta por pagar.',
  };
  if (messages[error.code]) return messages[error.code];
  if (error.code.endsWith('_not_found') || error.status === 404) {
    return 'Algo que elegiste ya no está disponible. Actualiza la página.';
  }
  if (error.code === 'network_error') return error.message;
  if (error.status === 422) return 'Revisa los datos ingresados.';
  if (error.status !== null && error.status >= 500) {
    return 'El servidor no pudo completar la operación. Intenta de nuevo.';
  }
  return 'No se pudo completar la operación. Intenta de nuevo.';
}

export function frequencyLabel(frequency: SubscriptionFrequency, interval: number): string {
  const units = {
    weekly: ['Semanal', 'semanas'],
    monthly: ['Mensual', 'meses'],
    yearly: ['Anual', 'años'],
  } as const;
  const [single, plural] = units[frequency];
  return interval === 1 ? single : `Cada ${interval} ${plural}`;
}
