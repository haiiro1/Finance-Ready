import type { Goal } from '@finance-ready/shared-types';
import { percentOf } from '../cards/cardReadings';

/**
 * What is saved and, as a mark, what the goal should have by today. When it falls short, the
 * stretch up to the mark is amber. Goals without a date have no mark.
 */
export function PaceBar({ goal, large = false }: { goal: Goal; large?: boolean }) {
  const saved = percentOf(goal.saved_amount, goal.target_amount);
  const expected =
    goal.expected_amount === null ? null : percentOf(goal.expected_amount, goal.target_amount);
  const label = `Llevas ${saved} %${expected === null ? '' : `. A hoy deberías llevar ${expected} %`}`;
  return (
    <span
      role="img"
      aria-label={label}
      className={`relative my-1 block rounded-full bg-muted ${large ? 'h-4' : 'h-2.5'}`}
    >
      {expected !== null && expected > saved && (
        <span
          className="absolute inset-y-0 left-0 rounded-full bg-amber-500 dark:bg-amber-400"
          style={{ width: `${expected}%` }}
        />
      )}
      <span
        className="absolute inset-y-0 left-0 rounded-full bg-primary transition-[width] duration-200 motion-reduce:transition-none dark:bg-teal-400"
        style={{ width: `${saved}%` }}
      />
      {expected !== null && (
        <span
          className="absolute -inset-y-1 w-0.75 -translate-x-1/2 rounded-full bg-foreground ring-2 ring-card"
          style={{ left: `clamp(2px, ${expected}%, calc(100% - 2px))` }}
        />
      )}
    </span>
  );
}
