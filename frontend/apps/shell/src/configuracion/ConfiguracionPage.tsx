import { usePageTitle } from '../seo/usePageTitle';
// Ubicacion temporal: frontend/apps/shell/src/configuracion/
// Deuda arquitectonica: mover a frontend/apps/configuracion/ cuando exista scaffold real de microfrontend.
// Cuenta, seguridad, categorias y preferencias consumen sus contratos persistentes.

import { useRef } from 'react';
import type { FormEvent, KeyboardEvent as ReactKeyboardEvent } from 'react';
import type { AccountDeletionPolicy, AuthUser } from '@finance-ready/shared-types';
import { useNavigate } from 'react-router-dom';
import { Card } from '@finance-ready/ui-kit';
import {
  avatarSrc,
  changePassword,
  closeAccount,
  deleteAvatar,
  downloadPersonalData,
  getAccountDeletionPolicy,
  revokeOtherSessions,
  updateProfile,
  uploadAvatar,
} from '../auth/authApi';
import { useAuth } from '../auth/useAuth';
import { FinancialCategoriesPanel } from './FinancialCategoriesPanel';
import { FinancialPreferencesPanel } from './FinancialPreferencesPanel';

// ── Section definitions ──

type SectionId = 'cuenta' | 'preferencias' | 'categorias' | 'seguridad' | 'riesgo';

const SECTIONS: Array<{ id: SectionId; label: string }> = [
  { id: 'cuenta', label: 'Cuenta' },
  { id: 'preferencias', label: 'Preferencias financieras' },
  { id: 'categorias', label: 'Categorias' },
  { id: 'seguridad', label: 'Seguridad' },
  { id: 'riesgo', label: 'Zona de riesgo' },
];

// ── Main page ──

export function ConfiguracionPage() {
  usePageTitle('Configuración', { noindex: true });
  const [activeSection, setActiveSection] = React.useState<SectionId>('cuenta');

  return (
    <div className="flex flex-col gap-6">
      {/* Cada panel confirma sus propias mutaciones con el servidor. */}
      <div>
        <span className="inline-flex items-center gap-2 rounded-md border bg-secondary px-2.5 py-1 text-xs font-bold text-muted-foreground">
          <span className="h-1.5 w-1.5 rounded-full bg-primary" aria-hidden="true" />
          Configuracion
        </span>
        <h2 className="mt-3 text-2xl font-bold text-foreground">Configuracion</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Cuenta, preferencias financieras, categorias, seguridad y administracion de datos.
        </p>
      </div>

      {/* Layout: nav lateral en desktop, horizontal en mobile */}
      <div className="flex flex-col gap-4 lg:grid lg:grid-cols-[220px_1fr] lg:items-start lg:gap-6">
        {/* Navigation */}
        <SettingsNav active={activeSection} onChange={setActiveSection} />

        {/* Panels */}
        <div>
          <div
            id="panel-cuenta"
            role="tabpanel"
            aria-labelledby="nav-cuenta"
            hidden={activeSection !== 'cuenta'}
          >
            <CuentaPanel />
          </div>
          <div
            id="panel-preferencias"
            role="tabpanel"
            aria-labelledby="nav-preferencias"
            hidden={activeSection !== 'preferencias'}
          >
            {activeSection === 'preferencias' ? <PreferenciasPanel /> : null}
          </div>
          <div
            id="panel-categorias"
            role="tabpanel"
            aria-labelledby="nav-categorias"
            hidden={activeSection !== 'categorias'}
          >
            <CategoriasPanel />
          </div>
          <div
            id="panel-seguridad"
            role="tabpanel"
            aria-labelledby="nav-seguridad"
            hidden={activeSection !== 'seguridad'}
          >
            <SeguridadPanel />
          </div>
          <div
            id="panel-riesgo"
            role="tabpanel"
            aria-labelledby="nav-riesgo"
            hidden={activeSection !== 'riesgo'}
          >
            <ZonaRiesgoPanel />
          </div>
        </div>
      </div>
    </div>
  );
}

// ── Settings navigation ──

