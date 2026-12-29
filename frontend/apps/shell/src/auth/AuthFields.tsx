import { useState, type InputHTMLAttributes, type ReactNode } from 'react';

const INPUT =
  'h-12 w-full rounded-[10px] border border-input bg-card px-4 dark:border-white/25 text-[17px] font-medium text-foreground placeholder:font-normal placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

type FieldProps = InputHTMLAttributes<HTMLInputElement> & {
  /** Also the input's id, so a page cannot repeat it. */
  name: string;
  label: string;
  hint?: string;
};

export function Field({ label, hint, name, ...props }: FieldProps) {
  return (
    <div className="flex flex-col gap-2">
      <label htmlFor={name} className="font-semibold">
        {label}
      </label>
      <input
        id={name}
        name={name}
        className={INPUT}
        aria-describedby={hint ? `${name}-hint` : undefined}
        {...props}
      />
      {hint && (
        <p id={`${name}-hint`} className="text-sm text-muted-foreground">
          {hint}
        </p>
      )}
    </div>
  );
}

/** The password can be shown, so no page asks for it twice. */
export function PasswordField({ label, hint, name, ...props }: FieldProps) {
  const [visible, setVisible] = useState(false);
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-3">
        <label htmlFor={name} className="font-semibold">
          {label}
        </label>
        <button
          type="button"
          aria-pressed={visible}
          aria-label={visible ? 'Ocultar contraseña' : 'Mostrar contraseña'}
          onClick={() => setVisible((value) => !value)}
          className="-my-2.5 -mr-1 min-h-11 rounded-sm px-1 text-[15px] font-semibold text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:text-teal-300"
        >
          {visible ? 'Ocultar' : 'Mostrar'}
        </button>
      </div>
      <input
        id={name}
        name={name}
        type={visible ? 'text' : 'password'}
        autoCapitalize="none"
        spellCheck={false}
        className={INPUT}
        aria-describedby={hint ? `${name}-hint` : undefined}
        {...props}
      />
      {hint && (
        <p id={`${name}-hint`} className="text-sm text-muted-foreground">
          {hint}
        </p>
      )}
    </div>
  );
}

const NOTICE = {
  error: 'bg-rose-50 text-rose-800 dark:bg-rose-950/40 dark:text-rose-200',
  warning: 'bg-amber-50 text-amber-900 dark:bg-amber-950/40 dark:text-amber-200',
  success: 'bg-emerald-50 text-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200',
};

export function Notice({ tone, children }: { tone: keyof typeof NOTICE; children: ReactNode }) {
  return (
    <div
      role={tone === 'error' ? 'alert' : 'status'}
      className={`flex flex-col gap-1 rounded-[10px] px-4 py-3 font-medium ${NOTICE[tone]}`}
    >
      {children}
    </div>
  );
}

/** The API only returns the code in local environments. */
export function DevCode({ code }: { code: string }) {
  return (
    <Notice tone="warning">
      <p>Código de desarrollo</p>
      <p className="font-mono text-lg font-bold">{code}</p>
      <p className="text-sm">Solo se ve en el entorno local.</p>
    </Notice>
  );
}
