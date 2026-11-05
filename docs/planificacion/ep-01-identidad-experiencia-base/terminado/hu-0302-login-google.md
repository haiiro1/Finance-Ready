# HU-0302 — Integrar inicio de sesión con Google

## Objetivo

Convertir el botón existente `Iniciar sesión con Google` en un flujo real de autenticación
federada usando Google Identity Services y OpenID Connect.

El frontend debe obtener un ID token de Google, el backend debe validarlo contra el client ID
configurado y, solamente después de una validación exitosa, Finance Ready debe emitir su JWT
propio y establecer la sesión normal de la aplicación.

Esta integración no solicita permisos de Gmail, no lee correos y no participa en el envío de
mensajes. Resend continúa siendo el único proveedor de correo transaccional.

## Historia de usuario

Como usuario
quiero iniciar sesión con mi cuenta de Google
para acceder a Finance Ready sin crear ni recordar otra contraseña.

## Dependencias

- El flujo actual de autenticación local debe continuar operativo.
- Google Cloud debe disponer de un OAuth client de tipo `Web application`.
- `http://localhost:5173` debe estar registrado como origen JavaScript autorizado.
- La migración `f2b3c4d5e6a7` debe estar aplicada antes de crear la siguiente migración.
- La política de redirecciones de `HU-0117` debe mantenerse: autenticación exitosa termina
  en `/dashboard`.

## Criterios de aceptación

- [ ] El botón se presenta como `Continuar con Google` o `Iniciar sesión con Google`, nunca
  como acceso a Gmail.
- [ ] El frontend usa Google Identity Services y obtiene un ID token en `credential`.
- [ ] El frontend envía el token a `POST /api/v1/auth/google`.
- [ ] El backend valida criptográficamente el token mediante una librería oficial o aprobada;
  no decodifica el JWT sin verificarlo.
- [ ] La validación comprueba firma, `aud`, `iss`, `exp`, `sub`, `email` y
  `email_verified`.
- [ ] `aud` debe coincidir con `GOOGLE_CLIENT_ID` configurado por el backend.
- [ ] `sub` se usa como identidad estable del proveedor; el email no reemplaza a `sub` como
  clave de identidad.
- [ ] Un usuario nuevo de Google crea una cuenta activa con email verificado y sin contraseña
  ficticia.
- [ ] Un usuario que ya tiene una identidad Google vinculada recibe el JWT normal de Finance
  Ready.
- [ ] Una cuenta inactiva no puede iniciar sesión con Google.
- [ ] Si existe una cuenta local con el mismo email pero sin identidad Google vinculada, el
  backend responde `409 google_link_required` y no vincula automáticamente las cuentas.
- [ ] El frontend explica que debe iniciar sesión con contraseña; no afirma que el email no
  existe ni crea una cuenta duplicada.
- [ ] Tokens inválidos, expirados, emitidos para otro client ID o con email no verificado no
  crean usuarios ni sesiones.
- [ ] El backend no almacena el ID token, access token ni refresh token de Google.
- [ ] Finance Ready solicita solamente identidad básica: `openid`, `email` y `profile`.
- [ ] El login tradicional por email y contraseña continúa funcionando.
- [ ] Recuperación y verificación de email existentes no presentan regresiones.
- [ ] No se reintroducen rutas `/gmail`, credenciales Gmail ni OAuth para envío de correos.
- [ ] Configuración local, Docker y ejemplos de entorno quedan documentados sin secretos.
- [ ] Backend Ruff/Pytest, migraciones PostgreSQL y frontend lint/build pasan.

## Decisiones de seguridad

### Identidad estable

Persistir una identidad externa con:

```text
provider = google
provider_subject = token.sub
```

La combinación `(provider, provider_subject)` debe ser única. No usar el email como
identificador del proveedor porque puede cambiar.

### Colisión con cuenta local

No vincular automáticamente por coincidencia de email. Si el email ya pertenece a una cuenta
local sin identidad Google, devolver conflicto. La vinculación autenticada desde
Configuración queda fuera de esta HU y deberá diseñarse por separado.

Esta decisión evita que una identidad externa tome una cuenta local sólo por compartir una
dirección declarada o previamente verificada.

### Tokens

- El ID token sólo se usa durante la solicitud de login.
- No persistir tokens de Google.
- No registrar `credential` ni claims completos.
- No enviar el token de Google como JWT de sesión de Finance Ready.
- Emitir el access token existente mediante `create_access_token()` después de validar y
  resolver al usuario.

## Decisiones de persistencia

### `users.hashed_password`

