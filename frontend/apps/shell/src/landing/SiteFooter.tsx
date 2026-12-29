import { Link } from 'react-router-dom';

const LINK =
  'inline-flex min-h-11 items-center rounded-sm text-primary underline underline-offset-2 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:text-teal-300';

export function SiteFooter() {
  return (
    <footer className="mx-auto flex w-full max-w-292 flex-wrap items-center gap-x-4 sm:gap-x-6 px-5 py-4 text-[15px] text-muted-foreground sm:px-8">
      <span className="flex-1 whitespace-nowrap">Finance Ready, {new Date().getFullYear()}</span>
      <Link to="/privacy" className={LINK}>
        Privacidad
      </Link>
      <Link to="/terms" className={LINK}>
        Términos
      </Link>
    </footer>
  );
}
