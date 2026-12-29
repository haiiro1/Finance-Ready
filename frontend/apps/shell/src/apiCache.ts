// Lecturas guardadas en memoria: volver a una sección no vuelve a pedir lo que ya llegó.
// Nada se escribe en el navegador. Se vacía al guardar algo, al cerrar o cambiar de sesión
// y al dejar la pestaña (para ver lo que se anotó en otro equipo).
const TTL_MS = 2 * 60 * 1000;

const saved = new Map<string, { at: number; response: Response }>();
const pending = new Map<string, Promise<Response>>();
let generation = 0;
let owner: number | null = null;

export function clearApiCache(): void {
  generation += 1;
  saved.clear();
  pending.clear();
}

/** Vacía lo guardado si la sesión pasa a ser de otra persona (p. ej. desde otra pestaña). */
export function setCacheOwner(userId: number): void {
  if (userId !== owner) clearApiCache();
  owner = userId;
}

if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') clearApiCache();
  });
}

/** El resumen y los reportes responden 200 aunque una parte falle: eso se vuelve a pedir. */
async function isPartial(response: Response): Promise<boolean> {
  const body = (await response
    .clone()
    .json()
    .catch(() => null)) as { errors?: object } | null;
  return Object.keys(body?.errors ?? {}).length > 0;
}

async function load(url: string, init: RequestInit): Promise<Response> {
  const started = generation;
  const response = await fetch(url, init);
  // Si algo se guardó mientras llegaba, esta respuesta puede ser anterior al cambio.
  if (response.ok && !(await isPartial(response)) && started === generation) {
    saved.set(url, { at: Date.now(), response: response.clone() });
  }
  return response;
}

export async function cachedFetch(url: string, init: RequestInit = {}): Promise<Response> {
  if (init.method && init.method !== 'GET') {
    // Antes y después: aunque la petición falle, el cambio pudo haberse aplicado.
    clearApiCache();
    try {
      return await fetch(url, init);
    } finally {
      clearApiCache();
    }
  }
  const hit = saved.get(url);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.response.clone();
  // Con señal de cancelación no se comparte: abortar una no debe cortar a las demás.
  if (init.signal) return load(url, init);
  let request = pending.get(url);
  if (!request) {
    request = load(url, init);
    pending.set(url, request);
    const done = () => {
      if (pending.get(url) === request) pending.delete(url);
    };
    void request.then(done, done);
  }
  return (await request).clone();
}
