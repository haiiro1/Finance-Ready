import type { ReactNode } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { ThemeSwitcher } from '../ThemeSwitcher';
import { useAuth } from '../auth/useAuth';
import { usePageTitle } from '../seo/usePageTitle';
import { PAGE } from './classes';
import { ChevronIcon, LogOutIcon } from './icons';
import { Mascot } from './Mascot';
import { useIsDesktop } from './useIsDesktop';

/** What does not fit in the phone menu. On a computer the sidebar already shows all of it. */
export function MorePage() {
  usePageTitle('Más', { noindex: true });
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const isDesktop = useIsDesktop();
  if (isDesktop) return <Navigate to="/dashboard" replace />;

  const account = [user?.full_name?.trim(), user?.email].filter(Boolean).join(', ');
  const itemClass =
    'flex min-h-13 w-full items-center gap-3 text-left font-semibold text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

  return (
    <div className={PAGE}>
      <h1 className="text-3xl font-semibold tracking-tight">Más</h1>
      <ul className="divide-y rounded-2xl bg-card px-5 py-1">
        <MoreLink to="/prestamos-deudas" title="Deudas y préstamos">
          Lo que debes y lo que te deben
        </MoreLink>
        <MoreLink to="/suscripciones" title="Suscripciones">
          Lo que pagas todos los meses
        </MoreLink>
        <MoreLink to="/metas" title="Metas">
          Lo que quieres juntar y cuánto llevas
        </MoreLink>
        <MoreLink to="/reportes" title="Reportes">
          En qué gastaste y qué viene
        </MoreLink>
        <MoreLink to="/configuracion" title="Configuración">
          {account}
        </MoreLink>
      </ul>
      <Mascot text="Lo de todos los días está abajo. El resto vive aquí." />
      <div className="divide-y rounded-2xl bg-card px-5 py-1">
        <ThemeSwitcher className={itemClass} />
        <button
          type="button"
          onClick={() => {
            logout();
            navigate('/login', { replace: true });
          }}
          className={itemClass}
        >
          <LogOutIcon className="h-5 w-5 shrink-0" aria-hidden="true" />
          Cerrar sesión
        </button>
      </div>
    </div>
  );
}

function MoreLink({ to, title, children }: { to: string; title: string; children: ReactNode }) {
  return (
    <li>
      <Link
        to={to}
        className="flex items-center gap-3 rounded-lg py-4 text-foreground no-underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span className="min-w-0 flex-1">
          <span className="block text-[17px] font-semibold">{title}</span>
          <span className="block truncate text-sm text-muted-foreground">{children}</span>
        </span>
        <ChevronIcon className="h-5 w-5 flex-none" aria-hidden="true" />
      </Link>
    </li>
  );
}