function SettingsNav({
  active,
  onChange,
}: {
  active: SectionId;
  onChange: (id: SectionId) => void;
}) {
  const btnRefs = useRef<Partial<Record<SectionId, HTMLButtonElement>>>({});

  function handleKeyDown(e: ReactKeyboardEvent<HTMLButtonElement>, currentId: SectionId) {
    const ids = SECTIONS.map((s) => s.id);
    const idx = ids.indexOf(currentId);
    let nextId: SectionId | undefined;

    if (e.key === 'ArrowDown' || e.key === 'ArrowRight') nextId = ids[(idx + 1) % ids.length];
    else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft')
      nextId = ids[(idx - 1 + ids.length) % ids.length];
    else if (e.key === 'Home') nextId = ids[0];
    else if (e.key === 'End') nextId = ids[ids.length - 1];

    if (nextId) {
      e.preventDefault();
      btnRefs.current[nextId]?.focus();
      onChange(nextId);
    }
  }

  return (
    <nav aria-label="Secciones de configuracion">
      <div
        role="tablist"
        aria-label="Secciones de configuracion"
        className="flex overflow-x-auto rounded-xl border bg-card p-1.5 lg:sticky lg:top-20 lg:flex-col"
      >
        {SECTIONS.map(({ id, label }) => (
          <button
            key={id}
            id={`nav-${id}`}
            role="tab"
            aria-selected={active === id}
            aria-controls={`panel-${id}`}
            tabIndex={active === id ? 0 : -1}
            ref={(element) => {
              btnRefs.current[id] = element ?? undefined;
            }}
            onClick={() => onChange(id)}
            onKeyDown={(event) => handleKeyDown(event, id)}
            className={`h-10 shrink-0 rounded-lg px-3 text-left text-sm font-bold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${active === id ? 'bg-primary/10 text-primary' : 'text-muted-foreground hover:bg-muted hover:text-foreground'}`}
          >
            {label}
          </button>
        ))}
      </div>
    </nav>
  );
}

// ── Cuenta panel ──

