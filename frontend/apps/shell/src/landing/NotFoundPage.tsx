import { Link } from 'react-router-dom';
import { useAuth } from '../auth/useAuth';
import { usePageTitle } from '../seo/usePageTitle';
import { Mascot } from '../shell/Mascot';
import { SiteHeader } from './SiteHeader';

export function NotFoundPage() {
  usePageTitle('Página no encontrada', { noindex: true });
  const { isAuthenticated } = useAuth();

  return (
    <div className="flex min-h-screen flex-col bg-background text-foreground">
      <SiteHeader />
      <main
        id="main-content"
        className="mx-auto flex w-full max-w-160 flex-1 flex-col items-start justify-center gap-6 px-5 py-16 sm:px-8"
      >
        <Mascot large text="Por aquí no hay nada." />
        <div className="flex flex-col gap-3">
          <h1 className="text-3xl font-semibold tracking-tight lg:text-4xl">
            No encontramos esta página
          </h1>
          <p className="text-[17px] text-muted-foreground">
            Puede que el enlace esté roto o que la página se haya movido.
          </p>
        </div>
        <Link
          to={isAuthenticated ? '/dashboard' : '/'}
          className="inline-flex h-12 items-center rounded-[10px] bg-primary px-6 font-semibold text-primary-foreground no-underline hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
        >
          {isAuthenticated ? 'Volver a Inicio' : 'Volver a la portada'}
        </Link>
      </main>
    </div>
  );
}
