import { useCallback, useEffect, useRef, useState, Suspense } from 'react';
import type { ReactNode, SVGProps } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { ThemeSwitcher } from '../ThemeSwitcher';
import { avatarSrc, completeOnboarding } from '../auth/authApi';
import { useAuth } from '../auth/useAuth';
import { OnboardingGuide } from '../onboarding/OnboardingGuide';

type NavItem = { label: string; path: string; icon: (props: SVGProps<SVGSVGElement>) => ReactNode };

const COLLAPSED_KEY = 'finance-ready.sidebar-collapsed';

const navItems: NavItem[] = [
  { label: 'Inicio', path: '/dashboard', icon: HomeIcon },
  { label: 'Movimientos', path: '/finanzas', icon: SwapIcon },
  { label: 'Cuentas y tarjetas', path: '/bancos-tarjetas', icon: CardIcon },
  { label: 'Deudas y préstamos', path: '/prestamos-deudas', icon: LoanIcon },
  { label: 'Suscripciones', path: '/suscripciones', icon: RepeatIcon },
  { label: 'Reportes', path: '/reportes', icon: ChartIcon },
];

/** Shows the first-login guide until the user finishes or skips it, and saves that. */
function FirstLoginGuide() {
  const { user, token, updateUser } = useAuth();
  const navigate = useNavigate();
  // Hides the guide right away, even if saving fails or a session refresh brings a stale user.
  const [dismissed, setDismissed] = useState(false);

  const complete = useCallback(() => {
    setDismissed(true);
    if (!token) return;
    completeOnboarding(token).then(updateUser, () => undefined);
  }, [token, updateUser]);

  const finish = useCallback(
    (startSetup: boolean) => {
      complete();
      if (startSetup) navigate('/bancos-tarjetas?configurar=cuenta');
    },
    [complete, navigate],
  );

  if (!user || user.onboarding_completed !== false || dismissed) return null;
  const firstName = (user.full_name ?? '').trim().split(/\s+/)[0] ?? '';
  return (
    <OnboardingGuide userName={firstName} sections={navItems} onSkip={complete} onFinish={finish} />
  );
}

