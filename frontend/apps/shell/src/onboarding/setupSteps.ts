/**
 * Guided setup after the welcome guide: bank, account, credit card and first movement, in
 * that order. It lives in the URL (`/bancos-tarjetas?configurar=<step>`) so a reload keeps it.
 */
export type SetupStep = 'banco' | 'cuenta' | 'tarjeta' | 'movimiento';

export const SETUP_STEPS: { value: SetupStep; label: string; title: string; hint: string }[] = [
  {
    value: 'banco',
    label: 'Banco',
    title: 'Agrega tu banco',
    hint: 'El banco o emisor donde tienes tus productos. Solo pedimos el nombre.',
  },
  {
    value: 'cuenta',
    label: 'Cuenta',
    title: 'Agrega una cuenta',
    hint: 'Cuenta corriente, vista o ahorro, con el saldo que tiene hoy.',
  },
  {
    value: 'tarjeta',
    label: 'Tarjeta',
    title: 'Agrega una tarjeta',
    hint: 'De crédito o débito. Con las de crédito sabrás cuánto debes y cuándo pagar.',
  },
  {
    value: 'movimiento',
    label: 'Movimiento',
    title: 'Registra tu primer movimiento',
    hint: 'Un ingreso o un gasto reciente. Con eso el dashboard empieza a mostrar tus números.',
  },
];

export function parseSetupStep(value: string | null): SetupStep | null {
  return SETUP_STEPS.some((step) => step.value === value) ? (value as SetupStep) : null;
}

export function nextSetupStep(step: SetupStep): SetupStep | null {
  const index = SETUP_STEPS.findIndex((item) => item.value === step);
  return SETUP_STEPS[index + 1]?.value ?? null;
}
