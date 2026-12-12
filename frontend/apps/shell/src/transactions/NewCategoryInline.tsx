import { useId, useState } from 'react';
import type { FinancialCategory, FinancialCategoryType } from '@finance-ready/shared-types';
import { createFinancialCategory } from './categoriesApi';

/** "+ Nueva categoría" under a category select: creates it in place and hands it back to select it. */
export function NewCategoryInline({
  token,
  type,
  disabled = false,
  onCreated,
}: {
  token: string | null;
  type: FinancialCategoryType;
  disabled?: boolean;
  onCreated: (category: FinancialCategory) => void;
}) {
  const [draft, setDraft] = useState<{
    name: string;
    error: string | null;
    saving: boolean;
  } | null>(null);
  const errorId = useId();

  const create = async () => {
    if (!draft || !token) return;
    const name = draft.name.trim();
    if (!name) {
      setDraft({ ...draft, error: 'Escribe un nombre para la categoría.' });
      return;
    }
    setDraft({ ...draft, saving: true, error: null });
    try {
      const created = await createFinancialCategory(token, { name, type, color_token: 'slate' });
      onCreated(created);
      setDraft(null);
    } catch (caught) {
      const apiError = caught as { code?: string; message?: string } | null;
      const message =
        apiError?.code === 'category_name_conflict'
          ? 'Ya tienes una categoría con ese nombre. Elígela en la lista.'
          : (apiError?.message ?? 'No se pudo crear la categoría.');
      setDraft({ name: draft.name, saving: false, error: message });
    }
  };

  if (!draft) {
    return (
      <button
        type="button"
        onClick={() => setDraft({ name: '', error: null, saving: false })}
        disabled={disabled}
        className="self-start text-xs font-semibold text-primary hover:underline disabled:opacity-50"
      >
        + Nueva categoría
      </button>
    );
  }

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex gap-2">
        <input
          aria-label={`Nombre de la nueva categoría de ${type === 'income' ? 'ingreso' : 'gasto'}`}
          value={draft.name}
          maxLength={80}
          autoFocus
          // readOnly, not disabled: a disabled input drops focus, and Escape would then close the dialog.
          readOnly={draft.saving}
          placeholder={type === 'income' ? 'Ej: Freelance' : 'Ej: Mascotas'}
          aria-invalid={draft.error !== null}
          aria-describedby={draft.error ? errorId : undefined}
          onChange={(input) => setDraft({ ...draft, name: input.target.value, error: null })}
          onKeyDown={(key) => {
            // Enter would submit the surrounding form; Escape would close the dialog.
            if (key.key === 'Enter') {
              key.preventDefault();
              void create();
            }
            if (key.key === 'Escape') {
              key.stopPropagation();
              setDraft(null);
            }
          }}
          className="h-10 w-full min-w-0 rounded-lg border border-input bg-background px-3 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"
        />
        <button
          type="button"
          onClick={() => void create()}
          disabled={draft.saving}
          className="h-10 shrink-0 rounded-lg bg-primary px-3 text-sm font-semibold text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
        >
          {draft.saving ? 'Creando…' : 'Crear'}
        </button>
        <button
          type="button"
          onClick={() => setDraft(null)}
          disabled={draft.saving}
          className="h-10 shrink-0 rounded-lg border border-input px-3 text-sm font-semibold text-foreground hover:bg-muted disabled:opacity-50"
        >
          Cancelar
        </button>
      </div>
      {draft.error && (
        <p
          id={errorId}
          role="alert"
          className="text-xs font-semibold text-rose-700 dark:text-rose-300"
        >
          {draft.error}
        </p>
      )}
    </div>
  );
}
