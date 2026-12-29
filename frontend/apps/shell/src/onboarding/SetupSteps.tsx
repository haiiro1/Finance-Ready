import { BUTTON_PRIMARY, BUTTON_SECONDARY, BUTTON_TEXT } from '../shell/classes';
import { SETUP_STEPS } from './setupFlow';
import type { SetupStep } from './setupFlow';

const ACTION_LABEL: Record<SetupStep, string> = {
  cuenta: 'Agregar cuenta',
  tarjeta: 'Agregar tarjeta',
  movimiento: 'Anotar movimiento',
};

const SKIP_LABEL: Record<SetupStep, string> = {
  cuenta: 'Saltar',
  tarjeta: 'No tengo tarjeta',
  movimiento: 'Lo haré después',
};

/** What to add next while someone sets up the app. It can be skipped or closed at any point. */
export function SetupSteps({
  step,
  disabled = false,
  onAction,
  onSkip,
  onExit,
}: {
  step: SetupStep;
  disabled?: boolean;
  onAction: () => void;
  onSkip: () => void;
  onExit: () => void;
}) {
  const current = SETUP_STEPS.findIndex((item) => item.value === step);
  const { title, hint } = SETUP_STEPS[current];
  return (
    <section
      aria-label="Configuración inicial"
      className="rounded-2xl bg-card px-5 pb-5 pt-2 sm:px-8 sm:pb-6 sm:pt-4"
    >
      <div className="flex items-center justify-between gap-3">
        <p className="font-medium text-muted-foreground">
          Paso {current + 1} de {SETUP_STEPS.length}
        </p>
        <button type="button" onClick={onExit} className={`-mr-2 px-2 ${BUTTON_TEXT}`}>
          Cerrar
        </button>
      </div>
      <h2 className="text-xl font-semibold sm:text-2xl">{title}</h2>
      <p className="mt-1 text-muted-foreground">{hint}</p>
      <div className="mt-4 flex flex-col gap-3 sm:flex-row">
        <button type="button" onClick={onAction} disabled={disabled} className={BUTTON_PRIMARY}>
          {ACTION_LABEL[step]}
        </button>
        <button type="button" onClick={onSkip} disabled={disabled} className={BUTTON_SECONDARY}>
          {SKIP_LABEL[step]}
        </button>
      </div>
    </section>
  );
}
