import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';

/** Account pages: the raccoon says one thing on a teal panel and the form goes beside it. */
export function AuthLayout({
  says,
  title,
  subtitle,
  children,
}: {
  says: string;
  title: string;
  subtitle: string;
  children: ReactNode;
}) {
  return (
    <div className="flex min-h-screen flex-col lg:flex-row">
      <aside className="relative flex flex-none flex-col bg-primary px-5 pb-6 pt-4 sm:px-8 lg:w-[44%] lg:pb-12 lg:pt-5">
        <Link
          to="/"
          className="inline-flex min-h-11 items-center self-start rounded-sm font-display text-[22px] font-semibold text-primary-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-foreground"
        >
          Finance Ready
        </Link>
        <div className="mt-3 flex items-center gap-3 lg:mt-0 lg:flex-1 lg:flex-col lg:justify-center lg:gap-4">
          <p className="order-2 max-w-80 rounded-2xl rounded-bl bg-straw px-4 py-3 font-semibold text-straw-foreground lg:order-1 lg:px-6 lg:py-4 lg:text-xl">
            {says}
          </p>
          <img
            src="/mapache.webp"
            width={477}
            height={418}
            alt=""
            className="order-1 h-auto w-20 flex-none lg:order-2 lg:w-75"
          />
        </div>
      </aside>
      <main className="flex flex-1 justify-center bg-card px-5 py-8 text-card-foreground sm:px-8 lg:items-center lg:py-12">
        <div className="flex w-full max-w-100 flex-col gap-6">
          <div className="flex flex-col gap-2">
            <h1 className="text-3xl font-semibold tracking-tight lg:text-4xl">{title}</h1>
            <p className="text-[17px] text-muted-foreground">{subtitle}</p>
          </div>
          {children}
        </div>
      </main>
    </div>
  );
}
