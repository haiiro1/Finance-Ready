import { startTransition, useEffect, useRef, useState } from 'react';
import type { AccountDeletionPolicy, FinancialPreferences } from '@finance-ready/shared-types';
import { Link, useNavigate } from 'react-router-dom';
import {
  downloadPersonalData,
  getAccountDeletionPolicy,
  revokeOtherSessions,
} from '../auth/authApi';
import { useAuth } from '../auth/useAuth';
import { usePageTitle } from '../seo/usePageTitle';
import { getFinancialPreferences } from '../settings/settingsApi';
import { ChoicePills } from '../shell/ChoicePills';
import { BUTTON_PRIMARY, BUTTON_SECONDARY, PAGE } from '../shell/classes';
import { DialogActions, DialogShell } from '../shell/DialogShell';
import { ChevronIcon } from '../shell/icons';
import { PageHeader } from '../shell/PageHeader';
import { RowList, SectionCard } from '../shell/SectionCard';
import type { Theme } from '../theme';
import { useTheme } from '../useTheme';
import { CloseAccountDialog, PasswordDialog, ProfileDialog } from './accountDialogs';
import { ActionDialog, Field } from './ActionDialog';
import { CURRENCY_NAMES, sessionsText } from './texts';
import { FinancialCategoriesPanel } from './FinancialCategoriesPanel';
import { FinancialPreferencesDialog } from './FinancialPreferencesDialog';

type RowId =
  | 'perfil'
  | 'password'
  | 'sesiones'
  | 'moneda'
  | 'categorias'
  | 'apariencia'
  | 'descargar'
  | 'suspender'
  | 'eliminar';

const THEMES: { value: Theme; label: string }[] = [
  { value: 'light', label: 'Clara' },
  { value: 'dark', label: 'Oscura' },
  { value: 'system', label: 'Igual que tu equipo' },
];

