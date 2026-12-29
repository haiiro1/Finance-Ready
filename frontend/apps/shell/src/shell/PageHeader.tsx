import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ChevronIcon } from './icons';
import { Mascot } from './Mascot';

/**
 * Title of a section, what the raccoon says about it and its main actions.
 * `underMore` adds the way back to "Más" on phones, for the sections that live there.
 * Actions take the full width on phones.
 */
export function PageHeader({
  title,
  subtitle,
  says = null,
  underMore = false,
  actions,
}: {
  title: string;
  subtitle: ReactNode;
  says?: string | null;
  underMore?: boolean;
  actions?: ReactNode;
}) {
  return (
    <>
      <header className="flex flex-wrap items-center gap-x-6 gap-y-4">
        <div className="min-w-0 flex-1 basis-80">
          {underMore && (
            <Link
              to="/mas"
              className="-ml-1.5 -mt-3 mb-1 inline-flex h-11 items-center gap-1 rounded-lg pr-2 font-semibold text-primary no-underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring lg:hidden dark:text-teal-300"
            >
              <ChevronIcon back className="h-5 w-5" aria-hidden="true" />
              Más
            </Link>
          )}
          <h1 className="text-3xl font-semibold tracking-tight text-foreground lg:text-4xl">
            {title}
          </h1>
          <p className="mt-1.5 text-muted-foreground lg:mt-2 lg:text-[17px]">{subtitle}</p>
        </div>
        {says && <Mascot text={says} />}
      </header>
      {actions && <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap">{actions}</div>}
    </>
  );
}