Modificar `users.hashed_password` para aceptar `NULL`.

Reglas:

- Usuario local: mantiene un hash válido.
- Usuario creado por Google: `hashed_password = NULL`.
- Nunca generar ni almacenar una contraseña aleatoria o conocida por el servidor.
- `authenticate_user()` debe rechazar de forma genérica el login local cuando el hash sea
  `NULL`, sin revelar que la cuenta usa Google.
- La recuperación de contraseña no debe alterarse silenciosamente dentro de esta HU. Si el
  comportamiento actual permite crear una contraseña mediante recuperación, documentarlo y
  probarlo; si se decide bloquearlo para cuentas federadas, requiere una decisión explícita
  adicional.

### Nueva tabla `user_identities`

Crear un modelo equivalente a:

```text
id                  bigint/integer primary key
user_id             foreign key users.id, not null, indexed
provider            varchar, not null
provider_subject    varchar, not null
provider_email      varchar, not null
created_at          timestamp, not null
updated_at          timestamp, not null
```

Restricciones obligatorias:

- `UNIQUE(provider, provider_subject)`.
- `UNIQUE(user_id, provider)` para impedir dos identidades Google en una misma cuenta.
- `provider` normalizado y validado; para esta HU sólo se admite `google`.
- La eliminación de usuario no se redefine en esta HU.

`provider_email` es información de auditoría y presentación; no sustituye a
`provider_subject` para buscar la identidad.

## Contrato backend

### Endpoint

```http
POST /api/v1/auth/google
Content-Type: application/json
```

Request:

```json
{
  "credential": "google-id-token"
}
```

Success `200`:

```json
{
  "access_token": "finance-ready-jwt",
  "token_type": "bearer",
  "user": {
    "id": 1,
    "email": "usuario@gmail.com",
    "full_name": "Usuario",
    "is_active": true,
    "email_verified": true
  }
}
```

Usar el mismo `AuthResponse` del login local.

Errores mínimos:

| Estado | Código | Comportamiento |
|---|---|---|
| `400` | `invalid_google_token` | Token ausente, inválido, expirado o claims insuficientes |
| `403` | `inactive_user` | La identidad corresponde a una cuenta desactivada |
| `409` | `google_link_required` | El email ya pertenece a una cuenta local no vinculada |
| `503` | `google_auth_unavailable` | Configuración ausente o fallo temporal verificando Google |

Los errores deben seguir una estructura estable con `code`, `message` y `field` cuando
corresponda. No retornar excepciones internas ni contenido del token.

## Contratos frontend

Agregar en `frontend/packages/shared-types/src/index.ts` únicamente los contratos estables
que no existan:

```ts
export type GoogleLoginRequest = {
  credential: string;
};
```

La respuesta reutiliza `AuthResponse`.

Agregar una operación en `frontend/apps/shell/src/auth/authApi.ts` equivalente a:

```text
loginWithGoogle(request): Promise<AuthResponse>
```

El contexto de autenticación debe almacenar el JWT de Finance Ready mediante el mismo camino
que el login local. No guardar el ID token de Google en `localStorage`.

## Configuración

Backend:

```text
GOOGLE_CLIENT_ID=<web-client-id>.apps.googleusercontent.com
```

Frontend:

```text
VITE_GOOGLE_CLIENT_ID=<web-client-id>.apps.googleusercontent.com
```

El client ID no es un secreto, pero debe coincidir entre frontend, backend y Google Cloud.
No agregar `GOOGLE_CLIENT_SECRET`: el flujo de esta HU verifica ID tokens y no intercambia
authorization codes.

Actualizar:

```text
.env.example
Backend/.env.example
Backend/app/core/config.py
frontend/apps/shell/src/config.ts
docker-compose.yml
```

Recordar que Docker Compose lee variables del `.env` raíz. Después de cambiarlas se debe
recrear el contenedor; `docker compose restart` no actualiza su entorno.

## Paso 1 - Inspección y línea base

Revisar:

```text
docs/planificacion/ep-01-identidad-experiencia-base/hu-0117-redirecciones-autenticacion.md
docs/architecture.md
docs/hu-numbering.md
Backend/app/core/config.py
Backend/app/database/models.py
Backend/app/modules/auth/router.py
Backend/app/modules/auth/schemas.py
Backend/app/modules/auth/service.py
Backend/app/modules/auth/security.py
Backend/migrations/versions/
Backend/tests/test_auth_login.py
frontend/apps/shell/src/config.ts
frontend/apps/shell/src/auth/LoginPage.tsx
frontend/apps/shell/src/auth/authApi.ts
frontend/apps/shell/src/auth/AuthProvider.tsx
frontend/apps/shell/src/auth/authContext.ts
frontend/apps/shell/src/auth/authStorage.ts
frontend/packages/shared-types/src/index.ts
docker-compose.yml
```