function CuentaPanel() {
  const { user, token, isLoading, updateUser } = useAuth();
  // null = not edited, so the field follows the signed-in user's name.
  const [fullNameDraft, setFullName] = React.useState<string | null>(null);
  const fullName = fullNameDraft ?? user?.full_name ?? '';
  const [profileSubmitting, setProfileSubmitting] = React.useState(false);
  const [profileError, setProfileError] = React.useState<string | null>(null);
  const [profileSuccess, setProfileSuccess] = React.useState<string | null>(null);
  const [avatarBusy, setAvatarBusy] = React.useState(false);
  const [showExportForm, setShowExportForm] = React.useState(false);
  const [exportConfirmation, setExportConfirmation] = React.useState('');
  const [exportSubmitting, setExportSubmitting] = React.useState(false);
  const [exportError, setExportError] = React.useState<string | null>(null);
  const [exportSuccess, setExportSuccess] = React.useState<string | null>(null);

  async function handleProfileUpdate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setProfileError(null);
    setProfileSuccess(null);
    if (!token) {
      setProfileError('La sesion ya no es valida. Inicia sesion nuevamente.');
      return;
    }

    setProfileSubmitting(true);
    try {
      const confirmedUser = await updateProfile(token, {
        full_name: fullName.trim() || null,
      });
      updateUser(confirmedUser);
      setFullName(null);
      setProfileSuccess(
        confirmedUser.full_name ? 'Nombre actualizado correctamente.' : 'Nombre visible eliminado.',
      );
    } catch (error) {
      setFullName(null);
      setProfileError(error instanceof Error ? error.message : 'No se pudo actualizar el perfil.');
    } finally {
      setProfileSubmitting(false);
    }
  }

  async function runAvatar(call: () => Promise<AuthUser>, message: string) {
    setProfileError(null);
    setProfileSuccess(null);
    setAvatarBusy(true);
    try {
      updateUser(await call());
      setProfileSuccess(message);
    } catch (error) {
      setProfileError(error instanceof Error ? error.message : 'No se pudo cambiar la foto.');
    } finally {
      setAvatarBusy(false);
    }
  }

  function handleAvatarChange(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = ''; // lets the same file be chosen again
    if (!file || !token) return;
    if (file.size > 5 * 1024 * 1024) {
      setProfileError('La imagen pesa más de 5 MB.');
      return;
    }
    void runAvatar(() => uploadAvatar(token, file), 'Foto de perfil actualizada.');
  }

  function handleAvatarRemove() {
    if (token) void runAvatar(() => deleteAvatar(token), 'Quitaste tu foto de perfil.');
  }

  async function handlePersonalDataExport(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setExportError(null);
    setExportSuccess(null);
    if (!token) {
      setExportError('La sesion ya no es valida. Inicia sesion nuevamente.');
      return;
    }

    setExportSubmitting(true);
    try {
      await downloadPersonalData(token, { confirmation: exportConfirmation });
      setExportConfirmation('');
      setExportSuccess('Exportacion generada y descargada correctamente.');
    } catch (error) {
      setExportError(error instanceof Error ? error.message : 'No se pudo generar la exportacion.');
    } finally {
      setExportSubmitting(false);
    }
  }

  if (isLoading) {
    return (
      <Card className="p-4 lg:p-5" role="status">
        Cargando perfil...
      </Card>
    );
  }

  const displayName = user?.full_name?.trim() || 'Usuario';
  const email = user?.email ?? '';
  const emailVerified = user?.email_verified ?? false;
  const initials = displayName
    .split(' ')
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? '')
    .join('');

  return (
    <div className="flex flex-col gap-4">
      {/* Account info */}
      <Card className="p-4 lg:p-5">
        <CardHeader
          title="Informacion de la cuenta"
          description="Actualiza tu nombre visible. El correo y la identidad no se modifican."
        />

        {/* Avatar + name */}
        <div className="mb-5 flex items-center gap-4">
          <div className="flex shrink-0 flex-col items-center gap-1.5">
            {avatarSrc(user) ? (
              <img
                src={avatarSrc(user)!}
                alt="Tu foto de perfil"
                className="h-16 w-16 rounded-2xl object-cover"
              />
            ) : (
              <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-primary text-2xl font-black text-primary-foreground">
                {initials || '?'}
              </div>
            )}
            <label className="cursor-pointer text-xs font-bold text-teal-700 hover:underline focus-within:underline dark:text-teal-400">
              {avatarBusy ? 'Subiendo...' : user?.avatar_url ? 'Cambiar foto' : 'Subir foto'}
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp,image/gif"
                disabled={avatarBusy}
                onChange={handleAvatarChange}
                className="sr-only"
              />
            </label>
            {user?.avatar_url && !avatarBusy && (
              <button
                type="button"
                onClick={handleAvatarRemove}
                className="text-xs text-muted-foreground hover:text-foreground hover:underline"
              >
                Quitar
              </button>
            )}
          </div>
          <div>
            <p className="text-base font-bold text-foreground">{displayName}</p>
            <p className="text-sm text-muted-foreground">{email}</p>
            {emailVerified ? (
              <span className="mt-1.5 inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-bold text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-400">
                Email verificado
              </span>
            ) : (
              <span className="mt-1.5 inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-xs font-bold text-amber-700 dark:bg-amber-950/40 dark:text-amber-400">
                Email no verificado
              </span>
            )}
          </div>
        </div>

        {/* Profile fields */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <form onSubmit={handleProfileUpdate} className="flex flex-col gap-1.5">
            <label htmlFor="profile-full-name" className="text-xs font-bold text-foreground">
              Nombre completo
            </label>
            <input
              id="profile-full-name"
              name="full_name"
              type="text"
              value={fullName}
              onChange={(event) => setFullName(event.target.value)}
              maxLength={120}
              autoComplete="name"
              aria-describedby="profile-full-name-help"
              className="h-10 w-full rounded-lg border bg-background px-3 text-sm outline-none focus:border-teal-600 focus:ring-2 focus:ring-teal-600/20"
            />
            <div className="flex items-center justify-between gap-2">
              <p id="profile-full-name-help" className="text-xs text-muted-foreground/70">
                Opcional, maximo 120 caracteres.
              </p>
              <button
                type="submit"
                disabled={profileSubmitting}
                className="h-8 shrink-0 rounded-lg bg-teal-600 px-3 text-xs font-bold text-white hover:bg-teal-700 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {profileSubmitting ? 'Guardando...' : 'Guardar'}
              </button>
            </div>
          </form>
          <ReadField label="Correo electronico" value={email} />
          <p className="text-xs text-muted-foreground">
            La zona horaria y el formato regional se editan en Preferencias financieras.
          </p>
        </div>
        {profileError && (
          <p role="alert" className="mt-3 text-sm font-semibold text-rose-600 dark:text-rose-400">
            {profileError}
          </p>
        )}
        {profileSuccess && (
          <p
            role="status"
            className="mt-3 text-sm font-semibold text-emerald-700 dark:text-emerald-400"
          >
            {profileSuccess}
          </p>
        )}
      </Card>

      {/* Administracion de datos — neutral, fuera de zona de riesgo */}
      <Card className="p-4 lg:p-5">
        <CardHeader
          title="Administracion de datos"
          description="Exportacion de informacion personal. No es una accion destructiva."
        />
        <SettingsRow
          label="Exportar todos mis datos"
          description="Descarga un JSON versionado con tus datos persistidos. No incluye secretos, sesiones ni auditoria interna."
        >
          <button
            type="button"
            onClick={() => {
              setShowExportForm((visible) => !visible);
              setExportError(null);
              setExportSuccess(null);
              setExportConfirmation('');
            }}
            aria-expanded={showExportForm}
            className="h-9 shrink-0 rounded-lg border px-3 text-sm font-semibold text-foreground hover:bg-muted"
          >
            {showExportForm ? 'Cancelar' : 'Exportar'}
          </button>
        </SettingsRow>

        {showExportForm && (
          <form onSubmit={handlePersonalDataExport} className="rounded-lg border bg-muted/20 p-4">
            <label htmlFor="export-confirmation" className="text-xs font-bold text-foreground">
              Confirma tu correo para continuar
            </label>
            <p id="export-confirmation-help" className="mt-1 text-xs text-muted-foreground">
              Escribe exactamente <span className="font-semibold text-foreground">{email}</span>. El
              archivo se genera en el momento y no se almacena en el servidor.
            </p>
            <div className="mt-3 flex flex-col gap-2 sm:flex-row">
              <input
                id="export-confirmation"
                type="email"
                required
                value={exportConfirmation}
                onChange={(event) => setExportConfirmation(event.target.value)}
                autoComplete="email"
                aria-describedby="export-confirmation-help"
                className="h-10 min-w-0 flex-1 rounded-lg border bg-background px-3 text-sm outline-none focus:border-teal-600 focus:ring-2 focus:ring-teal-600/20"
              />
              <button
                type="submit"
                disabled={exportSubmitting}
                className="h-10 shrink-0 rounded-lg bg-teal-600 px-4 text-sm font-bold text-white hover:bg-teal-700 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {exportSubmitting ? 'Generando...' : 'Confirmar y descargar'}
              </button>
            </div>
            {exportError && (
              <p
                role="alert"
                className="mt-3 text-sm font-semibold text-rose-600 dark:text-rose-400"
              >
                {exportError}
              </p>
            )}
            {exportSuccess && (
              <p
                role="status"
                className="mt-3 text-sm font-semibold text-emerald-700 dark:text-emerald-400"
              >
                {exportSuccess}
              </p>
            )}
          </form>
        )}
      </Card>
    </div>
  );
}

