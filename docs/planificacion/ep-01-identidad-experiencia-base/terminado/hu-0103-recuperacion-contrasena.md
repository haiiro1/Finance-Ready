# HU-0103 — Implementar recuperacion de contrasena por correo

## Objetivo

Implementar un flujo de recuperacion de contrasena por correo para que un usuario pueda solicitar un codigo de recuperacion, validar ese codigo, definir una nueva contrasena y volver a acceder a su cuenta.

Esta HU pertenece al dominio `auth` y debe preservar las reglas de seguridad ya establecidas en registro y login.

## Decision de alcance

- Incluye endpoint para solicitar recuperacion.
- Incluye generacion de codigo de recuperacion por correo.
- Incluye persistencia segura del codigo.
- Incluye expiracion del codigo.
- Incluye endpoint para actualizar contrasena usando email y codigo validos.
- Incluye invalidacion/consumo unico del codigo.
- Incluye pantallas frontend publicas para solicitar y completar recuperacion.
- El canal funcional de esta HU es email.
- No incluye recuperacion por telefono, SMS ni WhatsApp.
- No incluye envio real de email por SMTP si no existe infraestructura; debe quedar preparado mediante adaptador o respuesta local de desarrollo.
- No incluye plantillas HTML de email productivas.
- No incluye MFA.
- No incluye cambio de contrasena desde sesion autenticada.
- No incluye revocacion de JWT ya emitidos antes del cambio de contrasena.

## Criterios de aceptacion

- [ ] Existe flujo recuperacion.
- [ ] Codigo de recuperacion generado.
- [ ] Usuario puede actualizar contrasena.
- [ ] Codigo expira correctamente.

## Paso 1 - Inspeccion inicial

La IA ejecutora debe revisar:

```text
Backend/app/modules/auth/router.py
Backend/app/modules/auth/schemas.py
Backend/app/modules/auth/security.py
Backend/app/modules/auth/service.py
Backend/app/modules/auth/dependencies.py
Backend/app/database/models.py
Backend/app/core/config.py
Backend/migrations/versions/
Backend/tests/test_auth_register.py
Backend/tests/test_auth_login.py
frontend/apps/shell/src/App.tsx
frontend/apps/shell/src/auth/
frontend/apps/shell/src/config.ts
frontend/packages/shared-types/src/index.ts
frontend/packages/ui-kit/src/
.env.example
Backend/.env.example
docker-compose.yml
```

Confirmar estado:

```powershell
cd F:\Code\Finance-Ready
git status --short
```

Validar base antes del cambio:

```powershell
cd F:\Code\Finance-Ready\Backend
uv run ruff check .
uv run pytest
```

```powershell
cd F:\Code\Finance-Ready\frontend
pnpm.cmd lint
pnpm.cmd build
```

Si hay fallas preexistentes, documentarlas antes de modificar.

## Paso 2 - Definir flujo funcional

El flujo debe tener dos pasos publicos:

1. Solicitar recuperacion:

```text
POST /api/v1/auth/password-recovery/request
```

2. Confirmar nueva contrasena:

```text
POST /api/v1/auth/password-recovery/confirm
```

Flujo esperado:

1. Usuario ingresa su email.
2. Backend normaliza email.
3. Backend responde siempre con un mensaje generico, exista o no el usuario.
4. Si el usuario existe y esta activo, genera un codigo de recuperacion para correo.
5. Backend guarda solo hash del codigo, no el codigo plano.
6. En entorno local/desarrollo, el codigo puede devolverse en response o registrarse mediante adaptador de desarrollo.
7. Usuario envia email, codigo y nueva contrasena.
8. Backend valida codigo, expiracion y consumo.
9. Backend actualiza `hashed_password`.
10. Backend marca codigo como usado.
11. Usuario puede iniciar sesion con la nueva contrasena.

Regla de seguridad clave:

- No revelar si un email existe durante solicitud de recuperacion.

## Paso 3 - Definir contratos backend

