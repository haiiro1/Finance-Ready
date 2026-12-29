import type {
  AccountDeletionRequest,
  AccountDeletionPolicy,
  AccountDeletionResponse,
  AuthResponse,
  AuthUser,
  EmailVerificationConfirmRequest,
  EmailVerificationResendRequest,
  EmailVerificationResendResponse,
  LoginRequest,
  PasswordChangeRequest,
  PasswordChangeResponse,
  PasswordRecoveryRequest,
  PasswordRecoveryResponse,
  PasswordResetConfirmRequest,
  PasswordResetConfirmResponse,
  PersonalDataExportRequest,
  ProfileUpdateRequest,
  RegisterRequest,
  RegisterResponse,
  RevokeOtherSessionsResponse,
} from '@finance-ready/shared-types';
import { appConfig } from '../config';

export class AccountPendingDeletionError extends Error {
  readonly deletionScheduledFor: string;

  constructor(deletionScheduledFor: string) {
    super('Tu cuenta está cerrada y pendiente de eliminación.');
    this.deletionScheduledFor = deletionScheduledFor;
  }
}

const EMAIL_NOT_ALLOWED_MESSAGE = 'Este correo no tiene acceso a Finance Ready';

async function isEmailNotAllowed(response: Response): Promise<boolean> {
  const payload = (await response
    .clone()
    .json()
    .catch(() => null)) as {
    detail?: { code?: string };
  } | null;
  return payload?.detail?.code === 'email_not_allowed';
}

function getCookie(name: string): string | null {
  const prefix = `${encodeURIComponent(name)}=`;
  const cookie = document.cookie
    .split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith(prefix));
  return cookie ? decodeURIComponent(cookie.slice(prefix.length)) : null;
}

function csrfHeaders(): Record<string, string> {
  const token = getCookie(appConfig.csrfCookieName);
  return token ? { 'X-CSRF-Token': token } : {};
}

export async function login(request: LoginRequest): Promise<AuthResponse> {
  const response = await fetch(`${appConfig.apiUrl}/auth/login`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(request),
  });
  if (!response.ok) {
    if (response.status === 409) {
      const payload = (await response.json().catch(() => null)) as {
        detail?: { code?: string; deletion_scheduled_for?: string };
      } | null;
      if (
        payload?.detail?.code === 'account_pending_deletion' &&
        payload.detail.deletion_scheduled_for
      ) {
        throw new AccountPendingDeletionError(payload.detail.deletion_scheduled_for);
      }
    }
    if (response.status === 410) {
      throw new Error('Pasó el plazo para recuperar esta cuenta.');
    }
    if (response.status === 401) throw new Error('El correo o la contraseña no coinciden.');
    if (response.status === 403) {
      if (await isEmailNotAllowed(response)) throw new Error(EMAIL_NOT_ALLOWED_MESSAGE);
      throw new Error('Primero confirma tu correo.');
    }
    throw new Error('No pudimos iniciar tu sesión. Intenta de nuevo.');
  }
  return response.json() as Promise<AuthResponse>;
}

export async function register(request: RegisterRequest): Promise<RegisterResponse> {
  const response = await fetch(`${appConfig.apiUrl}/auth/register`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(request),
  });
  if (!response.ok) {
    if (response.status === 403 && (await isEmailNotAllowed(response))) {
      throw new Error(EMAIL_NOT_ALLOWED_MESSAGE);
    }
    if (response.status === 409) throw new Error('Ya hay una cuenta con ese correo.');
    if (response.status === 422)
      throw new Error('La contraseña debe tener al menos 8 caracteres, una letra y un número');
    throw new Error('No pudimos crear tu cuenta. Intenta de nuevo.');
  }
  return response.json() as Promise<RegisterResponse>;
}

export async function getMe(token: string): Promise<AuthUser> {
  const response = await fetch(`${appConfig.apiUrl}/auth/me`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!response.ok) {
    throw new Error('Sesion invalida');
  }
  return response.json() as Promise<AuthUser>;
}

