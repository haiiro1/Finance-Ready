import type { ReactNode, SVGProps } from 'react';
import { CardIcon, ChartIcon, FlagIcon, HomeIcon, LoanIcon, RepeatIcon, SwapIcon } from './icons';

export type NavItem = {
  label: string;
  path: string;
  icon: (props: SVGProps<SVGSVGElement>) => ReactNode;
};

/** The seven sections of the desktop menu. On phones they are split between TabBar and MorePage. */
export const navItems: NavItem[] = [
  { label: 'Inicio', path: '/dashboard', icon: HomeIcon },
  { label: 'Movimientos', path: '/finanzas', icon: SwapIcon },
  { label: 'Cuentas y tarjetas', path: '/bancos-tarjetas', icon: CardIcon },
  { label: 'Deudas y préstamos', path: '/prestamos-deudas', icon: LoanIcon },
  { label: 'Suscripciones', path: '/suscripciones', icon: RepeatIcon },
  { label: 'Metas', path: '/metas', icon: FlagIcon },
  { label: 'Reportes', path: '/reportes', icon: ChartIcon },
];

/** Sections that phones reach through "Más". */
export const MORE_PATHS = [
  '/mas',
  '/prestamos-deudas',
  '/suscripciones',
  '/metas',
  '/reportes',
  '/configuracion',
];

export const FIRST_STEPS_PATH = '/primeros-pasos';

/** The first steps have no entry of their own: they count as Inicio. */
export const isHome = (pathname: string) =>
  pathname === '/dashboard' || pathname === FIRST_STEPS_PATH;