// ── Preferencias financieras panel ──

function PreferenciasPanel() {
  const { user, token } = useAuth();
  if (!user || !token) return <p role="alert">Inicia sesion para consultar tus preferencias.</p>;
  return <FinancialPreferencesPanel key={user.id} token={token} />;
}

// ── Categorias panel ──

function CategoriasPanel() {
  const { user } = useAuth();
  // key resets all internal state when the user changes; the token rotates during a session
  return <FinancialCategoriesPanel key={user?.id} />;
}

// ── Seguridad panel ──

function SeguridadPanel() {
  const { user, token, logout } = useAuth();
  const navigate = useNavigate();
  const emailVerified = user?.email_verified ?? false;
  const [showPasswordForm, setShowPasswordForm] = React.useState(false);
  const [passwordSubmitting, setPasswordSubmitting] = React.useState(false);
  const [passwordError, setPasswordError] = React.useState<string | null>(null);
  const [passwordSuccess, setPasswordSuccess] = React.useState<string | null>(null);

  async function handlePasswordChange(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const currentPassword = (form.elements.namedItem('current_password') as HTMLInputElement).value;
    const newPassword = (form.elements.namedItem('new_password') as HTMLInputElement).value;
    const newPasswordConfirmation = (
      form.elements.namedItem('new_password_confirmation') as HTMLInputElement
    ).value;

    setPasswordError(null);
    setPasswordSuccess(null);
    if (!token) {
      setPasswordError('La sesion ya no es valida. Inicia sesion nuevamente.');
      return;
    }
    if (newPassword !== newPasswordConfirmation) {
      setPasswordError('Las Contraseñas nuevas no coinciden.');
      return;
    }

    setPasswordSubmitting(true);
    try {
      const result = await changePassword(token, {
        current_password: currentPassword,
        new_password: newPassword,
        new_password_confirmation: newPasswordConfirmation,
      });
      form.reset();
      setPasswordSuccess(
        result.revoked_sessions === 0
          ? 'Contraseña actualizada. No habia otras sesiones activas.'
          : `Contraseña actualizada. Se cerraron ${result.revoked_sessions} sesiones adicionales.`,
      );
    } catch (error) {
      setPasswordError(
        error instanceof Error ? error.message : 'No se pudo cambiar la Contraseña.',
      );
    } finally {
      setPasswordSubmitting(false);
    }
  }

  function recoverPassword() {
    logout();
    navigate('/forgot-password');
  }

  return (
    <Card className="p-4 lg:p-5">
      <CardHeader
        title="Seguridad"
        description="Actualiza tus credenciales y revisa las opciones de proteccion de la cuenta."
      />

      <SettingsRow
        label="Contraseña"
        description="Confirma tu Contraseña actual. La sesion actual se conserva y las demas se cierran."
      >
        <button
          type="button"
          onClick={() => {
            setShowPasswordForm((visible) => !visible);
            setPasswordError(null);
            setPasswordSuccess(null);
          }}
          aria-expanded={showPasswordForm}
          className="h-9 shrink-0 rounded-lg border px-3 text-sm font-semibold text-foreground hover:bg-muted"
        >
          {showPasswordForm ? 'Cancelar' : 'Cambiar'}
        </button>
      </SettingsRow>

      {showPasswordForm && (
        <form onSubmit={handlePasswordChange} className="mb-4 rounded-lg border bg-muted/20 p-4">
          <div className="grid gap-3 sm:grid-cols-3">
            <label className="text-xs font-bold text-foreground">
              Contraseña actual
              <input
                name="current_password"
                type="password"
                required
                autoComplete="current-password"
                className="mt-1 h-10 w-full rounded-lg border bg-background px-3 text-sm font-normal outline-none focus:border-teal-600 focus:ring-2 focus:ring-teal-600/20"
              />
            </label>
            <label className="text-xs font-bold text-foreground">
              Nueva Contraseña
              <input
                name="new_password"
                type="password"
                required
                minLength={8}
                autoComplete="new-password"
                className="mt-1 h-10 w-full rounded-lg border bg-background px-3 text-sm font-normal outline-none focus:border-teal-600 focus:ring-2 focus:ring-teal-600/20"
              />
            </label>
            <label className="text-xs font-bold text-foreground">
              Confirmar Contraseña
              <input
                name="new_password_confirmation"
                type="password"
                required
                minLength={8}
                autoComplete="new-password"
                className="mt-1 h-10 w-full rounded-lg border bg-background px-3 text-sm font-normal outline-none focus:border-teal-600 focus:ring-2 focus:ring-teal-600/20"
              />
            </label>
          </div>
          <p className="mt-2 text-xs text-muted-foreground">
            Minimo 8 caracteres, una letra y un numero.
          </p>
          {passwordError && (
            <p role="alert" className="mt-3 text-sm font-semibold text-rose-600 dark:text-rose-400">
              {passwordError}
            </p>
          )}
          {passwordSuccess && (
            <p
              role="status"
              className="mt-3 text-sm font-semibold text-emerald-700 dark:text-emerald-400"
            >
              {passwordSuccess}
            </p>
          )}
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <button
              type="submit"
              disabled={passwordSubmitting}
              className="h-9 rounded-lg bg-teal-600 px-4 text-sm font-bold text-white hover:bg-teal-700 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {passwordSubmitting ? 'Guardando...' : 'Guardar Contraseña'}
            </button>
            <button
              type="button"
              onClick={recoverPassword}
              className="text-xs font-semibold text-teal-700 hover:text-teal-800 dark:text-teal-400"
            >
              No tengo una Contraseña local
            </button>
          </div>
        </form>
      )}

      <SettingsRow
        label="Verificacion de email"
        description={
          emailVerified
            ? 'Tu direccion de email ha sido verificada.'
            : 'Tu email aun no esta verificado. Revisa tu bandeja de entrada.'
        }
      >
        {emailVerified ? (
          <span className="rounded-full bg-emerald-100 px-2.5 py-1 text-xs font-bold text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-400">
            Verificado
          </span>
        ) : (
          <span className="rounded-full bg-amber-100 px-2.5 py-1 text-xs font-bold text-amber-700 dark:bg-amber-950/40 dark:text-amber-400">
            Pendiente
          </span>
        )}
      </SettingsRow>

      <SettingsRow
        label="Sesiones activas"
        description="Puedes cerrar las demas sesiones desde Zona de riesgo. No se muestran dispositivos ni actividad sin datos reales."
        isLast
      >
        <span className="rounded-full bg-muted px-2.5 py-1 text-xs font-semibold text-muted-foreground">
          Accion disponible
        </span>
      </SettingsRow>
    </Card>
  );
}

