import { useEffect } from 'react';

const DEFAULT_TITLE = 'Finance Ready · Entiende tus deudas, cuotas y compromisos financieros';

type PageMetaOptions = {
  /** Marca la página como no indexable (rutas privadas, 404, flujos de cuenta). */
  noindex?: boolean;
};

function setRobots(noindex: boolean) {
  let tag = document.querySelector<HTMLMetaElement>('meta[name="robots"]');
  if (!noindex) {
    tag?.remove();
    return;
  }
  if (!tag) {
    tag = document.createElement('meta');
    tag.name = 'robots';
    document.head.appendChild(tag);
  }
  tag.content = 'noindex, nofollow';
}

/**
 * Título de la pestaña / resultado de Google. Pasa solo la parte específica de la
 * página: se le añade " · Finance Ready" automáticamente.
 */
export function usePageTitle(title?: string, { noindex = false }: PageMetaOptions = {}) {
  useEffect(() => {
    document.title = title ? `${title} · Finance Ready` : DEFAULT_TITLE;
    setRobots(noindex);
    return () => {
      document.title = DEFAULT_TITLE;
      setRobots(false);
    };
  }, [title, noindex]);
}
