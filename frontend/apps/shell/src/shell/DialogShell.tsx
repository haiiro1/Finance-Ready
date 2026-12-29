import { useEffect, useId, useRef } from 'react';
import type { ReactNode } from 'react';

/** Modal dialog with focus on open, Escape and backdrop close, and body scroll lock. */
export function DialogShell({
  title,
  description,
  onClose,
  onBack,
  closeDisabled = false,
  wide = false,
  children,
}: {
  title: string;
  description: string;
  onClose: () => void;
  /** Shows "Volver" above the title, for dialogs with more than one step. */
  onBack?: () => void;
  closeDisabled?: boolean;
  wide?: boolean;
  children: ReactNode;
}) {
  const titleId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!dialogRef.current?.contains(document.activeElement)) dialogRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !closeDisabled) onClose();
    };
    document.addEventListener('keydown', onKey);
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = '';
    };
  }, [closeDisabled, onClose]);
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !closeDisabled) onClose();
      }}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        className={`max-h-[90vh] w-full overflow-y-auto rounded-2xl bg-popover p-5 text-popover-foreground shadow-sm focus:outline-none sm:p-7 ${wide ? 'max-w-3xl' : 'max-w-xl'}`}
      >
        <div className="mb-5 flex items-start justify-between gap-3">
          <div>
            {onBack && (
              <button
                type="button"
                onClick={onBack}
                disabled={closeDisabled}
                className="-ml-2 mb-1 h-9 rounded-lg px-2 font-semibold text-primary hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 dark:text-teal-300"
              >
                Volver
              </button>
            )}
            <h2 id={titleId} className="text-2xl font-semibold text-popover-foreground">
              {title}
            </h2>
            <p className="mt-1 text-sm text-muted-foreground">{description}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={closeDisabled}
            className="grid h-9 w-9 shrink-0 place-items-center rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-50"
            aria-label="Cerrar"
          >
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="h-4 w-4"
              aria-hidden="true"
            >
              <path d="M18 6 6 18" />
              <path d="m6 6 12 12" />
            </svg>
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}
