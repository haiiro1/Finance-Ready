# HU-0104 — Implementar verificacion de email

## Objetivo

Implementar verificacion de email para usuarios nuevos, de modo que una cuenta creada con `email_verified=false` pueda validar su correo y quedar habilitada para iniciar sesion.

Esta HU completa la regla definida en registro y login:

- HU-0101 crea usuarios con `email_verified=false`.
- HU-0102 no permite login si `email_verified=false`.
- HU-0104 permite pasar a `email_verified=true` mediante codigo enviado por correo.

## Decision de alcance

- Incluye generacion de codigo de verificacion de email.
- Incluye persistencia segura del codigo.
- Incluye expiracion del codigo.
- Incluye endpoint para verificar email.
- Incluye endpoint para reenviar codigo.
- Incluye pantallas frontend publicas para ingresar codigo.
- El canal funcional de esta HU es email.
- No incluye recuperacion por telefono, SMS ni WhatsApp.
- No incluye proveedor SMTP real si no existe infraestructura; debe quedar preparado mediante adaptador o respuesta local de desarrollo.
- No incluye cambio de email.
- No incluye perfiles de usuario avanzados.

## Criterios de aceptacion

- [ ] Usuario nuevo queda con `email_verified=false`.
- [ ] Se genera codigo de verificacion de email.
- [ ] Usuario puede verificar email con codigo valido.
- [ ] Codigo expira correctamente.
- [ ] Usuario verificado puede iniciar sesion.
- [ ] Usuario no verificado no puede iniciar sesion.

## Paso 1 - Inspeccion inicial

La IA ejecutora debe revisar:

```text
Backend/app/modules/auth/router.py
Backend/app/modules/auth/schemas.py
Backend/app/modules/auth/security.py
Backend/app/modules/auth/service.py
Backend/app/database/models.py
Backend/app/core/config.py
Backend/migrations/versions/
Backend/tests/test_auth_register.py
Backend/tests/test_auth_login.py
frontend/apps/shell/src/App.tsx
frontend/apps/shell/src/auth/
frontend/packages/shared-types/src/index.ts
.env.example
Backend/.env.example
docker-compose.yml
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

## Paso 2 - Modelo de verificacion

Actualizar:

```text
Backend/app/database/models.py
```

Agregar modelo recomendado:

```py
class EmailVerificationCode(SQLModel, table=True):
    __tablename__ = "email_verification_codes"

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
- `used_at` permite consumo unico.
- `users.email_verified` debe existir y quedar en `False` al registrar.

## Paso 3 - Migracion Alembic

Crear migracion para:

