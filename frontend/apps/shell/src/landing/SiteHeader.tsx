import { Link } from 'react-router-dom';
import { useAuth } from '../auth/useAuth';

/** Header of the public pages. `onPrimary` is for the teal cover of the landing. */
export function SiteHeader({ onPrimary = false }: { onPrimary?: boolean }) {
  const { isAuthenticated, isLoading } = useAuth();
  const link = `inline-flex min-h-11 items-center rounded-sm font-semibold underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 ${
    onPrimary
      ? 'text-primary-foreground focus-visible:ring-primary-foreground'
      : 'text-primary focus-visible:ring-ring dark:text-teal-300'
  }`;
  return (
    <header className="mx-auto flex w-full max-w-292 items-center justify-between gap-4 px-5 pt-4 sm:px-8 sm:pt-5">
      <Link
        to="/"
        className={`inline-flex min-h-11 items-center gap-2 rounded-sm font-display text-[22px] font-semibold focus-visible:outline-none focus-visible:ring-2 ${
          onPrimary ? 'focus-visible:ring-primary-foreground' : 'focus-visible:ring-ring'
        }`}
      >
        {!onPrimary && <img src="/logo.webp" width={128} height={128} alt="" className="h-9 w-9" />}
        Finance Ready
      </Link>
      <nav aria-label="Tu cuenta">
        {/* The space is kept while the session loads, so the wrong link never flashes. */}
        <Link
          to={isAuthenticated ? '/dashboard' : '/login'}
          className={`${link} ${isLoading ? 'invisible' : ''}`}
        >
          {isAuthenticated ? 'Ir a mi cuenta' : 'Entrar'}
        </Link>
      </nav>
    </header>
  );
}