Request de solicitud:

```json
{
  "email": "user@example.com"
}
```

Response de solicitud:

```json
{
  "message": "If the account exists, password recovery instructions were generated."
}
```

En desarrollo local, se permite agregar un campo opcional:

```json
{
  "message": "If the account exists, password recovery instructions were generated.",
  "recovery_code": "123456"
}
```

Reglas para `recovery_code`:

- Solo puede aparecer cuando `settings.app_env` sea `local` o `development`.
- No debe aparecer en `docker` ni `production`.
- Si se decide no devolverlo, documentar como consultarlo para pruebas manuales.

Request de confirmacion:

```json
{
  "email": "user@example.com",
  "code": "123456",
  "new_password": "NewStrongPass123",
  "new_password_confirmation": "NewStrongPass123"
}
```

Response de confirmacion:

```json
{
  "message": "Password updated successfully."
}
```

Status codes:

- Solicitud valida: `200`, incluso si email no existe.
- Confirmacion valida: `200`.
- Codigo invalido: `400`.
- Codigo expirado: `400`.
- Codigo ya usado: `400`.
- Password invalida: `422` si falla schema.
- Password y confirmacion diferentes: `422` o `400`, segun donde se implemente la validacion.

## Paso 4 - Configuracion de expiracion

Actualizar:

```text
Backend/app/core/config.py
Backend/.env.example
.env.example
docker-compose.yml
```

Agregar setting:

```py
password_recovery_code_expire_minutes: int = 15
```

Variable recomendada:

```text
PASSWORD_RECOVERY_CODE_EXPIRE_MINUTES=15
```

Reglas:

- `docker-compose.yml` debe pasar esta variable al backend.
- El valor debe ser configurable para tests y entorno local.
- No reutilizar `ACCESS_TOKEN_EXPIRE_MINUTES`; el codigo de recuperacion tiene ciclo propio.

## Paso 5 - Modelar codigo de recuperacion

Actualizar:

```text
Backend/app/database/models.py
```

Agregar modelo recomendado:

```py
class PasswordRecoveryCode(SQLModel, table=True):
    __tablename__ = "password_recovery_codes"

    id: int | None = Field(default=None, primary_key=True)
    user_id: int = Field(foreign_key="users.id", index=True, nullable=False)
    code_hash: str = Field(index=True, unique=True, nullable=False)
    expires_at: datetime = Field(nullable=False)
    used_at: datetime | None = Field(default=None)
    created_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc), nullable=False)
```

Requisitos:

- No persistir codigo plano.
- `code_hash` debe ser unico.
- `user_id` debe referenciar `users.id`.
- `expires_at` debe guardarse en UTC.
- `used_at` permite consumo unico y auditoria minima.

No agregar datos financieros ni relaciones de dominio financiero en esta HU.

## Paso 6 - Crear migracion Alembic

Crear migracion en:

```text
Backend/migrations/versions/
```

La migracion debe crear:

```text
password_recovery_codes
```

Columnas minimas:

- `id`
- `user_id`
- `code_hash`
- `expires_at`
- `used_at`
- `created_at`

Constraints e indices:

- primary key en `id`,
- foreign key a `users.id`,
- unique constraint o unique index en `code_hash`,
- index en `user_id`,
- index en `expires_at` si se espera limpieza futura.

Comando sugerido:

```powershell
cd F:\Code\Finance-Ready\Backend
uv run alembic revision --autogenerate -m "create password recovery codes table"
```

Revisar manualmente la migracion. No aceptar migracion vacia.

## Paso 7 - Seguridad de codigos

Actualizar:

```text
Backend/app/modules/auth/security.py
```

Agregar funciones:

- `generate_recovery_code() -> str`
- `hash_recovery_code(code: str) -> str`
- `verify_recovery_code(code: str, code_hash: str) -> bool`

Decision recomendada:

