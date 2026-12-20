import { SETUP_STEPS } from './setupSteps';
import type { SetupStep } from './setupSteps';

const ACTION_LABEL: Record<SetupStep, string> = {
  banco: 'Agregar banco',
  cuenta: 'Agregar cuenta',
  tarjeta: 'Agregar tarjeta',
  movimiento: 'Registrar movimiento',
};

const SKIP_LABEL: Record<SetupStep, string> = {
  banco: 'Saltar',
  cuenta: 'Saltar',
  tarjeta: 'No tengo tarjeta',
  movimiento: 'Lo haré después',
};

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
      className="rounded-xl border border-teal-200 bg-teal-50/60 p-4 dark:border-teal-900 dark:bg-teal-950/20"
    >
      <div className="flex items-start justify-between gap-3">
        <ol className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs font-semibold">
          {SETUP_STEPS.map((item, index) => (
            <li key={item.value} className="flex items-center gap-2">
              {index > 0 && <span className="h-px w-4 bg-border" aria-hidden="true" />}
              <span
                aria-current={index === current ? 'step' : undefined}
                className={`flex items-center gap-1.5 ${
                  index === current
                    ? 'text-teal-700 dark:text-teal-300'
                    : index < current
                      ? 'text-foreground'
                      : 'text-muted-foreground'
                }`}
              >
                <span
                  className={`grid h-5 w-5 place-items-center rounded-full text-[11px] ${
                    index < current
                      ? 'bg-teal-600 text-white'
                      : index === current
                        ? 'border-2 border-teal-600'
                        : 'border border-border'
                  }`}
                  aria-hidden="true"
                >
                  {index < current ? '✓' : index + 1}
                </span>
                {item.label}
              </span>
            </li>
          ))}
        </ol>
        <button
          type="button"
          onClick={onExit}
          className="shrink-0 rounded-md px-2 py-1 text-xs font-semibold text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          Salir de la configuración
        </button>
      </div>
      <div className="mt-3 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 className="text-base font-bold text-foreground">
            Paso {current + 1} de {SETUP_STEPS.length}: {title}
          </h2>
          <p className="mt-0.5 text-sm text-muted-foreground">{hint}</p>
        </div>
        <div className="flex shrink-0 gap-2">
          <button
            type="button"
            onClick={onSkip}
            disabled={disabled}
            className="inline-flex h-9 items-center rounded-lg border bg-card px-4 text-sm font-semibold text-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
          >
            {SKIP_LABEL[step]}
          </button>
          <button
            type="button"
            onClick={onAction}
            disabled={disabled}
            className="inline-flex h-9 items-center rounded-lg bg-primary px-4 text-sm font-bold text-primary-foreground hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
          >
            {ACTION_LABEL[step]}
          </button>
        </div>
      </div>
    </section>
  );
}