/** Account block at the foot of the menu: settings, theme and sign out open upwards from it. */
function UserMenu({
  collapsed = false,
  onNavigate,
}: {
  collapsed?: boolean;
  onNavigate?: () => void;
}) {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  const displayName = user?.full_name?.trim() || (user?.email?.split('@')[0] ?? '');
  const shortName = displayName.split(/\s+/)[0] ?? '';
  const initial = displayName[0]?.toUpperCase() ?? '?';
  const avatar = avatarSrc(user);

  useEffect(() => {
    if (!open) return;
    function onClickOutside(e: MouseEvent) {
      if (!containerRef.current?.contains(e.target as Node)) setOpen(false);
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') setOpen(false);
    }
    document.addEventListener('mousedown', onClickOutside);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onClickOutside);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  function goToConfig() {
    setOpen(false);
    onNavigate?.();
    navigate('/configuracion');
  }

  function handleLogout() {
    setOpen(false);
    logout();
    navigate('/login', { replace: true });
  }

  const itemClass =
    'flex h-11 w-full items-center gap-3 rounded-lg px-3 text-left font-medium text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

  return (
    <div ref={containerRef} className="relative flex-none">
      {open && (
        <div className="absolute bottom-full left-0 z-50 mb-2 w-56 rounded-xl border bg-popover p-1.5 text-popover-foreground shadow-lg">
          <button type="button" onClick={goToConfig} className={itemClass}>
            <SettingsIcon className="h-5 w-5 shrink-0" aria-hidden="true" />
            Configuración
          </button>
          <ThemeSwitcher className={itemClass} />
          <button type="button" onClick={handleLogout} className={itemClass}>
            <LogOutIcon className="h-5 w-5 shrink-0" aria-hidden="true" />
            Cerrar sesión
          </button>
        </div>
      )}
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        aria-label={collapsed ? `${shortName}, configuración y salir` : undefined}
        title={collapsed ? 'Configuración y salir' : undefined}
        className={`flex w-full items-center gap-3 rounded-lg py-2 text-left transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
          collapsed ? 'justify-center' : 'px-2'
        } ${pathname.startsWith('/configuracion') ? 'bg-accent dark:bg-teal-950/40' : ''}`}
      >
        {avatar ? (
          <img src={avatar} alt="" className="h-10 w-10 flex-none rounded-full object-cover" />
        ) : (
          <span
            className="grid h-10 w-10 flex-none place-items-center rounded-full bg-straw font-semibold text-straw-foreground"
            aria-hidden="true"
          >
            {initial}
          </span>
        )}
        {!collapsed && (
          <span className="min-w-0 leading-snug">
            <span className="block truncate font-semibold text-card-foreground">{shortName}</span>
            <span className="block text-sm text-muted-foreground">Configuración y salir</span>
          </span>
        )}
      </button>
    </div>
  );
}

function SidebarContent({
  onClose,
  onNavClick,
  collapsed = false,
  onToggleCollapsed,
}: {
  onClose?: () => void;
  onNavClick?: () => void;
  collapsed?: boolean;
  onToggleCollapsed?: () => void;
}) {
  const iconButton =
    'grid h-9 w-9 flex-none place-items-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';
  return (
    <div className={`flex min-h-0 flex-1 flex-col gap-6 py-6 ${collapsed ? 'px-2' : 'px-4'}`}>
      <div
        className={`flex flex-none items-center ${collapsed ? 'justify-center' : 'justify-between gap-2 pl-2'}`}
      >
        {!collapsed && <Brand />}
        {onToggleCollapsed && (
          <button
            type="button"
            onClick={onToggleCollapsed}
            aria-label={collapsed ? 'Expandir menú' : 'Contraer menú'}
            title={collapsed ? 'Expandir menú' : 'Contraer menú'}
            className={iconButton}
          >
            <ChevronsIcon collapsed={collapsed} className="h-4 w-4" aria-hidden="true" />
          </button>
        )}
        {onClose && (
          <button type="button" onClick={onClose} className={iconButton} aria-label="Cerrar menú">
            <XIcon className="h-5 w-5" aria-hidden="true" />
          </button>
        )}
      </div>

      <nav
        className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto"
        aria-label="Navegación principal"
      >
        {navItems.map((item) => (
          <NavLink
            key={item.path}
            to={item.path}
            onClick={onNavClick}
            title={collapsed ? item.label : undefined}
            className={({ isActive }) =>
              [
                'flex h-11 flex-none items-center gap-3 rounded-lg no-underline transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
                collapsed ? 'justify-center' : 'px-3',
                isActive
                  ? 'bg-accent font-semibold text-accent-foreground dark:bg-teal-950/40 dark:text-teal-300'
                  : 'font-medium text-card-foreground hover:bg-muted',
              ].join(' ')
            }
          >
            <item.icon className="h-5 w-5 shrink-0" aria-hidden="true" />
            <span className={collapsed ? 'sr-only' : undefined}>{item.label}</span>
          </NavLink>
        ))}
      </nav>

      <UserMenu collapsed={collapsed} onNavigate={onNavClick} />
    </div>
  );
}

function Brand() {
  return (
    <span className="flex min-w-0 items-center gap-2.5">
      <img src="/logo.webp" alt="" width={128} height={128} className="h-10 w-10 flex-none" />
      <strong className="truncate font-display text-lg font-semibold text-card-foreground">
        Finance Ready
      </strong>
    </span>
  );
}

export function ShellLayout() {
  const [mobileOpen, setMobileOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem(COLLAPSED_KEY) === '1');
  const toggleCollapsed = () =>
    setCollapsed((value) => {
      localStorage.setItem(COLLAPSED_KEY, value ? '0' : '1');
      return !value;
    });

  const closeMobile = () => setMobileOpen(false);

  // Escape key + scroll lock
  useEffect(() => {
    if (!mobileOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMobileOpen(false);
    };
    document.addEventListener('keydown', onKey);
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = '';
    };
  }, [mobileOpen]);

  // Close on resize to desktop
  useEffect(() => {
    const onResize = () => {
      if (window.innerWidth >= 1024) setMobileOpen(false);
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  return (
    <div className="flex min-h-screen bg-background text-foreground">
      {/* Not a scroll container, so the account menu can open over the page when collapsed. */}
      <aside
        className={`sticky top-0 z-30 hidden h-screen flex-none flex-col bg-card transition-[width] duration-200 motion-reduce:transition-none lg:flex ${collapsed ? 'w-16' : 'w-64'}`}
      >
        <SidebarContent collapsed={collapsed} onToggleCollapsed={toggleCollapsed} />
      </aside>

      {mobileOpen && (
        <>
          <div
            className="fixed inset-0 z-40 bg-black/50 lg:hidden"
            aria-hidden="true"
            onClick={closeMobile}
          />
          <aside className="fixed inset-y-0 left-0 z-50 flex w-72 max-w-[85vw] flex-col bg-card lg:hidden">
            <SidebarContent onClose={closeMobile} onNavClick={closeMobile} />
          </aside>
        </>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-14 flex-none items-center gap-2 border-b bg-card px-3 lg:hidden">
          <button
            type="button"
            onClick={() => setMobileOpen(true)}
            className="grid h-11 w-11 flex-none place-items-center rounded-lg text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            aria-label="Abrir menú"
            aria-expanded={mobileOpen}
          >
            <MenuIcon className="h-6 w-6" aria-hidden="true" />
          </button>
          <Brand />
        </header>

        <main className="min-w-0 flex-1 p-5 lg:px-10 lg:py-10">
          <div className="mx-auto max-w-310">
            <Suspense fallback={<div className="h-40" aria-busy="true" />}>
              <Outlet />
            </Suspense>
          </div>
        </main>
      </div>

      <FirstLoginGuide />
    </div>
  );
}

// ── Icons ──

function MenuIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      {...props}
    >
      <line x1="3" y1="6" x2="21" y2="6" />
      <line x1="3" y1="12" x2="21" y2="12" />
      <line x1="3" y1="18" x2="21" y2="18" />
    </svg>
  );
}

function XIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      {...props}
    >
      <path d="M18 6 6 18" />
      <path d="m6 6 12 12" />
    </svg>
  );
}

function SettingsIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      {...props}
    >
      <path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  );
}

function LogOutIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      {...props}
    >
      <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
      <polyline points="16 17 21 12 16 7" />
      <line x1="21" y1="12" x2="9" y2="12" />
    </svg>
  );
}

function NavSvg({ children, ...props }: SVGProps<SVGSVGElement>) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      {...props}
    >
      {children}
    </svg>
  );
}

function HomeIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <NavSvg {...props}>
      <path d="m3 11 9-8 9 8" />
      <path d="M5 10v10h14V10" />
    </NavSvg>
  );
}

function SwapIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <NavSvg {...props}>
      <path d="M7 4v14m0 0-3-3m3 3 3-3" />
      <path d="M17 20V6m0 0-3 3m3-3 3 3" />
    </NavSvg>
  );
}

function CardIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <NavSvg {...props}>
      <rect width="20" height="14" x="2" y="5" rx="2" />
      <line x1="2" x2="22" y1="10" y2="10" />
    </NavSvg>
  );
}

function LoanIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <NavSvg {...props}>
      <line x1="3" x2="21" y1="22" y2="22" />
      <line x1="6" x2="6" y1="18" y2="11" />
      <line x1="10" x2="10" y1="18" y2="11" />
      <line x1="14" x2="14" y1="18" y2="11" />
      <line x1="18" x2="18" y1="18" y2="11" />
      <polygon points="12 2 20 7 4 7" />
    </NavSvg>
  );
}

function RepeatIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <NavSvg {...props}>
      <path d="m17 2 4 4-4 4" />
      <path d="M3 11v-1a4 4 0 0 1 4-4h14" />
      <path d="m7 22-4-4 4-4" />
      <path d="M21 13v1a4 4 0 0 1-4 4H3" />
    </NavSvg>
  );
}

function ChartIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <NavSvg {...props}>
      <path d="M3 3v18h18" />
      <path d="M18 17V9" />
      <path d="M13 17V5" />
      <path d="M8 17v-3" />
    </NavSvg>
  );
}

function ChevronsIcon({ collapsed, ...props }: SVGProps<SVGSVGElement> & { collapsed: boolean }) {
  return (
    <NavSvg {...props}>
      {collapsed ? (
        <>
          <path d="m6 17 5-5-5-5" />
          <path d="m13 17 5-5-5-5" />
        </>
      ) : (
        <>
          <path d="m11 17-5-5 5-5" />
          <path d="m18 17-5-5 5-5" />
        </>
      )}
    </NavSvg>
  );
}
