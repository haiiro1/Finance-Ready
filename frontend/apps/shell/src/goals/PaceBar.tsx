import type { Goal } from '@finance-ready/shared-types';
import { percentOf } from '../cards/cardReadings';

/**
 * What is saved. When the goal has less than it should by today, the missing stretch is amber.
 */
export function PaceBar({ goal, large = false }: { goal: Goal; large?: boolean }) {
  const saved = percentOf(goal.saved_amount, goal.target_amount);
  const expected =
    goal.expected_amount === null ? 0 : percentOf(goal.expected_amount, goal.target_amount);
  // Not rounded, and never invisible, so that every contribution moves the bar.
  const exact = Math.min(100, (Number(goal.saved_amount) / Number(goal.target_amount)) * 100);
  const label = `Llevas ${saved} %${expected === 0 ? '' : `. A hoy deberías llevar ${expected} %`}`;
  return (
    <span
      role="img"
      aria-label={label}
      className={`relative my-1 block rounded-full bg-muted ${large ? 'h-4' : 'h-2.5'}`}
    >
      {expected > saved && (
        <span
          className="absolute inset-y-0 left-0 rounded-full bg-amber-500 dark:bg-amber-400"
          style={{ width: `${expected}%` }}
        />
      )}
      <span
        className="absolute inset-y-0 left-0 rounded-full bg-primary transition-[width] duration-200 motion-reduce:transition-none dark:bg-teal-400"
        style={{ width: exact > 0 ? `max(6px, ${exact}%)` : 0 }}
      />
    </span>
  );
}
