import { useState } from 'react';
import type { ChangeEvent } from 'react';
import type { AccountDeletionPolicy, AuthUser } from '@finance-ready/shared-types';
import {
  avatarSrc,
  changePassword,
  closeAccount,
  deleteAvatar,
  updateProfile,
  uploadAvatar,
} from '../auth/authApi';
import { ChoicePills } from '../shell/ChoicePills';
import { BUTTON_SECONDARY, BUTTON_TEXT } from '../shell/classes';
import { ActionDialog, Field } from './ActionDialog';
import { sessionsText } from './texts';

const DAY_MS = 24 * 60 * 60 * 1000;

export function ProfileDialog({
  token,
  user,
  onUpdated,
  onClose,
  onDone,
}: {
  token: string;
  user: AuthUser;
  onUpdated: (user: AuthUser) => void;
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const [photoBusy, setPhotoBusy] = useState(false);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const photo = avatarSrc(user);

  async function changePhoto(call: () => Promise<AuthUser>) {
    setPhotoError(null);
    setPhotoBusy(true);
    try {
      onUpdated(await call());
    } catch (error) {
      setPhotoError(error instanceof Error ? error.message : 'No se pudo cambiar la foto.');
    } finally {
      setPhotoBusy(false);
    }
  }

  function handleFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = ''; // lets the same file be chosen again
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) {
      setPhotoError('La imagen pesa más de 5 MB.');
      return;
    }
    void changePhoto(() => uploadAvatar(token, file));
  }

  return (
    <ActionDialog
      title="Nombre y foto"
      description="Así te saludamos en la app. La foto se guarda apenas la eliges."
      submitLabel="Guardar nombre"
      busyLabel="Guardando..."
      disabled={photoBusy}
      onClose={onClose}
      onSubmit={async (data) => {
        const full_name = String(data.get('full_name')).trim() || null;
        onUpdated(await updateProfile(token, { full_name }));
        onDone(full_name ? 'Nombre guardado' : 'Quitaste tu nombre');
      }}
    >
      <div className="flex flex-wrap items-center gap-3">
        {photo ? (
          <img
            src={photo}
            alt="Tu foto de perfil"
            className="h-16 w-16 rounded-full object-cover"
          />
        ) : (
          <span
            aria-hidden="true"
            className="grid h-16 w-16 place-items-center rounded-full bg-straw text-2xl font-semibold text-straw-foreground"
          >
            {(user.full_name?.trim() || user.email)[0]?.toUpperCase()}
          </span>
        )}
        <label
          className={`${BUTTON_SECONDARY} cursor-pointer focus-within:ring-2 focus-within:ring-ring`}
        >
          {photoBusy ? 'Guardando...' : photo ? 'Cambiar foto' : 'Subir foto'}
          <input
            type="file"
            accept="image/jpeg,image/png,image/webp,image/gif"
            disabled={photoBusy}
            onChange={handleFile}
            className="sr-only"
          />
        </label>
        {photo && (
          <button
            type="button"
            disabled={photoBusy}
            onClick={() => void changePhoto(() => deleteAvatar(token))}
            className={`px-2 ${BUTTON_TEXT}`}
          >
            Quitar foto
          </button>
        )}
      </div>
      {photoError && (
        <p role="alert" className="font-semibold text-red-700 dark:text-red-400">
          {photoError}
        </p>
      )}
      <Field
        label="Nombre"
        name="full_name"
        maxLength={120}
        autoComplete="name"
        defaultValue={user.full_name ?? ''}
      />
    </ActionDialog>
  );
}

