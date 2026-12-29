const drafts = new Map<string, unknown>();

/**
 * What was typed in a form that closed without saving, kept in memory until the page reloads.
 * Keys carry the user id, so another account on the same tab never sees it.
 */
export const readDraft = <T>(key: string) => drafts.get(key) as T | undefined;
export const saveDraft = (key: string, value: unknown) => void drafts.set(key, value);
export const clearDraft = (key: string) => void drafts.delete(key);