// ── Zona de riesgo panel ──

function ZonaRiesgoPanel() {
  const navigate = useNavigate();
  const { user, token, logout } = useAuth();
  const [sessionsSubmitting, setSessionsSubmitting] = React.useState(false);
  const [sessionsError, setSessionsError] = React.useState<string | null>(null);
  const [sessionsSuccess, setSessionsSuccess] = React.useState<string | null>(null);
  const [showDeletionForm, setShowDeletionForm] = React.useState(false);
  const [deletionPassword, setDeletionPassword] = React.useState('');
  const [deletionConfirmation, setDeletionConfirmation] = React.useState('');
  const [deletionSubmitting, setDeletionSubmitting] = React.useState(false);
  const [deletionError, setDeletionError] = React.useState<string | null>(null);
  const deletionPhrase = user ? `ELIMINAR ${user.email}` : '';
  const [deletionPolicy, setDeletionPolicy] = React.useState<AccountDeletionPolicy | null>(null);
  const [policyError, setPolicyError] = React.useState<string | null>(null);

  React.useEffect(() => {
    let cancelled = false;
    getAccountDeletionPolicy()
      .then((policy) => {
        if (!cancelled) setDeletionPolicy(policy);
      })
      .catch((error: unknown) => {
        if (!cancelled)
          setPolicyError(error instanceof Error ? error.message : 'Cierre no disponible');
      });
    return () => {
      cancelled = true;
    };
  }, []);

  async function handleRevokeOtherSessions() {
    if (
      !window.confirm(
        'Se cerraran todas las demas sesiones activas. Esta sesion permanecera abierta. Deseas continuar?',
      )
    ) {
      return;
    }
    if (!token) {
      setSessionsError('La sesion ya no es valida. Inicia sesion nuevamente.');
      return;
    }

    setSessionsSubmitting(true);
    setSessionsError(null);
    setSessionsSuccess(null);
    try {
      const result = await revokeOtherSessions(token);
      setSessionsSuccess(
        result.revoked_sessions === 0
          ? 'No habia otras sesiones activas.'
          : `Se cerraron ${result.revoked_sessions} sesiones adicionales.`,
      );
    } catch (error) {
      setSessionsError(
        error instanceof Error ? error.message : 'No se pudieron cerrar las demas sesiones.',
      );
    } finally {
      setSessionsSubmitting(false);
    }
  }

  async function handleCloseAccount(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!deletionPolicy?.enabled || deletionSubmitting) return;
    if (!token || !user) {
      setDeletionError('La sesion ya no es valida. Inicia sesion nuevamente.');
      return;
    }
    if (
      !window.confirm(
        'Tu acceso se bloqueara ahora y todas tus sesiones se cerraran. Tendras 14 dias para reactivar la cuenta. Deseas continuar?',
      )
    ) {
      return;
    }

    setDeletionSubmitting(true);
    setDeletionError(null);
    try {
      const result = await closeAccount(token, {
        current_password: deletionPassword,
        confirmation: deletionConfirmation,
      });
      logout();
      navigate('/login', {
        replace: true,
        state: { accountDeletionScheduledFor: result.deletion_scheduled_for },
      });
    } catch (error) {
      setDeletionError(error instanceof Error ? error.message : 'No se pudo cerrar la cuenta.');
    } finally {
      setDeletionSubmitting(false);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <Card className="border-rose-200 p-4 dark:border-rose-900/60 lg:p-5">
        <CardHeader
          title="Zona de riesgo"
          description="Acciones sensibles o irreversibles. Requieren reautenticacion, confirmacion explicita y soporte backend."
          titleClass="text-rose-600 dark:text-rose-400"
        />

        <SettingsRow
          label="Cerrar las demas sesiones"
          description="Invalida las otras sesiones activas de tu cuenta y conserva esta sesion."
        >
          <button
            type="button"
            onClick={handleRevokeOtherSessions}
            disabled={sessionsSubmitting}
            className="h-9 shrink-0 rounded-lg border px-3 text-sm font-semibold text-foreground hover:bg-muted disabled:cursor-not-allowed disabled:opacity-50"
          >
            {sessionsSubmitting ? 'Cerrando...' : 'Cerrar sesiones'}
          </button>
        </SettingsRow>

        {sessionsError && (
          <p role="alert" className="py-3 text-sm font-semibold text-rose-600 dark:text-rose-400">
            {sessionsError}
          </p>
        )}
        {sessionsSuccess && (
          <p
            role="status"
            className="py-3 text-sm font-semibold text-emerald-700 dark:text-emerald-400"
          >
            {sessionsSuccess}
          </p>
        )}

        <SettingsRow
          label="Eliminar cuenta"
          description="Cierra el acceso de inmediato. Puedes reactivar la cuenta durante 14 dias; al vencer el plazo comienza la eliminacion definitiva."
          isLast
          labelClass="text-rose-600 dark:text-rose-400"
        >
          <button
            type="button"
            onClick={() => {
              setShowDeletionForm((visible) => !visible);
              setDeletionPassword('');
              setDeletionConfirmation('');
              setDeletionError(null);
            }}
            aria-expanded={showDeletionForm}
            disabled={!deletionPolicy?.enabled || deletionSubmitting}
            className="h-9 shrink-0 rounded-lg bg-rose-600 px-3 text-sm font-bold text-white hover:bg-rose-700 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {showDeletionForm ? 'Cancelar' : 'Eliminar cuenta'}
          </button>
        </SettingsRow>

        {(!deletionPolicy?.enabled || policyError) && (
          <p role="status" className="text-sm text-muted-foreground">
            {policyError ??
              (deletionPolicy
                ? 'El cierre de cuentas aun no esta habilitado.'
                : 'Consultando disponibilidad...')}
          </p>
        )}
        {showDeletionForm && deletionPolicy?.enabled && (
          <form
            onSubmit={handleCloseAccount}
            className="rounded-lg border border-rose-200 bg-rose-50/50 p-4 dark:border-rose-900/60 dark:bg-rose-950/20"
          >
            <p className="m-0 text-sm font-semibold text-rose-700 dark:text-rose-300">
              Se cerraran todas las sesiones ahora. Los datos se conservaran sin acceso durante 14
              dias. Al vencer el plazo ya no podras recuperarlos y se eliminaran definitivamente.
            </p>
            <label
              htmlFor="deletion-password"
              className="mt-4 block text-xs font-bold text-foreground"
            >
              Contraseña actual
            </label>
            <input
              id="deletion-password"
              type="password"
              required
              value={deletionPassword}
              onChange={(event) => setDeletionPassword(event.target.value)}
              autoComplete="current-password"
              className="mt-1 h-10 w-full rounded-lg border bg-background px-3 text-sm outline-none focus:border-rose-600 focus:ring-2 focus:ring-rose-600/20"
            />
            <label
              htmlFor="deletion-confirmation"
              className="mt-4 block text-xs font-bold text-foreground"
            >
              Confirmacion escrita
            </label>
            <p id="deletion-confirmation-help" className="mt-1 text-xs text-muted-foreground">
              Escribe exactamente{' '}
              <span className="font-semibold text-foreground">{deletionPhrase}</span>.
            </p>
            <input
              id="deletion-confirmation"
              type="text"
              required
              value={deletionConfirmation}
              onChange={(event) => setDeletionConfirmation(event.target.value)}
              aria-describedby="deletion-confirmation-help"
              autoComplete="off"
              className="mt-2 h-10 w-full rounded-lg border bg-background px-3 text-sm outline-none focus:border-rose-600 focus:ring-2 focus:ring-rose-600/20"
            />
            {deletionError && (
              <p
                role="alert"
                className="mt-3 text-sm font-semibold text-rose-600 dark:text-rose-400"
              >
                {deletionError}
              </p>
            )}
            <button
              type="submit"
              disabled={deletionSubmitting || deletionConfirmation !== deletionPhrase}
              className="mt-4 h-10 rounded-lg bg-rose-600 px-4 text-sm font-bold text-white hover:bg-rose-700 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {deletionSubmitting ? 'Cerrando cuenta...' : 'Cerrar cuenta y comenzar plazo'}
            </button>
          </form>
        )}
      </Card>

      <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/25 dark:text-rose-400">
        Durante el periodo de gracia puedes reactivar la cuenta iniciando sesion y confirmando la
        reactivacion. Una vez vencido y ejecutada la purga, no existe recuperacion automatica.
      </div>
    </div>
  );
}