export function ConfiguracionPage() {
  usePageTitle('Configuración', { noindex: true });
  const { user, token, updateUser, logout } = useAuth();
  const { theme, setTheme } = useTheme();
  const navigate = useNavigate();
  // The button that opened the dialog gets the focus back when it closes.
  const [opened, setOpened] = useState<{ row: RowId; by: Element | null } | null>(null);
  const dialog = opened?.row;
  // Outcome of the last action, shown in the row it came from.
  const [result, setResult] = useState<{ row: RowId; text: string } | null>(null);
  const [preferences, setPreferences] = useState<FinancialPreferences | null>(null);
  const [preferencesFailed, setPreferencesFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [policy, setPolicy] = useState<AccountDeletionPolicy | null>(null);
  const [policyFailed, setPolicyFailed] = useState(false);

  // The token rotates during a session; that must not reload the preferences.
  const tokenRef = useRef(token);
  useEffect(() => {
    tokenRef.current = token;
  }, [token]);
  const hasSession = token !== null;

  useEffect(() => {
    if (!hasSession || !tokenRef.current) return;
    const controller = new AbortController();
    getFinancialPreferences(tokenRef.current, controller.signal).then(
      (loaded) => {
        if (!controller.signal.aborted) setPreferences(loaded);
      },
      () => {
        if (!controller.signal.aborted) setPreferencesFailed(true);
      },
    );
    return () => controller.abort();
  }, [attempt, hasSession]);

  useEffect(() => {
    let cancelled = false;
    getAccountDeletionPolicy().then(
      (loaded) => {
        if (!cancelled) setPolicy(loaded);
      },
      () => {
        if (!cancelled) setPolicyFailed(true);
      },
    );
    return () => {
      cancelled = true;
    };
  }, []);

  if (!user || !token) return <p role="status">Cargando tu cuenta...</p>;

  function open(row: RowId) {
    setResult(null);
    setOpened({ row, by: document.activeElement });
  }

  function close() {
    if (opened?.by instanceof HTMLElement) opened.by.focus();
    setOpened(null);
  }

  function finish(row: RowId, text: string) {
    close();
    setResult({ row, text });
  }

  function leave(path: string, state?: object) {
    // One render for both; otherwise ProtectedRoute redirects first and drops the path and state.
    startTransition(() => {
      logout();
      navigate(path, { replace: true, state });
    });
  }

  const row = (id: RowId) => ({
    result: result?.row === id ? result.text : null,
    onAction: () => open(id),
  });
  const closing = {
    disabled: !policy?.enabled,
    unavailable: policyFailed
      ? 'No pudimos comprobar si está disponible'
      : policy && !policy.enabled
        ? 'Todavía no está disponible'
        : null,
  };

  return (
    <div className={PAGE}>
      <PageHeader
        title="Configuración"
        subtitle="Tu cuenta, tus preferencias y tus datos."
        underMore
      />

      <button
        type="button"
        onClick={() => leave('/login')}
        className={`${BUTTON_SECONDARY} max-sm:order-last sm:self-start`}
      >
        Cerrar sesión
      </button>

      <SectionCard title="Tu cuenta">
        <RowList>
          <Row
            label="Nombre y foto"
            description={user.full_name?.trim() || 'Sin nombre'}
            action="Cambiar"
            {...row('perfil')}
          />
          <Row
            label="Correo"
            description={`${user.email}, ${user.email_verified ? 'verificado' : 'sin verificar'}`}
          />
          <Row
            label="Contraseña"
            description="Al cambiarla se cierran tus otras sesiones"
            action="Cambiar"
            {...row('password')}
          />
          <Row
            label="Otras sesiones abiertas"
            description="Ciérralas si entraste en un equipo que no es tuyo"
            action="Cerrar las demás"
            {...row('sesiones')}
          />
        </RowList>
      </SectionCard>

      <SectionCard title="Preferencias">
        <RowList>
          <Row
            label="Moneda principal"
            description={
              preferences
                ? CURRENCY_NAMES[preferences.default_currency]
                : preferencesFailed
                  ? 'No pudimos cargar tu moneda'
                  : 'Cargando...'
            }
            action={preferencesFailed ? 'Reintentar' : 'Cambiar'}
            disabled={!preferences && !preferencesFailed}
            {...row('moneda')}
            {...(preferencesFailed && {
              onAction: () => {
                setPreferencesFailed(false);
                setAttempt((value) => value + 1);
              },
            })}
          />
          <Row
            label="Categorías"
            description="Las que usas para ordenar gastos e ingresos"
            action="Ordenar"
            {...row('categorias')}
          />
          <Row
            label="Apariencia"
            description={THEMES.find((option) => option.value === theme)?.label ?? ''}
            action="Cambiar"
            {...row('apariencia')}
          />
          <Row
            label="Guía de inicio"
            description="Vuelve a ver los primeros pasos"
            action="Ver de nuevo"
            to="/primeros-pasos"
          />
        </RowList>
      </SectionCard>

      <SectionCard title="Tus datos">
        <RowList>
          <Row
            label="Descargar todo"
            description="Un archivo con todo lo que has anotado"
            action="Descargar"
            {...row('descargar')}
          />
          <Row
            label="Suspender la cuenta"
            description={closing.unavailable ?? 'Eliges por cuánto tiempo y puedes volver antes'}
            action="Suspender"
            disabled={closing.disabled}
            {...row('suspender')}
          />
          <Row
            label="Eliminar la cuenta"
            description={
              closing.unavailable ??
              `Tienes ${policy?.grace_period_days ?? 14} días para arrepentirte`
            }
            action="Eliminar"
            danger
            disabled={closing.disabled}
            {...row('eliminar')}
          />
        </RowList>
      </SectionCard>

      {dialog === 'perfil' && (
        <ProfileDialog
          token={token}
          user={user}
          onUpdated={updateUser}
          onClose={close}
          onDone={(text) => finish('perfil', text)}
        />
      )}
      {dialog === 'password' && (
        <PasswordDialog
          token={token}
          onClose={close}
          onDone={(text) => finish('password', text)}
          onRecover={() => leave('/forgot-password')}
        />
      )}
      {dialog === 'sesiones' && (
        <ActionDialog
          title="Cerrar las demás sesiones"
          description="Se cierra tu cuenta en todos los otros equipos y teléfonos. Aquí sigues dentro."
          submitLabel="Cerrar las demás"
          busyLabel="Cerrando..."
          onClose={close}
          onSubmit={async () => {
            const { revoked_sessions } = await revokeOtherSessions(token);
            finish('sesiones', sessionsText(revoked_sessions));
          }}
        />
      )}
      {dialog === 'moneda' && preferences && (
        <FinancialPreferencesDialog
          token={token}
          preferences={preferences}
          onClose={close}
          onSaved={(saved) => {
            setPreferences(saved);
            finish('moneda', `${CURRENCY_NAMES[saved.default_currency]}, guardado`);
          }}
        />
      )}
      {dialog === 'categorias' && (
        <DialogShell
          title="Categorías"
          description="Crea, cambia o elimina las que usas para ordenar gastos e ingresos."
          wide
          onClose={close}
        >
          <FinancialCategoriesPanel />
        </DialogShell>
      )}
      {dialog === 'apariencia' && (
        <DialogShell
          title="Apariencia"
          description="El cambio se aplica al elegir y queda guardado en este equipo."
          onClose={close}
        >
          <div className="flex flex-1 flex-col gap-6">
            <ChoicePills label="Apariencia" options={THEMES} value={theme} onChange={setTheme} />
            <DialogActions>
              <button type="button" onClick={close} className={BUTTON_PRIMARY}>
                Listo
              </button>
            </DialogActions>
          </div>
        </DialogShell>
      )}
      {dialog === 'descargar' && (
        <ActionDialog
          title="Descargar todo"
          description="Se genera un archivo JSON en el momento. No guardamos una copia."
          submitLabel="Descargar"
          busyLabel="Generando..."
          onClose={close}
          onSubmit={async (data) => {
            await downloadPersonalData(token, { confirmation: String(data.get('confirmation')) });
            finish('descargar', 'Archivo descargado');
          }}
        >
          <Field
            label="Confirma tu correo"
            name="confirmation"
            type="email"
            required
            autoComplete="email"
            help={
              <>
                Escribe{' '}
                <strong className="font-semibold break-all text-foreground">{user.email}</strong>
              </>
            }
          />
        </ActionDialog>
      )}
      {(dialog === 'suspender' || dialog === 'eliminar') && policy && (
        <CloseAccountDialog
          token={token}
          user={user}
          policy={policy}
          suspend={dialog === 'suspender'}
          onClose={close}
          onClosed={(scheduledFor) =>
            leave('/login', { accountDeletionScheduledFor: scheduledFor })
          }
        />
      )}
    </div>
  );
}

/** On a phone the whole row is the button, with an arrow; on a computer the button has its name. */
function Row({
  label,
  description,
  action,
  onAction,
  to,
  danger = false,
  disabled = false,
  result = null,
}: {
  label: string;
  description: string;
  action?: string;
  onAction?: () => void;
  /** Makes the action a link instead of a button. */
  to?: string;
  danger?: boolean;
  disabled?: boolean;
  result?: string | null;
}) {
  const control = {
    'aria-label': `${action}: ${label}`,
    className: `inline-flex flex-none items-center rounded-[10px] text-[15px] font-semibold text-foreground no-underline transition-colors focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50 max-sm:after:absolute max-sm:after:-inset-x-2 max-sm:after:inset-y-0 max-sm:after:rounded-[10px] max-sm:focus-visible:after:ring-2 max-sm:focus-visible:after:ring-ring sm:min-h-11 sm:border sm:bg-card sm:px-4 sm:focus-visible:ring-2 sm:focus-visible:ring-ring ${
      danger
        ? 'sm:border-red-700 sm:text-red-700 sm:hover:bg-red-50 sm:dark:border-red-400 sm:dark:text-red-400 sm:dark:hover:bg-red-950/40'
        : 'sm:border-input sm:hover:bg-muted sm:dark:border-white/25'
    }`,
    children: (
      <>
        <span className="max-sm:hidden">{action}</span>
        <ChevronIcon className="h-5 w-5 sm:hidden" aria-hidden="true" />
      </>
    ),
  };
  return (
    <li className="relative flex items-center gap-3 py-3 sm:gap-5 sm:py-4">
      <div className="min-w-0 flex-1">
        <p
          className={`font-semibold sm:text-[17px] ${danger ? 'max-sm:text-red-700 max-sm:dark:text-red-400' : ''}`}
        >
          {label}
        </p>
        <p className="mt-0.5 text-sm wrap-anywhere text-muted-foreground sm:text-[15px]">
          {description}
        </p>
        {result && (
          <p
            role="status"
            className="mt-0.5 text-sm font-semibold text-primary sm:text-[15px] dark:text-teal-300"
          >
            {result}
          </p>
        )}
      </div>
      {to ? (
        <Link to={to} {...control} />
      ) : (
        action && <button type="button" onClick={onAction} disabled={disabled} {...control} />
      )}
    </li>
  );
}
