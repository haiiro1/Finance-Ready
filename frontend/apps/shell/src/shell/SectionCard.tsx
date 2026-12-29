import { useId } from 'react';
import type { ReactNode } from 'react';

/** White block with a title, an optional total at the right and rows inside. */
export function SectionCard({
  title,
  value,
  children,
}: {
  title: string;
  value?: ReactNode;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <section
      aria-labelledby={id}
      className="rounded-2xl bg-card px-5 pb-1 pt-4 text-card-foreground sm:px-8 sm:pb-2 sm:pt-6"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 pb-3 sm:pb-4">
        <h2 id={id} className="text-xl font-semibold sm:text-2xl">
          {title}
        </h2>
        {value !== undefined && (
          <div className="whitespace-nowrap font-display text-xl font-semibold tabular-nums sm:text-2xl">
            {value}
          </div>
        )}
      </div>
      {children}
    </section>
  );
}

/** List of `ItemRow`, with a line above each one. */
export function RowList({ children }: { children: ReactNode }) {
  return <ul className="divide-y border-t">{children}</ul>;
}

/**
 * One line of a list: a short lead such as a date, what it is, its amount and one action.
 * The action moves below and takes the full width on phones. `children` goes under the texts,
 * for a progress bar or a note.
 */
export function ItemRow({
  lead,
  title,
  detail,
  amount,
  action,
  children,
}: {
  lead?: ReactNode;
  title: ReactNode;
  detail?: ReactNode;
  amount?: ReactNode;
  action?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-3 py-3.5 sm:gap-x-5 sm:py-4">
      {lead !== undefined && (
        <span className="w-13 flex-none text-[15px] font-semibold sm:w-18 sm:text-base">
          {lead}
        </span>
      )}
      <div className="min-w-0 flex-1">
        <p className="font-semibold wrap-anywhere sm:text-[17px]">{title}</p>
        {detail && (
          <p className="mt-0.5 text-sm wrap-anywhere text-muted-foreground sm:text-[15px]">
            {detail}
          </p>
        )}
      </div>
      {amount !== undefined && (
        <p className="flex-none whitespace-nowrap font-semibold tabular-nums sm:text-lg">
          {amount}
        </p>
      )}
      {action && (
        <div className="flex basis-full flex-col gap-2 sm:basis-auto sm:flex-row">{action}</div>
      )}
      {children && <div className="basis-full">{children}</div>}
    </li>
  );
}

/** Share already paid or used, from 0 to 100. The label says it in words. */
export function ProgressBar({ percent, label }: { percent: number; label: string }) {
  const width = Math.min(100, Math.max(0, Number.isFinite(percent) ? percent : 0));
  return (
    <div role="img" aria-label={label} className="h-2 overflow-hidden rounded-full bg-muted">
      <div
        className="h-full rounded-full bg-primary dark:bg-teal-400"
        style={{ width: `${width}%` }}
      />
    </div>
  );
}