- Generar codigo numerico de 6 digitos con `secrets.randbelow` o equivalente criptograficamente seguro.
- Hashear codigo con HMAC-SHA256 usando `settings.secret_key`.
- Comparar hashes con `hmac.compare_digest`.

Reglas:

- No usar JWT como codigo de recuperacion para esta HU.
- No guardar codigo plano.
- No imprimir codigo en logs productivos.
- No aceptar codigos vacios.
- No reutilizar access token como codigo de recuperacion.

## Paso 8 - Schemas de recuperacion

Actualizar:

```text
Backend/app/modules/auth/schemas.py
```

Agregar:

- `PasswordRecoveryRequest`
- `PasswordRecoveryRequestResponse`
- `PasswordResetConfirmRequest`
- `PasswordResetConfirmResponse`

Validaciones:

- `email` debe ser `EmailStr`.
- Confirmacion debe recibir `email`.
- `code` requerido, no vacio y con formato esperado.
- `new_password` debe cumplir la misma politica de registro:
  - minimo 8 caracteres,
  - al menos una letra,
  - al menos un numero.
- `new_password_confirmation` debe ser requerido.
- `new_password_confirmation` debe coincidir con `new_password`.

Recomendacion:

- Extraer la validacion de password fuerte a una funcion reutilizable para evitar duplicacion entre registro y reset.

## Paso 9 - Servicio de recuperacion

Actualizar:

```text
Backend/app/modules/auth/service.py
```

Agregar funciones:

- `request_password_recovery(request, session) -> PasswordRecoveryRequestResponse`
- `confirm_password_reset(request, session) -> PasswordResetConfirmResponse`

Solicitud:

1. Normalizar email.
2. Buscar usuario.
3. Siempre preparar response generica.
4. Si usuario no existe, retornar response generica sin crear codigo.
5. Si usuario existe pero `is_active=False`, retornar response generica sin revelar estado.
6. Si usuario existe y esta activo:
   - marcar codigos previos activos del usuario como usados.
   - generar codigo plano.
   - persistir hash, `expires_at`, `user_id`.
   - retornar response generica.
   - incluir codigo plano solo en local/development.

Confirmacion:

1. Normalizar email recibido.
2. Buscar usuario por email.
3. Hashear codigo recibido.
4. Buscar codigo por `code_hash` y `user_id`.
5. Si no existe, retornar error generico de codigo invalido.
6. Si `used_at` no es `None`, retornar error generico.
7. Si `expires_at < now_utc`, retornar error generico.
8. Si usuario no existe o inactivo, retornar error generico.
9. Validar que `new_password_confirmation` coincide con `new_password`.
10. Hashear nueva contrasena con `hash_password`.
11. Actualizar `user.hashed_password`.
12. Actualizar `user.updated_at`.
13. Marcar codigo `used_at=now_utc`.
14. Commit.

Reglas:

- No iniciar sesion automaticamente tras reset en esta HU.
- No devolver JWT desde confirmacion.
- No modificar otros datos del usuario.
- Mensajes de error de codigo deben ser genericos.

## Paso 10 - Endpoints backend

Actualizar:

```text
Backend/app/modules/auth/router.py
```

Agregar:

```py
@router.post("/password-recovery/request", response_model=PasswordRecoveryRequestResponse)
```

```py
@router.post("/password-recovery/confirm", response_model=PasswordResetConfirmResponse)
```

Mantener endpoints existentes:

```text
POST /api/v1/auth/register
POST /api/v1/auth/login
GET /api/v1/auth/me
GET /api/v1/auth/status
```

Status esperado:

- Request recovery: `200`.
- Confirm reset OK: `200`.
- Codigo invalido/expirado/usado: `400`.
- Password invalida: `422`.

## Paso 11 - Tests backend

Crear:

```text
Backend/tests/test_auth_password_recovery.py
```

Cubrir:

