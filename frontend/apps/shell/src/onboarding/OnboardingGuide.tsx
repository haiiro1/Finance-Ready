import { useEffect, useId, useRef, useState } from 'react';
import type { ReactNode, SVGProps } from 'react';

export type OnboardingSection = {
  label: string;
  path: string;
  icon: (props: SVGProps<SVGSVGElement>) => ReactNode;
};

/** What the last step can open in Bancos y tarjetas (`/bancos-tarjetas?agregar=<value>`). */
export type FirstProduct = 'banco' | 'cuenta' | 'tarjeta';

const SECTION_HINTS: Record<string, string> = {
  '/dashboard': 'Tu resumen del mes: saldos, próximos pagos y alertas.',
  '/finanzas': 'Registra ingresos y gastos, y revisa en qué se va tu dinero.',
  '/bancos-tarjetas': 'Tus cuentas, billeteras y tarjetas de crédito en un solo lugar.',
  '/prestamos-deudas': 'Créditos y deudas con sus cuotas y lo que te falta por pagar.',
  '/suscripciones': 'Pagos recurrentes como streaming o servicios, y gastos compartidos.',
  '/reportes': 'Cómo evolucionan tus finanzas y qué viene en los próximos meses.',
  '/configuracion': 'Tu perfil, moneda, categorías y la seguridad de tu cuenta.',
};

const FIRST_PRODUCTS: { value: FirstProduct; title: string; hint: string }[] = [
  {
    value: 'banco',
    title: 'Un banco',
    hint: 'El banco o emisor donde tienes tus productos. Solo pedimos el nombre.',
  },
  {
    value: 'cuenta',
    title: 'Una cuenta',
    hint: 'Cuenta corriente, vista, ahorro o efectivo, con su saldo inicial.',
  },
  {
    value: 'tarjeta',
    title: 'Una tarjeta de crédito',
    hint: 'Necesita su banco emisor: si aún no tienes uno, partimos por ahí.',
  },
];

const STEP_COUNT = 3;

/**
 * First-login guide. `onSkip` and `onFinish` both end it for good; the parent persists that.
 * Escape counts as skipping. A click on the backdrop does nothing, so it cannot end by accident.
 */
export function OnboardingGuide({
  userName,
  sections,
  onSkip,
  onFinish,
}: {
  userName: string;
  sections: OnboardingSection[];
  onSkip: () => void;
  onFinish: (product: FirstProduct | null) => void;
}) {
  const [step, setStep] = useState(0);
  const titleId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    dialogRef.current?.focus();
  }, [step]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onSkip();
    };
    document.addEventListener('keydown', onKey);
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = '';
    };
  }, [onSkip]);

  const isLast = step === STEP_COUNT - 1;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4"
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-border bg-popover text-popover-foreground shadow-sm focus:outline-none"
      >
        <div className="flex items-center justify-between gap-3 border-b px-5 py-3">
          <p className="text-xs font-semibold text-muted-foreground">
            Paso {step + 1} de {STEP_COUNT}
          </p>
          <button
            type="button"
            onClick={onSkip}
            className="rounded-md px-2 py-1 text-xs font-semibold text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            Omitir guía
          </button>
        </div>

        <div className="overflow-y-auto px-5 py-6">
          {step === 0 && (
            <div className="flex flex-col gap-3">
              <h2 id={titleId} className="text-xl font-bold text-popover-foreground">
                {userName ? `Hola, ${userName}` : 'Hola'}. Te damos la bienvenida a Finance Ready
              </h2>
              <p className="text-sm leading-relaxed text-muted-foreground">
                En menos de un minuto te mostramos dónde está cada cosa y te ayudamos a registrar tu
                primer banco, cuenta o tarjeta. Puedes omitir la guía cuando quieras: no volverá a
                aparecer.
              </p>
              <p className="text-sm leading-relaxed text-muted-foreground">
                Nunca te pediremos claves bancarias. Todo lo que ves aquí lo registras tú.
              </p>
            </div>
          )}

          {step === 1 && (
            <div className="flex flex-col gap-4">
              <div>
                <h2 id={titleId} className="text-xl font-bold text-popover-foreground">
                  Las secciones de la app
                </h2>
                <p className="mt-1 text-sm text-muted-foreground">
                  Las encuentras siempre en el menú de la izquierda.
                </p>
              </div>
              <ul className="grid gap-2 sm:grid-cols-2">
                {sections.map((section) => (
                  <li key={section.path} className="flex gap-3 rounded-lg border p-3">
                    <span className="grid h-8 w-8 flex-none place-items-center rounded-md bg-teal-50 text-teal-700 dark:bg-teal-950/40 dark:text-teal-300">
                      <section.icon className="h-4 w-4" aria-hidden="true" />
                    </span>
                    <span>
                      <strong className="block text-sm font-semibold text-popover-foreground">
                        {section.label}
                      </strong>
                      <span className="block text-xs leading-relaxed text-muted-foreground">
                        {SECTION_HINTS[section.path] ?? ''}
                      </span>
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {step === 2 && (
            <div className="flex flex-col gap-4">
              <div>
                <h2 id={titleId} className="text-xl font-bold text-popover-foreground">
                  Registra tu primer producto
                </h2>
                <p className="mt-1 text-sm text-muted-foreground">
                  Con al menos una cuenta o tarjeta, el dashboard y los reportes empiezan a mostrar
                  tus números. Elige por dónde partir.
                </p>
              </div>
              <div className="grid gap-2 sm:grid-cols-3">
                {FIRST_PRODUCTS.map((product) => (
                  <button
                    key={product.value}
                    type="button"
                    onClick={() => onFinish(product.value)}
                    className="flex flex-col gap-1 rounded-lg border p-3 text-left transition-colors hover:border-teal-600 hover:bg-teal-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:hover:bg-teal-950/40"
                  >
                    <strong className="text-sm font-semibold text-popover-foreground">
                      {product.title}
                    </strong>
                    <span className="text-xs leading-relaxed text-muted-foreground">
                      {product.hint}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        <div className="flex items-center justify-between gap-3 border-t px-5 py-3">
          <div className="flex gap-1.5" aria-hidden="true">
            {Array.from({ length: STEP_COUNT }, (_, index) => (
              <span
                key={index}
                className={`h-1.5 rounded-full transition-all ${index === step ? 'w-5 bg-primary' : 'w-1.5 bg-muted-foreground/30'}`}
              />
            ))}
          </div>
          <div className="flex gap-2">
            {step > 0 && (
              <GuideButton onClick={() => setStep((current) => current - 1)}>Atrás</GuideButton>
            )}
            {isLast ? (
              <GuideButton onClick={() => onFinish(null)}>Lo haré después</GuideButton>
            ) : (
              <GuideButton primary onClick={() => setStep((current) => current + 1)}>
                {step === 0 ? 'Empezar' : 'Siguiente'}
              </GuideButton>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function GuideButton({
  primary = false,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { primary?: boolean }) {
  return (
    <button
      type="button"
      className={`inline-flex h-9 items-center justify-center rounded-lg px-4 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
        primary
          ? 'bg-primary font-bold text-primary-foreground hover:bg-primary/90'
          : 'border text-foreground hover:bg-muted'
      }`}
      {...props}
    />
  );
}
