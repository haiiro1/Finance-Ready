import { useId } from 'react';
import type { ReactNode } from 'react';

/** A titled group inside a subscription form. */
export function FormSection({
  title,
  note,
  children,
}: {
  title: string;
  note?: string;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <section
      aria-labelledby={id}
      className="flex flex-col gap-3 border-t border-border pt-4 first:border-t-0 first:pt-0"
    >
      <div>
        <h3 id={id} className="text-sm font-bold text-foreground">
          {title}
        </h3>
        {note && <p className="mt-0.5 text-xs text-muted-foreground">{note}</p>}
      </div>
      {children}
    </section>
  );
}

/** Single choice shown as pills; real radio inputs underneath for keyboard and screen readers. */
export function ChoiceChips<T extends string>({
  label,
  value,
  options,
  onChange,
  disabled,
  hideLabel,
}: {
  label: string;
  value: T;
  options: Array<{ value: T; label: string }>;
  onChange: (value: T) => void;
  disabled?: boolean;
  hideLabel?: boolean;
}) {
  const name = useId();
  return (
    <fieldset className="min-w-0">
      <legend
        className={hideLabel ? 'sr-only' : 'mb-1.5 text-xs font-bold text-popover-foreground'}
      >
        {label}
      </legend>
      <div className="flex flex-wrap gap-2">
        {options.map((option) => (
          <label
            key={option.value}
            className={`inline-flex min-h-9 cursor-pointer items-center rounded-full border px-3.5 text-sm transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring ${
              value === option.value
                ? 'border-primary bg-primary/10 font-semibold text-foreground'
                : 'border-border bg-card text-muted-foreground hover:text-foreground'
            } ${disabled ? 'cursor-not-allowed opacity-60' : ''}`}
          >
            <input
              type="radio"
              name={name}
              value={option.value}
              checked={value === option.value}
              onChange={() => onChange(option.value)}
              disabled={disabled}
              className="sr-only"
            />
            {option.label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** On/off switch with its label and an optional explanation. */
export function Toggle({
  label,
  hint,
  checked,
  onChange,
  disabled,
}: {
  label: string;
  hint?: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <label className="flex cursor-pointer items-center justify-between gap-3 text-sm text-foreground">
      <span>
        {label}
        {hint && <span className="block text-xs text-muted-foreground">{hint}</span>}
      </span>
      <input
        type="checkbox"
        role="switch"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
        disabled={disabled}
        className="peer sr-only"
      />
      <span
        aria-hidden="true"
        className="relative h-6 w-10 shrink-0 rounded-full bg-muted transition-colors after:absolute after:left-1 after:top-1 after:h-4 after:w-4 after:rounded-full after:bg-white after:shadow after:transition-transform peer-checked:bg-primary peer-checked:after:translate-x-4 peer-focus-visible:ring-2 peer-focus-visible:ring-ring"
      />
    </label>
  );
}

/** Initial in a soft circle, to tell people apart at a glance. */
export function Avatar({ name, tone = 0 }: { name: string; tone?: number }) {
  const tones = [
    'bg-teal-50 text-teal-800 dark:bg-teal-950 dark:text-teal-300',
    'bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-300',
    'bg-indigo-100 text-indigo-900 dark:bg-indigo-950 dark:text-indigo-300',
    'bg-rose-100 text-rose-900 dark:bg-rose-950 dark:text-rose-300',
  ];
  return (
    <span
      aria-hidden="true"
      className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-sm font-bold ${tones[tone % tones.length]}`}
    >
      {name.charAt(0).toUpperCase()}
    </span>
  );
}

/** Who pays what of one charge: a bar plus the exact amounts. */
export function SplitPreview({
  rows,
  caption,
  note,
}: {
  rows: Array<{ name: string; amount: string; weight: number; tone: number }>;
  caption: string;
  note?: string;
}) {
  const colors = ['bg-primary', 'bg-amber-500', 'bg-indigo-500', 'bg-rose-500'];
  return (
    <div className="flex flex-col gap-2 rounded-lg bg-muted/50 p-3">
      <p className="text-xs font-semibold text-foreground">{caption}</p>
      <div aria-hidden="true" className="flex h-2.5 gap-0.5 overflow-hidden rounded-full">
        {rows.map((row) => (
          <span
            key={row.name}
            className={colors[row.tone % colors.length]}
            style={{ flexGrow: row.weight }}
          />
        ))}
      </div>
      <dl className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-1 text-sm">
        {rows.map((row) => (
          <div key={row.name} className="contents">
            <dt className="text-foreground">{row.name}</dt>
            <dd className="text-right font-semibold tabular-nums text-foreground">{row.amount}</dd>
          </div>
        ))}
      </dl>
      {note && <p className="text-xs text-muted-foreground">{note}</p>}
    </div>
  );
}
