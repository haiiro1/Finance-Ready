import { useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { BUTTON_PRIMARY, INPUT } from '../shell/classes';
import { DialogActions, DialogShell } from '../shell/DialogShell';
import { FormField } from '../shell/FormField';

/** Dialog with one form: runs the action, keeps what was typed and shows the error if it fails. */
export function ActionDialog({
  title,
  description,
  submitLabel,
  busyLabel,
  danger = false,
  disabled = false,
  onClose,
  onSubmit,
  children,
}: {
  title: string;
  description: string;
  submitLabel: string;
  busyLabel: string;
  danger?: boolean;
  disabled?: boolean;
  onClose: () => void;
  /** Resolves when the action is done; the parent closes the dialog. */
  onSubmit: (data: FormData) => Promise<void>;
  children?: ReactNode;
}) {
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting || disabled) return;
    const form = event.currentTarget;
    const data = new FormData(form); // before the fieldset is disabled, or it would be empty
    setSubmitting(true);
    setError(null);
    try {
      await onSubmit(data);
    } catch (failure) {
      const { message, field } = failure as { message?: string; field?: string | null };
      setError(message ?? 'No se pudo completar. Intenta nuevamente.');
      const input = field ? form.elements.namedItem(field) : null;
      if (input instanceof HTMLElement) requestAnimationFrame(() => input.focus());
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <DialogShell
      title={title}
      description={description}
      onClose={onClose}
      closeDisabled={submitting}
    >
      <form onSubmit={handleSubmit} aria-busy={submitting} className="flex flex-col gap-6">
        <fieldset disabled={submitting} className="contents">
          {children}
          {error && (
            <p role="alert" className="font-semibold text-red-700 dark:text-red-400">
              {error}
            </p>
          )}
          <DialogActions>
            <button
              type="submit"
              disabled={disabled}
              className={`${BUTTON_PRIMARY} ${danger ? 'bg-red-700! text-white! hover:bg-red-800!' : ''}`}
            >
              {submitting ? busyLabel : submitLabel}
            </button>
          </DialogActions>
        </fieldset>
      </form>
    </DialogShell>
  );
}

export function Field({
  label,
  name,
  help,
  ...input
}: {
  label: string;
  name: string;
  help?: ReactNode;
} & React.InputHTMLAttributes<HTMLInputElement>) {
  const id = `config-${name}`;
  return (
    <FormField label={label} htmlFor={id} hint={help && <span id={`${id}-help`}>{help}</span>}>
      <input
        id={id}
        name={name}
        aria-describedby={help ? `${id}-help` : undefined}
        className={INPUT}
        {...input}
      />
    </FormField>
  );
}