- Solicitud para email existente retorna `200`.
- Solicitud para email inexistente retorna `200`.
- Email inexistente no revela existencia.
- Codigo se persiste hasheado, no plano.
- Codigo tiene `expires_at`.
- Confirmacion con email y codigo validos actualiza contrasena.
- Usuario puede hacer login con nueva contrasena.
- Usuario no puede hacer login con contrasena anterior.
- Codigo usado no puede reutilizarse.
- Codigo expirado retorna `400`.
- Codigo invalido retorna `400`.
- Codigo valido con email distinto retorna `400`.
- Password debil retorna `422`.
- Password y confirmacion diferentes retorna `422` o `400`, segun donde se implemente la validacion.
- Usuario inactivo no recibe codigo util.

Tests deben usar DB aislada, como `test_auth_register.py` y `test_auth_login.py`.

No depender de Docker ni PostgreSQL real.

## Paso 12 - Contratos frontend compartidos

Actualizar:

```text
frontend/packages/shared-types/src/index.ts
```

Agregar:

```ts
export type PasswordRecoveryRequest = {
  email: string;
};

export type PasswordRecoveryResponse = {
  message: string;
  recovery_code?: string;
};

export type PasswordResetConfirmRequest = {
  email: string;
  code: string;
  new_password: string;
  new_password_confirmation: string;
};

export type PasswordResetConfirmResponse = {
  message: string;
};
```

Mantener nombres alineados con backend.

## Paso 13 - Cliente auth frontend

Actualizar:

```text
frontend/apps/shell/src/auth/authApi.ts
```

Agregar funciones:

- `requestPasswordRecovery(request)`
- `confirmPasswordReset(request)`

Reglas:

- Usar `appConfig.apiUrl`.
- Manejar errores HTTP con mensajes claros.
- No loguear codigo.
- No guardar codigo de recuperacion en `localStorage`.
- Si backend devuelve `recovery_code` en local, mostrarlo solo como ayuda de desarrollo o prellenar el campo de codigo de forma explicita.

## Paso 14 - Pantallas frontend

Crear:

```text
frontend/apps/shell/src/auth/ForgotPasswordPage.tsx
frontend/apps/shell/src/auth/ResetPasswordPage.tsx
```

Rutas publicas:

```text
/forgot-password
/reset-password
```

`ForgotPasswordPage`:

- Formulario con email.
- Submit llama a `/auth/password-recovery/request`.
- Mostrar mensaje generico de exito siempre.
- En entorno local, si response incluye `recovery_code`, mostrar codigo de desarrollo con advertencia clara.
- Link para volver a login.

`ResetPasswordPage`:

- Campo email.
- Campo codigo.
- Campo nueva contrasena.
- Campo confirmacion de nueva contrasena.
- Validacion client-side de campos requeridos y match de contrasenas.
- Submit llama a `/auth/password-recovery/confirm`.
- Exito redirige o muestra CTA a `/login`.
- Error muestra mensaje claro sin detalle sensible.

No guardar nueva contrasena ni codigo en storage.

## Paso 15 - Integracion de rutas

Actualizar:

```text
frontend/apps/shell/src/App.tsx
frontend/apps/shell/src/auth/LoginPage.tsx
```

Agregar rutas publicas:

```text
/forgot-password
/reset-password
```

Agregar link desde login:

```text
Olvide mi contrasena
```

Comportamiento:

- Usuario autenticado que entra a `/forgot-password` o `/reset-password` puede ser redirigido a `/` o ver pantalla publica. Recomendado: redirigir a `/`.
- Usuario no autenticado puede usar ambas rutas.
- Rutas protegidas existentes no cambian.

## Paso 16 - Validaciones tecnicas

Backend:

```powershell
cd F:\Code\Finance-Ready\Backend
uv run ruff check .
uv run pytest
```

Frontend:

```powershell
cd F:\Code\Finance-Ready\frontend
pnpm.cmd lint
pnpm.cmd build
```

Docker config si se modifican variables o entrypoint:

```powershell
cd F:\Code\Finance-Ready
docker compose config
```

Migracion:

