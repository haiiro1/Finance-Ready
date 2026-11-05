# HU-0307 — Gestionar expiración y revocación de sesiones

## Objetivo

La sesión se mantiene mientras exista actividad y expira tras 30 minutos de inactividad, sin poder
superar 8 horas desde el login. Logout y recuperación de contraseña revocan la sesión en servidor.

## Registro de cambio de alcance

La versión inicial de esta HU excluía refresh tokens, cookies, CSRF y expiración deslizante. El
2026-10-19 se aprobó reemplazar ese contrato por el diseño descrito en este documento: 30 minutos
de inactividad renovables, límite absoluto de 8 horas y refresh rotativo HttpOnly. Esta decisión no
es compatible con los criterios originales; los criterios vigentes son los de esta versión.

## Decisiones aprobadas

- Idle timeout configurable: `SESSION_IDLE_TIMEOUT_MINUTES=30`.
- Límite absoluto configurable: `SESSION_ABSOLUTE_TIMEOUT_HOURS=8`.
- JWT Bearer con `sub`, `sid` y `exp`; vive sólo en memoria del frontend.
- Refresh token opaco, rotativo, guardado sólo como hash en servidor y enviado en cookie
  `HttpOnly`, `SameSite=Lax` y `Secure` configurable.
- Protección CSRF double-submit para refresh mediante cookie legible y header `X-CSRF-Token`.
- Logout exige el JWT Bearer actual; la cabecera `Authorization` no se adjunta automáticamente en
  requests cross-site y no necesita el mecanismo CSRF de la cookie refresh.
- Ventana configurable de 30 segundos para tolerar una rotación concurrente del refresh token.
- Los refresh tokens incluyen una versión firmada. Si llega la versión anterior dentro de la
  gracia, el servidor reconstruye y reenvía la versión vigente sin volver a rotarla.
- Cada request autenticado y cada refresh válido actualiza `last_activity_at` y desplaza
  `expires_at` hasta `min(now + idle_timeout, absolute_expires_at)`.
- El frontend renueva como máximo una vez por minuto ante `pointerdown`, teclado, scroll o retorno
  a una pestaña visible. No existe renovación de fondo sin actividad.
- La UI avisa cinco minutos antes del vencimiento por inactividad y permite continuar o cerrar.

## Contrato backend

`AuthSession` persiste:

- `id`, `user_id`, `created_at`, `revoked_at`;
- `expires_at`, `absolute_expires_at`, `last_activity_at`;
- hash del refresh actual, hash del refresh anterior y vigencia de gracia;
- hash del token CSRF.

Registro, login local, login Google y refresh responden:

```json
{
  "access_token": "<jwt>",
  "token_type": "bearer",
  "expires_at": "2026-10-19T22:30:00Z",
  "session_expires_at": "2026-10-19T22:30:00Z",
  "absolute_expires_at": "2026-10-20T06:00:00Z",
  "user": {}
}
```

Rutas nuevas o ajustadas:

- `POST /api/v1/auth/refresh`: exige refresh cookie, cookie CSRF y header CSRF coincidente; rota
  refresh y JWT, y extiende el idle timeout sin superar el límite absoluto.
- `POST /api/v1/auth/logout`: exige `Authorization: Bearer`, revoca la sesión identificada por su
  `sid` y elimina ambas cookies. Bearer ausente, inválido o expirado responde `401`.
- Endpoints protegidos: validan firma, `exp`, `sid`, sesión no revocada, idle timeout, límite
  absoluto y estado del usuario antes de registrar actividad.

El cambio de contraseña por recuperación revoca todas las sesiones activas del usuario dentro de
la misma transacción.

## Contrato frontend

- El access token y el usuario viven sólo en estado React; se eliminan las keys legacy de
  `localStorage` al arrancar.
- Un marcador local sin credenciales evita recuperar automáticamente una sesión después de un
  logout explícito cuya llamada remota haya fallado; se elimina al autenticar nuevamente.
- Login, registro y Google usan `credentials: include` para recibir cookies.
- Al recargar, `AuthProvider` intenta `POST /auth/refresh`; si falla, queda no autenticado.
- La actividad visible solicita refresh de forma limitada a una vez por minuto.
- Los timers usan `session_expires_at`; al vencer limpian el estado y solicitan logout best-effort.
- `AuthResponse` y `RegisterResponse` compartidos incluyen las tres expiraciones.

