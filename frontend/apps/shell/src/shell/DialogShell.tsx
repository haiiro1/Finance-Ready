import { useEffect, useId, useRef } from 'react';
import type { ReactNode } from 'react';
import { BUTTON_TEXT } from './classes';
import { ChevronIcon } from './icons';

/**
 * Modal dialog with focus on open, Escape and backdrop close, and body scroll lock.
 * On phones it takes the whole screen; end the form with `DialogActions` to keep its button in view.
 */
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
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 sm:p-4"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !closeDisabled) onClose();
      }}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        className={`flex h-dvh w-full flex-col overflow-y-auto bg-background p-5 text-popover-foreground focus:outline-none sm:block sm:h-auto sm:max-h-[90vh] sm:rounded-2xl sm:bg-popover sm:px-10 sm:pb-8 sm:pt-6 ${wide ? 'sm:max-w-3xl' : 'sm:max-w-xl'}`}
      >
        <div className="-mt-2 flex flex-none items-center justify-between sm:mt-0">
          {onBack ? (
            <button
              type="button"
              onClick={onBack}
              disabled={closeDisabled}
              className={`-ml-1.5 inline-flex items-center gap-1 pr-2 ${BUTTON_TEXT}`}
            >
              <ChevronIcon back className="h-5 w-5" aria-hidden="true" />
              Volver
            </button>
          ) : (
            <span />
          )}
          <button
            type="button"
            onClick={onClose}
            disabled={closeDisabled}
            className={`-mr-2 px-2 ${BUTTON_TEXT}`}
          >
            Cerrar
          </button>
        </div>
        <div className="mb-5 mt-1 flex-none sm:mb-6">
          <h2 id={titleId} className="text-3xl font-semibold leading-tight tracking-tight">
            {title}
          </h2>
          <p className="mt-1.5 text-muted-foreground sm:text-[17px]">{description}</p>
        </div>
        <div className="flex flex-1 flex-col [&>form]:flex-1 sm:block">{children}</div>
      </div>
    </div>
  );
}

/**
 * Buttons that end a dialog's form, the main one last. On phones they stay at the bottom of the
 * screen, full width and with the main one on top. Put it as the last child of a flex column form.
 */
export function DialogActions({ children }: { children: ReactNode }) {
  return (
    <div className="sticky -bottom-5 -mx-5 -mb-5 mt-auto flex flex-col-reverse gap-3 bg-background px-5 pb-5 pt-3 sm:static sm:m-0 sm:flex-row sm:justify-end sm:bg-transparent sm:p-0 sm:[&>*:only-child]:flex-1">
      {children}
    </div>
  );
}