```text
email_verification_codes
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
- index en `expires_at`.

Si `email_verified` aun no existe en `users`, agregarlo en la misma migracion o en una migracion previa clara.

## Paso 4 - Configuracion

Actualizar:

```text
Backend/app/core/config.py
Backend/.env.example
.env.example
docker-compose.yml
```

Agregar:

```py
email_verification_code_expire_minutes: int = 30
```

Variable:

```text
EMAIL_VERIFICATION_CODE_EXPIRE_MINUTES=30
```

`docker-compose.yml` debe pasar la variable al backend.

## Paso 5 - Seguridad de codigos

Actualizar:

```text
Backend/app/modules/auth/security.py
```

Agregar o reutilizar helpers genericos para codigos:

- `generate_verification_code() -> str`
- `hash_verification_code(code: str) -> str`
- `verify_verification_code(code: str, code_hash: str) -> bool`

Reglas:

- Codigo numerico de 6 digitos generado con fuente segura.
- Hash con HMAC-SHA256 usando `settings.secret_key`.
- Comparacion con `hmac.compare_digest`.
- No guardar codigo plano.
- No imprimir codigo en logs productivos.

Si ya existen helpers equivalentes para recuperacion de contrasena, extraer helpers compartidos para evitar duplicacion.

## Paso 6 - Contratos backend

Endpoint para verificar:

```text
POST /api/v1/auth/email-verification/confirm
```

Request:

```json
{
  "email": "user@example.com",
  "code": "123456"
}
```

Response:

```json
{
  "message": "Email verified successfully."
}
```

Endpoint para reenviar:

```text
POST /api/v1/auth/email-verification/resend
```

Request:

```json
{
  "email": "user@example.com"
}
```

Response:

```json
{
  "message": "If the account exists, email verification instructions were generated."
}
```

En local/desarrollo, se permite:

```json
{
  "message": "If the account exists, email verification instructions were generated.",
  "verification_code": "123456"
}
```

Reglas:

- Reenvio no debe revelar si email existe.
- Reenvio no debe generar codigo para usuario ya verificado.
- Confirmacion con codigo invalido, expirado o usado retorna `400`.
- Confirmacion exitosa setea `email_verified=true`.

## Paso 7 - Servicio backend

Actualizar:

```text
Backend/app/modules/auth/service.py
```

Funciones recomendadas:

- `create_email_verification_code(user, session) -> str`
- `confirm_email_verification(request, session) -> MessageResponse`
- `resend_email_verification(request, session) -> EmailVerificationResponse`

Registro:

- Al crear usuario en HU-0101, generar codigo de verificacion si el usuario queda con `email_verified=false`.
- En local/desarrollo, devolver codigo en response o exponerlo mediante respuesta de reenvio.

Confirmacion:

1. Normalizar email.
2. Buscar usuario.
3. Si no existe, responder error generico.
4. Si ya esta verificado, responder OK idempotente o mensaje claro. Recomendado: OK idempotente.
5. Hashear codigo recibido.
6. Buscar codigo por `user_id` y `code_hash`.
7. Validar `used_at`.
8. Validar expiracion.
9. Setear `user.email_verified=true`.
10. Marcar codigo `used_at=now_utc`.
11. Commit.

## Paso 8 - Tests backend

Crear:

```text
Backend/tests/test_auth_email_verification.py
```

Cubrir:

- registro crea usuario con `email_verified=false`.
- se genera codigo de verificacion para usuario nuevo.
- codigo se persiste hasheado, no plano.
- confirmacion con codigo valido setea `email_verified=true`.
- usuario verificado puede iniciar sesion.
- usuario no verificado no puede iniciar sesion.
- codigo invalido retorna `400`.
- codigo expirado retorna `400`.
- codigo usado no se puede reutilizar.
- reenvio retorna `200` para email existente.
- reenvio retorna `200` para email inexistente sin revelar existencia.

Tests deben usar DB aislada y no depender de Docker/PostgreSQL real.

## Paso 9 - Frontend

Actualizar contratos:

```text
frontend/packages/shared-types/src/index.ts
```

Agregar:

```ts
export type EmailVerificationConfirmRequest = {
  email: string;
  code: string;
};

export type EmailVerificationResendRequest = {
  email: string;
};

export type MessageResponse = {
  message: string;
};

export type EmailVerificationResponse = MessageResponse & {
  verification_code?: string;
};
```

Actualizar:

```text
frontend/apps/shell/src/auth/authApi.ts
```

Agregar:

- `confirmEmailVerification(request)`
- `resendEmailVerification(request)`

Crear pantalla:

```text
frontend/apps/shell/src/auth/VerifyEmailPage.tsx
```

Ruta publica:

```text
/verify-email
```

Comportamiento:

- Usuario registra cuenta.
- Si queda no verificado, redirigir o mostrar CTA a `/verify-email`.
- Usuario ingresa email y codigo.
- Puede solicitar reenvio.
- Exito redirige a `/login`.
- Login posterior debe funcionar.

## Paso 10 - Validaciones tecnicas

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

Docker config:

```powershell
cd F:\Code\Finance-Ready
docker compose config
```

Migracion:

```powershell
cd F:\Code\Finance-Ready\Backend
uv run alembic upgrade head
```

## Cierre de HU

Marcar completa solo si:

- Usuario nuevo queda con `email_verified=false`.
- Se genera codigo de verificacion.
- Codigo se persiste solo hasheado.
- Codigo expira.
- Codigo usado no puede reutilizarse.
- Confirmacion valida setea `email_verified=true`.
- Login bloquea usuario no verificado.
- Login permite usuario verificado.
- Existe pantalla `/verify-email`.
- Existe reenvio de codigo.
- `uv run ruff check .` pasa.
- `uv run pytest` pasa.
- `pnpm.cmd lint` pasa.
- `pnpm.cmd build` pasa.

## Riesgo residual

Esta HU deja fuera:

- envio SMTP real,
- plantillas productivas,
- rate limiting,
- CAPTCHA,
- cambio de email,
- telefono/SMS/WhatsApp.

Riesgos a vigilar:

- Sin rate limiting, reenvio de codigo puede abusarse.
- Si `verification_code` se devuelve en local, debe estar estrictamente limitado a `local/development`.
- En produccion se debe integrar proveedor de correo antes de habilitar usuarios reales.