// ── Sub-components ──

function CardHeader({
  title,
  description,
  compact = false,
  titleClass = '',
}: {
  title: string;
  description: string;
  compact?: boolean;
  titleClass?: string;
}) {
  return (
    <div className={compact ? '' : 'mb-4 border-b border-border pb-4'}>
      <h3 className={`text-base font-bold ${titleClass || 'text-foreground'}`}>{title}</h3>
      <p className="mt-0.5 text-xs text-muted-foreground">{description}</p>
    </div>
  );
}

function ReadField({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col gap-1.5">
      <p className="text-xs font-bold text-foreground">{label}</p>
      <div className="flex h-10 items-center rounded-lg border bg-muted/30 px-3 text-sm text-foreground">
        {value}
      </div>
      <p className="text-xs text-muted-foreground/70">
        Correo de la cuenta. No se modifica desde esta pantalla.
      </p>
    </div>
  );
}

function SettingsRow({
  label,
  description,
  children,
  isLast = false,
  labelClass = '',
}: {
  label: string;
  description: string;
  children: React.ReactNode;
  isLast?: boolean;
  labelClass?: string;
}) {
  return (
    <div
      className={`flex flex-col gap-3 py-4 sm:flex-row sm:items-center sm:justify-between ${
        isLast ? '' : 'border-b border-border'
      }`}
    >
      <div className="min-w-0 flex-1">
        <p className={`text-sm font-bold ${labelClass || 'text-foreground'}`}>{label}</p>
        <p className="mt-0.5 text-xs text-muted-foreground">{description}</p>
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}

// ── React import (needed for useState) ──
import React from 'react';