Ejecutar línea base:

```powershell
cd F:\Code\Finance-Ready\Backend
uv run ruff check .
uv run pytest
uv run alembic heads

cd F:\Code\Finance-Ready\frontend
pnpm.cmd lint
pnpm.cmd build
```

Documentar fallos preexistentes antes de implementar.

## Paso 2 - Preparar persistencia

1. Hacer nullable `User.hashed_password` en el modelo y sus tipos.
2. Agregar `UserIdentity` al módulo de modelos importado por Alembic.
3. Crear una nueva migración basada en el head real, no asignar manualmente un
   `down_revision` desactualizado.
4. Alterar `users.hashed_password` a nullable.
5. Crear `user_identities` con sus índices y restricciones únicas.
6. Implementar downgrade que elimine la tabla y restaure `hashed_password` a `NOT NULL`.
7. Antes del downgrade, considerar que usuarios Google pueden tener contraseña nula. La
   validación de downgrade debe documentar esta precondición; no inventar hashes para poder
   retroceder.

## Paso 3 - Implementar verificación Google

1. Agregar la dependencia Python oficial necesaria para validar ID tokens.
2. Encapsular la integración en un módulo pequeño, por ejemplo:

```text
Backend/app/core/google_identity.py
```

3. Recibir el token y verificarlo con el client ID configurado.
4. Exigir claims válidos: `sub`, `email`, `email_verified`.
5. Normalizar el email para comparación local.
6. Convertir errores del proveedor a excepciones internas controladas.
7. No hacer llamadas a `tokeninfo` en producción ni implementar verificación criptográfica
   manual.

## Paso 4 - Resolver usuario e identidad

Dentro de una transacción:

1. Buscar primero por `(provider='google', provider_subject=sub)`.
2. Si existe, cargar su usuario y rechazarlo si está inactivo.
3. Si no existe, buscar usuario por email normalizado.
4. Si ya existe un usuario, devolver `google_link_required`; no insertar identidad.
5. Si no existe, crear usuario con `hashed_password=NULL`, `is_active=True` y
   `email_verified=True`.
6. Crear la identidad Google asociada.
7. Manejar `IntegrityError` y carreras concurrentes sin crear usuarios duplicados.
8. Emitir JWT Finance Ready sólo después de confirmar la transacción.

No actualizar automáticamente el email de un usuario existente cuando Google entregue un
email diferente para un `sub` ya conocido. Tratar ese caso como evento auditable y definir
una política separada antes de mutar identidad financiera.

## Paso 5 - Exponer endpoint y errores

1. Agregar schemas request/error necesarios.
2. Agregar `POST /auth/google` al router de auth existente.
3. Mantener la ruta bajo `/api/v1`.
4. Mapear excepciones a los estados y códigos definidos.
5. Reutilizar `AuthResponse` y `create_access_token()`.
6. No restaurar el módulo eliminado `modules/gmail`.

## Paso 6 - Integrar frontend

1. Cargar Google Identity Services una sola vez en la app.
2. Configurarlo con `VITE_GOOGLE_CLIENT_ID`.
3. Renderizar un botón accesible y coherente con la interfaz actual.
4. Al recibir `credential`, llamar a `loginWithGoogle()`.
5. Guardar únicamente el JWT y usuario retornados por Finance Ready mediante
   `AuthProvider`/`authStorage`.
6. Navegar a `/dashboard` con `replace` después del éxito.
7. Mostrar loading durante popup/verificación y bloquear envíos duplicados.
8. Manejar cancelación del popup sin mostrar éxito ni alterar sesión.
9. Mostrar un mensaje accionable para `google_link_required` indicando que se use el login
   con contraseña.
10. Mantener el formulario local completamente funcional.
11. Eliminar `googleClicked` y el mensaje placeholder cuando la integración real esté activa.

No usar una imagen o botón falso que no cumpla las reglas de marca de Google. No pedir scopes
de Gmail.

## Paso 7 - Pruebas backend

Mockear la frontera del verificador Google; los tests no deben depender de red externa.

Cubrir al menos:

