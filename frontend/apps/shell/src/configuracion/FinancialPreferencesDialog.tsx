import type { CurrencyCode, FinancialPreferences } from '@finance-ready/shared-types';
import { updateFinancialPreferences } from '../settings/settingsApi';
import { INPUT } from '../shell/classes';
import { FormField } from '../shell/FormField';
import { ActionDialog, Field } from './ActionDialog';
import { CURRENCY_NAMES } from './texts';

export function FinancialPreferencesDialog({
  token,
  preferences,
  onClose,
  onSaved,
}: {
  token: string;
  preferences: FinancialPreferences;
  onClose: () => void;
  onSaved: (preferences: FinancialPreferences) => void;
}) {
  return (
    <ActionDialog
      title="Moneda principal"
      description="Es la que aparece primero al anotar. Lo que ya registraste no se convierte."
      submitLabel="Guardar"
      busyLabel="Guardando..."
      onClose={onClose}
      onSubmit={async (data) =>
        onSaved(
          await updateFinancialPreferences(
            token,
            {
              default_currency: data.get('default_currency') as CurrencyCode,
              timezone: String(data.get('timezone')).trim(),
              locale: String(data.get('locale')).trim(),
            },
            new AbortController().signal,
          ),
        )
      }
    >
      <FormField label="Moneda" htmlFor="config-default_currency">
        <select
          id="config-default_currency"
          name="default_currency"
          defaultValue={preferences.default_currency}
          className={INPUT}
        >
          {Object.entries(CURRENCY_NAMES).map(([code, name]) => (
            <option key={code} value={code}>
              {name}
            </option>
          ))}
        </select>
      </FormField>
      <Field
        label="Zona horaria"
        name="timezone"
        required
        maxLength={64}
        defaultValue={preferences.timezone}
        placeholder="America/Santiago"
        help="Decide qué día es “hoy” en tus pagos. Por ejemplo, America/Santiago."
      />
      <Field
        label="Formato regional"
        name="locale"
        required
        pattern="[a-z]{2}-[A-Z]{2}"
        defaultValue={preferences.locale}
        placeholder="es-CL"
        help="Idioma y país, como es-CL o en-US."
      />
    </ActionDialog>
  );
}
