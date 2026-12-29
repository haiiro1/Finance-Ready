import type { ReactNode } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { CardIcon, HomeIcon, MenuIcon, PlusIcon, SwapIcon } from './icons';
import { MORE_PATHS } from './navItems';

/** Main menu on phones and tablets; the sidebar takes over from `lg`. */
export function TabBar() {
  const { pathname } = useLocation();
  const inMore = MORE_PATHS.some((path) => pathname.startsWith(path));
  return (
    <nav
      id="tab-bar"
      aria-label="Navegación principal"
      className="fixed inset-x-0 bottom-0 z-40 border-t bg-card px-1 pb-3 pt-2 lg:hidden"
    >
      <ul className="mx-auto flex max-w-lg">
        <Tab to="/dashboard" label="Inicio" active={pathname === '/dashboard'}>
          <HomeIcon className="h-6 w-6" aria-hidden="true" />
        </Tab>
        <Tab to="/finanzas" label="Movimientos" active={pathname === '/finanzas'}>
          <SwapIcon className="h-6 w-6" aria-hidden="true" />
        </Tab>
        <Tab to="/finanzas?registrar=gasto" label="Anotar">
          <span className="grid h-8 w-11 place-items-center rounded-[10px] bg-primary text-primary-foreground">
            <PlusIcon className="h-5.5 w-5.5" aria-hidden="true" />
          </span>
        </Tab>
        <Tab to="/bancos-tarjetas" label="Cuentas" active={pathname === '/bancos-tarjetas'}>
          <CardIcon className="h-6 w-6" aria-hidden="true" />
        </Tab>
        <Tab to="/mas" label="Más" active={inMore}>
          <MenuIcon className="h-6 w-6" aria-hidden="true" />
        </Tab>
      </ul>
    </nav>
  );
}

function Tab({
  to,
  label,
  active = false,
  children,
}: {
  to: string;
  label: string;
  active?: boolean;
  children: ReactNode;
}) {
  return (
    <li className="min-w-0 flex-1">
      <Link
        to={to}
        aria-current={active ? 'page' : undefined}
        className={`flex flex-col items-center gap-1 rounded-lg text-xs font-semibold no-underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
          active ? 'text-primary dark:text-teal-300' : 'text-muted-foreground'
        }`}
      >
        <span className="grid h-8 place-items-center">{children}</span>
        {label}
      </Link>
    </li>
  );
}