- token válido crea usuario e identidad;
- nuevo usuario queda `email_verified=True` y `hashed_password=NULL`;
- segundo login con el mismo `sub` reutiliza usuario;
- identidad existente emite `AuthResponse` normal;
- usuario inactivo retorna `403`;
- mismo email local sin identidad retorna `409 google_link_required`;
- token inválido no persiste nada;
- `aud` incorrecto no persiste nada;
- token expirado no persiste nada;
- issuer inválido no persiste nada;
- email no verificado no persiste nada;
- falta de `sub` o email no persiste nada;
- configuración ausente retorna error controlado;
- carrera o duplicado de `sub` no crea dos usuarios;
- login local sigue funcionando;
- cuenta con `hashed_password=NULL` no provoca excepción ni revela proveedor al intentar
  login local.

## Paso 8 - Validaciones técnicas

Backend:

```powershell
cd F:\Code\Finance-Ready\Backend
uv run ruff check .
uv run pytest
uv run alembic heads
```

Migración sobre PostgreSQL:

```powershell
cd F:\Code\Finance-Ready\Backend
uv run alembic upgrade head
uv run alembic downgrade -1
uv run alembic upgrade head
```

Antes del downgrade, usar datos controlados compatibles con la restauración de
`hashed_password NOT NULL`. No ejecutar `docker compose down -v`.

Frontend:

```powershell
cd F:\Code\Finance-Ready\frontend
pnpm.cmd lint
pnpm.cmd build
```

Docker, después de configurar el client ID:

```powershell
cd F:\Code\Finance-Ready
docker compose up -d --build --force-recreate backend frontend
docker compose ps
```

## Validación manual

En Google Cloud configurar:

```text
Authorized JavaScript origin: http://localhost:5173
```

Luego validar:

1. Abrir `http://localhost:5173/login` sin sesión.
2. Cancelar el popup Google; debe permanecer en login sin crear sesión.
3. Iniciar con una cuenta Google nueva; debe terminar en `/dashboard`.
4. Recargar; la sesión Finance Ready debe persistir normalmente.
5. Cerrar sesión; debe terminar en `/login`.
6. Volver a entrar con la misma cuenta Google; debe reutilizar el usuario anterior.
7. Verificar en PostgreSQL que exista una sola identidad para ese `sub` y que no se haya
   almacenado ningún token Google.
8. Crear previamente una cuenta local y usar Google con el mismo email; debe mostrar el
   conflicto y permitir seguir usando el login local.
9. Desactivar un usuario y confirmar que Google login sea rechazado.
10. Alterar temporalmente el client ID local y confirmar rechazo sin crear usuario.
11. Confirmar que registro, verificación, recuperación y login local siguen funcionando.
12. Confirmar que Resend continúa enviando correos y que no existe ninguna ruta `/gmail`.
13. Validar claro, oscuro, desktop y mobile.

## Cierre de HU

- [ ] Google Cloud tiene origen local autorizado.
- [ ] Configuración backend/frontend usa el mismo client ID.
- [ ] La migración crea identidades externas y permite contraseña nula.
- [ ] Upgrade y downgrade fueron validados en PostgreSQL con precondiciones documentadas.
- [ ] El backend verifica tokens y nunca confía en claims sin firma.
- [ ] `sub` es la clave estable del proveedor.
- [ ] No existe vinculación automática por email.
- [ ] No se almacenan tokens Google.
- [ ] JWT y sesión final pertenecen a Finance Ready.
- [ ] Botón Google funciona y el placeholder fue retirado.
- [ ] Login local y flujos de correo no presentan regresiones.
- [ ] Pruebas backend, lint y build pasan o sus fallos están documentados.
- [ ] Validación manual con cuenta nueva, existente, colisión e inactiva fue completada.
- [ ] Ningún secreto fue agregado al repositorio.

## Riesgo residual

- Las cuentas locales existentes no podrán vincular Google desde el login. Esa capacidad
  requiere una HU separada con sesión autenticada y confirmación explícita.
- Un usuario Google nuevo no tiene contraseña local. La política para crear una contraseña
  desde Configuración debe definirse por separado.
- La disponibilidad del login depende de Google Identity Services y conectividad externa;
  el login local permanece como alternativa.
- El client ID es público, pero una configuración incorrecta rompe el login federado.
- El downgrade a `hashed_password NOT NULL` requiere resolver previamente usuarios con
  contraseña nula; no existe una conversión segura automática.
- Cambios futuros del email entregado por Google no actualizan silenciosamente el email del
  usuario de Finance Ready.

## Referencia técnica

La implementación debe seguir la guía oficial de Google para verificar ID tokens en el
servidor:

```text
https://developers.google.com/identity/gsi/web/guides/verify-google-id-token
```