```powershell
cd F:\Code\Finance-Ready\Backend
uv run alembic upgrade head
```

No afirmar validaciones que no fueron ejecutadas.

## Paso 17 - Validacion manual backend

Con backend y DB disponibles:

Solicitar recuperacion:

```powershell
Invoke-RestMethod `
  -Method Post `
  -Uri "http://localhost:8000/api/v1/auth/password-recovery/request" `
  -ContentType "application/json" `
  -Body '{"email":"user@example.com"}'
```

Confirmar reset:

```powershell
Invoke-RestMethod `
  -Method Post `
  -Uri "http://localhost:8000/api/v1/auth/password-recovery/confirm" `
  -ContentType "application/json" `
  -Body '{"email":"user@example.com","code":"123456","new_password":"NewStrongPass123","new_password_confirmation":"NewStrongPass123"}'
```

Validar login con nueva contrasena:

```powershell
Invoke-RestMethod `
  -Method Post `
  -Uri "http://localhost:8000/api/v1/auth/login" `
  -ContentType "application/json" `
  -Body '{"email":"user@example.com","password":"NewStrongPass123"}'
```

Validar:

- codigo invalido,
- codigo expirado,
- codigo reutilizado,
- codigo valido con email incorrecto,
- password debil,
- confirmacion de password distinta,
- email inexistente en solicitud.

## Paso 18 - Validacion manual frontend

Con frontend en `http://localhost:5173`:

1. Abrir `/login`.
2. Click en `Olvide mi contrasena`.
3. Ingresar email.
4. Ver mensaje generico de solicitud.
5. En local, obtener codigo de desarrollo si el backend lo expone.
6. Abrir `/reset-password`.
7. Ingresar email, codigo, nueva contrasena y confirmacion.
8. Confirmar reset.
9. Volver a `/login`.
10. Iniciar sesion con nueva contrasena.
11. Verificar que contrasena anterior ya no funciona.

Responsive:

- pantallas usables en mobile,
- inputs no se cortan,
- errores no superponen botones,
- texto del codigo de desarrollo no rompe layout.

## Cierre de HU

Marcar completa solo si:

- Existe `POST /api/v1/auth/password-recovery/request`.
- Existe `POST /api/v1/auth/password-recovery/confirm`.
- Solicitar recuperacion genera codigo para usuario activo existente.
- Solicitar recuperacion no revela si email existe.
- Codigo se persiste solo hasheado.
- Codigo tiene expiracion configurable.
- Codigo expirado no permite reset.
- Codigo usado no permite reset.
- Codigo valido con email incorrecto no permite reset.
- Usuario puede actualizar contrasena con email y codigo validos.
- Reset exige confirmacion de nueva contrasena.
- Login funciona con nueva contrasena.
- Login falla con contrasena anterior.
- Existe migracion para `password_recovery_codes`.
- Frontend tiene flujo de solicitud.
- Frontend tiene flujo de confirmacion/reset.
- `uv run ruff check .` pasa.
- `uv run pytest` pasa.
- `pnpm.cmd lint` pasa.
- `pnpm.cmd build` pasa.
- Validacion manual queda ejecutada o documentada como pendiente.

## Riesgo residual

Esta HU deja fuera:

- envio real de email,
- proveedor SMTP,
- templates productivas,
- recuperacion por telefono/SMS/WhatsApp,
- rate limiting,
- CAPTCHA,
- revocacion de sesiones/JWT previos,
- auditoria avanzada de seguridad,
- notificacion de cambio de contrasena,
- confirmacion de email.

Riesgos a vigilar:

- Sin rate limiting, el endpoint podria abusarse para enumeracion temporal o spam si se agrega email real.
- Si se devuelve `recovery_code` en local, debe estar estrictamente limitado a entorno local/desarrollo.
- Los JWT emitidos antes del reset seguiran vigentes hasta expirar si no se implementa revocacion.
- Futuras APIs financieras deben seguir validando autenticacion y ownership en backend.