export async function updateProfile(
  token: string,
  request: ProfileUpdateRequest,
): Promise<AuthUser> {
  const response = await fetch(`${appConfig.apiUrl}/auth/me`, {
    method: 'PATCH',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(request),
  });
  if (!response.ok) {
    if (response.status === 401) throw new Error('La sesion ya no es valida');
    if (response.status === 422) {
      throw new Error('El nombre debe tener como máximo 120 caracteres');
    }
    throw new Error('No se pudo actualizar el perfil');
  }
  return response.json() as Promise<AuthUser>;
}

/** Marks the first-login guide as done, whether the user finished or skipped it. */
export async function completeOnboarding(token: string): Promise<AuthUser> {
  const response = await fetch(`${appConfig.apiUrl}/auth/me/onboarding`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!response.ok) {
    if (response.status === 401) throw new Error('La sesion ya no es valida');
    throw new Error('No se pudo guardar el avance de la guia');
  }
  return response.json() as Promise<AuthUser>;
}

/** Absolute URL of the user's picture, or null to fall back to initials. */
export function avatarSrc(user: AuthUser | null | undefined): string | null {
  return user?.avatar_url ? `${appConfig.apiUrl}${user.avatar_url}` : null;
}

export async function uploadAvatar(token: string, file: File): Promise<AuthUser> {
  const body = new FormData();
  body.append('file', file);
  const response = await fetch(`${appConfig.apiUrl}/auth/me/avatar`, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${token}` },
    body,
  });
  if (!response.ok) {
    if (response.status === 401) throw new Error('La sesion ya no es valida');
    const detail = (await response.json().catch(() => null))?.detail;
    throw new Error(detail?.message ?? 'No se pudo subir la foto');
  }
  return response.json() as Promise<AuthUser>;
}

export async function deleteAvatar(token: string): Promise<AuthUser> {
  const response = await fetch(`${appConfig.apiUrl}/auth/me/avatar`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!response.ok) {
    if (response.status === 401) throw new Error('La sesion ya no es valida');
    throw new Error('No se pudo quitar la foto');
  }
  return response.json() as Promise<AuthUser>;
}

export async function downloadPersonalData(
  token: string,
  request: PersonalDataExportRequest,
): Promise<void> {
  const response = await fetch(`${appConfig.apiUrl}/auth/data-export`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(request),
  });
  if (!response.ok) {
    if (response.status === 400) throw new Error('El correo de confirmación no coincide');
    if (response.status === 401) throw new Error('La sesion ya no es valida');
    throw new Error('No se pudo generar el archivo');
  }

  const blob = await response.blob();
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `finance-ready-personal-data-${new Date().toISOString().slice(0, 10)}.json`;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 0);
}

export async function getAccountDeletionPolicy(): Promise<AccountDeletionPolicy> {
  const response = await fetch(`${appConfig.apiUrl}/auth/account-deletion`, {
    cache: 'no-store',
  });
  if (!response.ok) throw new Error('No se pudo consultar la disponibilidad del cierre');
  return response.json() as Promise<AccountDeletionPolicy>;
}

export async function closeAccount(
  token: string,
  request: AccountDeletionRequest,
): Promise<AccountDeletionResponse> {
  const response = await fetch(`${appConfig.apiUrl}/auth/account-deletion`, {
    method: 'POST',
    credentials: 'include',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(request),
  });
  if (!response.ok) {
    if (response.status === 503) throw new Error('Esta opción todavía no está disponible');
    if (response.status === 400) {
      throw new Error('La contraseña o la frase de confirmación no coinciden');
    }
    if (response.status === 429) {
      throw new Error('Demasiados intentos. Espera unos minutos y vuelve a probar');
    }
    if (response.status === 409) {
      throw new Error('Primero debes crear una contraseña para tu cuenta');
    }
    if (response.status === 401) throw new Error('La sesion ya no es valida');
    throw new Error('No se pudo cerrar la cuenta');
  }
  return response.json() as Promise<AccountDeletionResponse>;
}

/** The server rejected the session, as opposed to a network or server failure. */
export class SessionInvalidError extends Error {
  constructor() {
    super('Sesion invalida');
  }
}

export async function refreshSession(): Promise<AuthResponse> {
  const response = await fetch(`${appConfig.apiUrl}/auth/refresh`, {
    method: 'POST',
    credentials: 'include',
    headers: csrfHeaders(),
  });
  if (response.status === 401 || response.status === 403) throw new SessionInvalidError();
  if (!response.ok) throw new Error('No se pudo renovar la sesion');
  return response.json() as Promise<AuthResponse>;
}

export async function logout(token: string): Promise<void> {
  const response = await fetch(`${appConfig.apiUrl}/auth/logout`, {
    method: 'POST',
    credentials: 'include',
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!response.ok) throw new Error('Error al cerrar la sesion remota');
}

export async function requestPasswordRecovery(
  request: PasswordRecoveryRequest,
): Promise<PasswordRecoveryResponse> {
  const response = await fetch(`${appConfig.apiUrl}/auth/password-recovery/request`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(request),
  });
  if (!response.ok) throw new Error('Error al procesar la solicitud');
  return response.json() as Promise<PasswordRecoveryResponse>;
}

export async function confirmPasswordReset(
  request: PasswordResetConfirmRequest,
): Promise<PasswordResetConfirmResponse> {
  const response = await fetch(`${appConfig.apiUrl}/auth/password-recovery/confirm`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(request),
  });
  if (!response.ok) {
    if (response.status === 400) throw new Error('El código no es correcto o ya venció.');
    if (response.status === 422)
      throw new Error('La contraseña debe tener al menos 8 caracteres, una letra y un número');
    throw new Error('No pudimos cambiar tu contraseña. Intenta de nuevo.');
  }
  return response.json() as Promise<PasswordResetConfirmResponse>;
}

export async function changePassword(
  token: string,
  request: PasswordChangeRequest,
): Promise<PasswordChangeResponse> {
  const response = await fetch(`${appConfig.apiUrl}/auth/password/change`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(request),
  });
  if (!response.ok) {
    if (response.status === 400) throw new Error('La contraseña actual es incorrecta');
    if (response.status === 409) {
      throw new Error('Tu cuenta no tiene contraseña. Créala desde “No recuerdo mi contraseña”.');
    }
    if (response.status === 422) {
      throw new Error(
        'La nueva contraseña debe tener al menos 8 caracteres, una letra y un número',
      );
    }
    if (response.status === 401) throw new Error('La sesion ya no es valida');
    throw new Error('No se pudo cambiar la contraseña');
  }
  return response.json() as Promise<PasswordChangeResponse>;
}

export async function revokeOtherSessions(token: string): Promise<RevokeOtherSessionsResponse> {
  const response = await fetch(`${appConfig.apiUrl}/auth/sessions/revoke-others`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!response.ok) {
    if (response.status === 401) throw new Error('La sesion ya no es valida');
    throw new Error('No se pudieron cerrar las demás sesiones');
  }
  return response.json() as Promise<RevokeOtherSessionsResponse>;
}

export async function confirmEmailVerification(
  request: EmailVerificationConfirmRequest,
): Promise<{ message: string }> {
  const response = await fetch(`${appConfig.apiUrl}/auth/email-verification/confirm`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(request),
  });
  if (!response.ok) {
    if (response.status === 400) throw new Error('El código no es correcto o ya venció.');
    throw new Error('No pudimos confirmar tu correo. Intenta de nuevo.');
  }
  return response.json() as Promise<{ message: string }>;
}

export async function resendEmailVerification(
  request: EmailVerificationResendRequest,
): Promise<EmailVerificationResendResponse> {
  const response = await fetch(`${appConfig.apiUrl}/auth/email-verification/resend`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(request),
  });
  if (!response.ok) throw new Error('Error al reenviar el codigo');
  return response.json() as Promise<EmailVerificationResendResponse>;
}
