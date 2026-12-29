import type { ReactNode } from 'react';

export function FormField({
  label,
  htmlFor,
  hint,
  error,
  children,
}: {
  label: string;
  htmlFor: string;
  hint?: ReactNode;
  /** Point the control at it with `aria-describedby={`${htmlFor}-error`}`. */
  error?: string | null;
  children: ReactNode;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <label htmlFor={htmlFor} className="font-semibold text-foreground">
        {label}
      </label>
      {children}
      {hint && <p className="text-sm text-muted-foreground">{hint}</p>}
      {error && (
        <p
          id={`${htmlFor}-error`}
          role="alert"
          className="text-sm font-medium text-rose-700 dark:text-rose-300"
        >
          {error}
        </p>
      )}
    </div>
  );
}
