/**
 * Guided setup after the welcome guide: account, card and first movement, in that order.
 * It lives in the URL (`/bancos-tarjetas?configurar=<step>`) so a reload keeps it.
 */
export type SetupStep = 'cuenta' | 'tarjeta' | 'movimiento';

export const SETUP_STEPS: { value: SetupStep; label: string; title: string; hint: string }[] = [
  {
    value: 'cuenta',
    label: 'Cuenta',
    title: 'Agrega una cuenta',
    hint: 'Eliges tu banco y escribes cuánto tiene hoy.',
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
    hint: 'Un ingreso o un gasto reciente. Con eso el inicio empieza a mostrar tus números.',
  },
];

export function parseSetupStep(value: string | null): SetupStep | null {
  return SETUP_STEPS.some((step) => step.value === value) ? (value as SetupStep) : null;
}

export function nextSetupStep(step: SetupStep): SetupStep | null {
  const index = SETUP_STEPS.findIndex((item) => item.value === step);
  return SETUP_STEPS[index + 1]?.value ?? null;
}
