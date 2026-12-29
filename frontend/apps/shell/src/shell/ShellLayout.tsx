import { Fragment, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { ThemeSwitcher } from '../ThemeSwitcher';
import { avatarSrc, completeOnboarding } from '../auth/authApi';
import { useAuth } from '../auth/useAuth';
import { OnboardingGuide } from '../onboarding/OnboardingGuide';
import { ChevronsIcon, LogOutIcon, SettingsIcon } from './icons';
import { navItems } from './navItems';
import { TabBar } from './TabBar';

const COLLAPSED_KEY = 'finance-ready.sidebar-collapsed';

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
function UserMenu({ collapsed }: { collapsed: boolean }) {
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
  collapsed,
  onToggleCollapsed,
}: {
  collapsed: boolean;
  onToggleCollapsed: () => void;
}) {
  return (
    <div className={`flex min-h-0 flex-1 flex-col gap-6 py-6 ${collapsed ? 'px-2' : 'px-4'}`}>
      <div
        className={`flex flex-none items-center ${collapsed ? 'justify-center' : 'justify-between gap-2 pl-2'}`}
      >
        {!collapsed && <Brand />}
        <button
          type="button"
          onClick={onToggleCollapsed}
          aria-label={collapsed ? 'Expandir menú' : 'Contraer menú'}
          title={collapsed ? 'Expandir menú' : 'Contraer menú'}
          className="grid h-9 w-9 flex-none place-items-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <ChevronsIcon collapsed={collapsed} className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      <nav
        className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto"
        aria-label="Navegación principal"
      >
        {navItems.map((item) => (
          <NavLink
            key={item.path}
            to={item.path}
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

      <UserMenu collapsed={collapsed} />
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
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem(COLLAPSED_KEY) === '1');
  const toggleCollapsed = () =>
    setCollapsed((value) => {
      localStorage.setItem(COLLAPSED_KEY, value ? '0' : '1');
      return !value;
    });

  // "Anotar" can be tapped while already in Movimientos: each request opens the page anew, so it
  // reads `?registrar=` again.
  const { key, search } = useLocation();
  const [requestKey, setRequestKey] = useState('');
  if (key !== requestKey && new URLSearchParams(search).has('registrar')) setRequestKey(key);

  return (
    <div className="flex min-h-screen bg-background text-foreground">
      {/* Not a scroll container, so the account menu can open over the page when collapsed. */}
      <aside
        className={`sticky top-0 z-30 hidden h-screen flex-none flex-col bg-card transition-[width] duration-200 motion-reduce:transition-none lg:flex ${collapsed ? 'w-16' : 'w-64'}`}
      >
        <SidebarContent collapsed={collapsed} onToggleCollapsed={toggleCollapsed} />
      </aside>

      <main className="min-w-0 flex-1 px-5 pb-28 pt-7 lg:px-10 lg:py-10">
        <div className="mx-auto max-w-310">
          <Suspense fallback={<div className="h-40" aria-busy="true" />}>
            <Fragment key={requestKey}>
              <Outlet />
            </Fragment>
          </Suspense>
        </div>
      </main>

      <TabBar />
      <FirstLoginGuide />
    </div>
  );
}