export function PasswordDialog({
  token,
  onClose,
  onDone,
  onRecover,
}: {
  token: string;
  onClose: () => void;
  onDone: (message: string) => void;
  onRecover: () => void;
}) {
  return (
    <ActionDialog
      title="Cambiar contraseña"
      description="Aquí sigues dentro. Tus otras sesiones se cierran."
      submitLabel="Guardar contraseña"
      busyLabel="Guardando..."
      onClose={onClose}
      onSubmit={async (data) => {
        const request = {
          current_password: String(data.get('current_password')),
          new_password: String(data.get('new_password')),
          new_password_confirmation: String(data.get('new_password_confirmation')),
        };
        if (request.new_password !== request.new_password_confirmation) {
          throw new Error('Las contraseñas nuevas no coinciden.');
        }
        const { revoked_sessions } = await changePassword(token, request);
        onDone(`Contraseña guardada. ${sessionsText(revoked_sessions)}`);
      }}
    >
      <Field
        label="Contraseña actual"
        name="current_password"
        type="password"
        required
        autoComplete="current-password"
      />
      <Field
        label="Contraseña nueva"
        name="new_password"
        type="password"
        required
        minLength={8}
        autoComplete="new-password"
        help="Mínimo 8 caracteres, con una letra y un número."
      />
      <Field
        label="Repite la contraseña nueva"
        name="new_password_confirmation"
        type="password"
        required
        minLength={8}
        autoComplete="new-password"
      />
      <button type="button" onClick={onRecover} className={`self-start ${BUTTON_TEXT}`}>
        No recuerdo mi contraseña
      </button>
    </ActionDialog>
  );
}

/** Suspends or deletes the account. Both lock it now and remove it at the end of the term. */
export function CloseAccountDialog({
  token,
  user,
  policy,
  suspend,
  onClose,
  onClosed,
}: {
  token: string;
  user: AuthUser;
  policy: AccountDeletionPolicy;
  suspend: boolean;
  onClose: () => void;
  onClosed: (scheduledFor: string) => void;
}) {
  const [openedAt] = useState(() => Date.now());
  const [suspendDays, setSuspendDays] = useState(policy.suspension_days[0]);
  const [confirmation, setConfirmation] = useState('');
  const phrase = `${suspend ? 'SUSPENDER' : 'ELIMINAR'} ${user.email}`;
  const days = suspend ? suspendDays : policy.grace_period_days;
  const deadline = new Date(openedAt + days * DAY_MS).toLocaleDateString('es-CL', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });

  return (
    <ActionDialog
      title={suspend ? 'Suspender la cuenta' : 'Eliminar la cuenta'}
      description={
        suspend
          ? 'Se cierran todas tus sesiones. Para volver, inicia sesión antes de la fecha límite.'
          : `Se cierran todas tus sesiones. Tienes ${days} días para arrepentirte: basta con iniciar sesión.`
      }
      submitLabel={suspend ? 'Suspender' : 'Eliminar'}
      busyLabel={suspend ? 'Suspendiendo...' : 'Eliminando...'}
      danger
      disabled={confirmation.trim() !== phrase}
      onClose={onClose}
      onSubmit={async (data) => {
        const result = await closeAccount(token, {
          current_password: String(data.get('current_password')),
          confirmation: phrase,
          ...(suspend ? { suspend_days: suspendDays } : {}),
        });
        onClosed(result.deletion_scheduled_for);
      }}
    >
      {suspend && (
        <fieldset>
          <legend className="mb-2 font-semibold">¿Por cuánto tiempo?</legend>
          <ChoicePills
            options={policy.suspension_days.map((option) => ({
              value: String(option),
              label: `${option} días`,
            }))}
            value={String(suspendDays)}
            onChange={(value) => setSuspendDays(Number(value))}
          />
        </fieldset>
      )}
      <p className="rounded-[10px] bg-red-50 px-4 py-3 text-red-800 dark:bg-red-950/40 dark:text-red-300">
        Si no vuelves antes del <strong className="font-semibold">{deadline}</strong>, la cuenta y
        todo lo que anotaste se borran para siempre.
      </p>
      <Field
        label="Tu contraseña"
        name="current_password"
        type="password"
        required
        autoComplete="current-password"
      />
      <Field
        label="Confirmación"
        name="confirmation"
        required
        autoComplete="off"
        autoCapitalize="none"
        spellCheck={false}
        value={confirmation}
        onChange={(event) => setConfirmation(event.target.value)}
        help={
          <>
            Escribe <strong className="font-semibold break-all text-foreground">{phrase}</strong>
          </>
        }
      />
    </ActionDialog>
  );
}
