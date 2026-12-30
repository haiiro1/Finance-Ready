/**
 * Guided setup after the first steps: account, card and first movement, in that order.
 * It lives in the URL (`/bancos-tarjetas?configurar=<step>`) so a reload keeps it.
 */
export type SetupStep = 'cuenta' | 'tarjeta' | 'movimiento';

export const SETUP_STEPS: { value: SetupStep; title: string; hint: string }[] = [
  {
    value: 'cuenta',
    title: 'Agrega una cuenta',
    hint: 'Eliges tu banco y escribes cuánto tiene hoy.',
  },
  {
    value: 'tarjeta',
    title: 'Agrega una tarjeta de crédito',
    hint: 'Sabrás cuánto debes y cuándo pagar. La de débito ya va incluida en tu cuenta.',
  },
  {
    value: 'movimiento',
    title: 'Anota tu primer movimiento',
    hint: 'Un ingreso o un gasto reciente. Así Inicio empieza a mostrar tus números.',
  },
];

export function parseSetupStep(value: string | null): SetupStep | null {
  return SETUP_STEPS.some((step) => step.value === value) ? (value as SetupStep) : null;
}

export function nextSetupStep(step: SetupStep): SetupStep | null {
  const index = SETUP_STEPS.findIndex((item) => item.value === step);
  return SETUP_STEPS[index + 1]?.value ?? null;
}
