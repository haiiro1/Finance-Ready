import { Link } from 'react-router-dom';
import { useAuth } from '../auth/useAuth';
import { usePageTitle } from '../seo/usePageTitle';

export function NotFoundPage() {
  usePageTitle('Página no encontrada', { noindex: true });
  const { isAuthenticated } = useAuth();

  return (
    <div className="flex min-h-screen flex-col bg-background text-foreground">
      <header className="flex items-center border-b border-border px-6 py-4">
        <Link to="/" aria-label="Finance Ready — inicio" className="flex items-center gap-2">
          <img
            src="/logo.webp"
            width={28}
            height={28}
            alt=""
            aria-hidden="true"
            className="h-7 w-auto"
          />
          <span className="text-base font-bold tracking-tight">Finance Ready</span>
        </Link>
      </header>

      <main
        id="main-content"
        className="mx-auto flex w-full max-w-xl flex-1 flex-col items-center justify-center px-6 py-16 text-center"
      >
        <p className="text-sm font-bold uppercase tracking-widest text-teal-700 dark:text-teal-400">
          Error 404
        </p>
        <h1 className="mt-3 text-3xl font-extrabold tracking-tight sm:text-4xl">
          No encontramos esta página
        </h1>
        <p className="mt-4 text-base text-muted-foreground">
          Puede que el enlace esté roto o que la página se haya movido. Revisa la dirección o vuelve
          a un lugar conocido.
        </p>
        <div className="mt-8 flex flex-wrap justify-center gap-3">
          <Link
            to={isAuthenticated ? '/dashboard' : '/'}
            className="inline-flex h-11 items-center rounded-lg bg-primary px-6 text-sm font-bold text-primary-foreground hover:opacity-90"
          >
            {isAuthenticated ? 'Volver al dashboard' : 'Volver al inicio'}
          </Link>
        </div>
      </main>
    </div>
  );
}
