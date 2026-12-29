/** Short list of options where one is always chosen: the type of an account, a filter, a period. */
export function ChoicePills<Value extends string>({
  options,
  value,
  onChange,
  label,
  disabled = false,
}: {
  options: readonly { value: Value; label: string }[];
  value: Value;
  onChange: (value: Value) => void;
  /** Name of the group, when no visible legend gives it. */
  label?: string;
  disabled?: boolean;
}) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-2">
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={option.value === value}
          disabled={disabled}
          onClick={() => onChange(option.value)}
          className={`h-11 rounded-full border px-5 text-[15px] font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:cursor-not-allowed disabled:opacity-50 ${
            option.value === value
              ? 'border-foreground bg-foreground text-background'
              : 'border-input bg-card text-foreground hover:bg-muted dark:border-white/25'
          }`}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}