## Seguridad y operación

- En producción debe configurarse `AUTH_COOKIE_SECURE=true` y servirse frontend/API por HTTPS;
  `Settings` rechaza el arranque si `APP_ENV=production` mantiene la cookie insegura.
- Si frontend y API usan subdominios distintos, `CSRF_COOKIE_DOMAIN` debe ser el dominio padre
  compartido para que el frontend pueda leer la cookie CSRF; el refresh HttpOnly sigue host-only.
- CORS debe conservar orígenes explícitos y `allow_credentials=true`.
- Cambiar `SECRET_KEY` invalida JWT y hashes de refresh/CSRF existentes.
- Los JWT legacy sin `sid` requieren una reautenticación única.
- Las sesiones creadas por la primera migración, sin refresh hash, continúan sólo hasta su
  expiración vigente y luego requieren reautenticación.
- No se implementan MFA, gestión de dispositivos, “cerrar todas las sesiones” ni limpieza
  programada de sesiones antiguas.

## Criterios de aceptación

- [x] Configuración rechaza duraciones inválidas.
- [x] Sesión deslizante de 30 minutos con tope absoluto de 8 horas.
- [x] JWT nuevo contiene `sub`, `sid` y `exp`.
- [x] Refresh opaco rotativo en cookie HttpOnly y sólo hasheado en base de datos.
- [x] Refresh está protegido con CSRF double-submit y logout exige Bearer válido.
- [x] Logout revoca únicamente la sesión actual.
- [x] Recuperación de contraseña revoca todas las sesiones del usuario.
- [x] Access token no se persiste en `localStorage`.
- [x] Recarga del navegador recupera una sesión válida mediante refresh.
- [x] Actividad de usuario renueva la ventana idle; inactividad no genera refresh automático.
- [x] Aviso visible cinco minutos antes de expirar.
- [ ] Migraciones verificadas sobre PostgreSQL con upgrade, downgrade y upgrade.
- [ ] Suite backend y validaciones frontend ejecutadas tras este cambio de alcance.
- [ ] Flujo manual validado en navegador.

## Validación pendiente

No ejecutar sin solicitud explícita:

```powershell
docker compose exec backend uv run alembic upgrade head
docker compose exec backend uv run pytest -q
docker compose exec backend uv run ruff check .
docker compose exec frontend pnpm lint
docker compose exec frontend pnpm build
```

Validación manual mínima:

1. Login: confirmar cookies refresh HttpOnly y CSRF, y ausencia de token en localStorage.
2. Mantener actividad por más de 30 minutos: la sesión debe continuar y respetar el tope de 8 h.
3. Dejar 25 minutos sin actividad: aparece el aviso; continuar renueva la sesión.
4. Dejar 30 minutos sin actividad: vuelve a login y refresh responde `401`.
5. Logout: el JWT anterior responde `401`; una segunda sesión permanece válida.
6. Recuperar contraseña: todas las sesiones previas responden `401`.

## Riesgos residuales

- El frontend no tiene runner de tests; el comportamiento de actividad, aviso y cookies requiere
  validación manual.
- La versión anterior sólo se acepta durante la ventana de gracia; fuera de ella se considera
  posible reutilización y revoca la sesión.
- Cada request protegido actualiza la sesión y agrega una escritura a base de datos.
- Si logout falla por red, el marcador evita recuperarla en esa instalación, pero la cookie y la
  sesión remota siguen válidas hasta expirar o revocarse desde el servidor.
- Sin una política de retención, la tabla `auth_sessions` seguirá creciendo.
- `SameSite=Lax` supone que frontend y API se despliegan en un contexto same-site; un despliegue
  cross-site requerirá revisar `SameSite=None`, `Secure`, dominio de cookies y la política CORS.

## Estado

Implementada el 2026-10-19 y clasificada en `terminado` el 2026-11-05 tras corroborar el contrato
backend, frontend y la cobertura agregada en `af82c05`. Las validaciones técnicas y manuales
enumeradas en este documento continúan pendientes de ejecución por la política del executor.
