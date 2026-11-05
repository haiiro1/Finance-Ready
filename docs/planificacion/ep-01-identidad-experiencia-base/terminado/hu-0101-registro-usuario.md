# HU-0101 — Implementar registro de usuario

## Objetivo

Implementar el registro inicial de usuarios en el backend de Finance Ready para que una persona pueda crear una cuenta, persistirla en base de datos, almacenar la contrasena de forma cifrada y recibir un JWT de acceso.

Esta HU corresponde al dominio `auth`. Debe mantenerse bajo `Backend/app/modules/auth/` y exponer el endpoint bajo `/api/v1`.

Decision de alcance:

- Esta HU implementa solo registro de usuario.
- Incluye preparacion de verificacion de email para que usuarios nuevos no queden verificados automaticamente.
- Incluye confirmacion de contrasena en el contrato de registro.
- No incluye envio real de email por SMTP.
- El flujo completo de verificación de email queda definido en
  [`HU-0104`](hu-0104-verificacion-email.md).
- No incluye login.
- No incluye refresh tokens.
- No incluye roles, permisos ni ownership checks.
- No incluye formulario frontend.

## Criterios de aceptacion

- [ ] Existe endpoint de registro.
- [ ] Usuario puede registrarse.
- [ ] Contrasena se almacena cifrada.
- [ ] Validaciones basicas funcionan.
- [ ] Usuario queda persistido en base de datos.
- [ ] Usuario queda pendiente de verificacion de email.
- [ ] Se crea el JWT.

## Paso 1 - Inspeccion inicial

La IA ejecutora debe revisar antes de modificar:

```text
Backend/pyproject.toml
Backend/app/main.py
Backend/app/api/router.py
Backend/app/core/config.py
Backend/app/database/models.py
Backend/app/database/session.py
Backend/app/modules/auth/
Backend/migrations/env.py
Backend/migrations/versions/
Backend/tests/
.env.example
Backend/.env.example
docker-compose.yml
```

Confirmar el estado actual:

```powershell
cd F:\Code\Finance-Ready
git status --short
```

Confirmar validaciones base antes del cambio:

```powershell
cd F:\Code\Finance-Ready\Backend
uv run ruff check .
uv run pytest
```

Si hay fallas preexistentes, documentarlas antes de implementar y no mezclar correcciones no relacionadas.

## Paso 2 - Definir contrato del endpoint

Implementar el endpoint:

```text
POST /api/v1/auth/register
```

Request recomendado:

```json
{
  "email": "user@example.com",
  "password": "StrongPass123",
  "password_confirmation": "StrongPass123",
  "full_name": "User Example"
}
```

`full_name` debe ser opcional para mantener el registro inicial simple.

Response recomendado:

```json
{
  "access_token": "<jwt>",
  "token_type": "bearer",
  "user": {
    "id": 1,
    "email": "user@example.com",
    "full_name": "User Example",
    "is_active": true,
    "email_verified": false
  }
}
```

Reglas:

- No devolver `hashed_password`.
- `password_confirmation` debe coincidir con `password`.
- Normalizar `email` con trim y lowercase antes de persistir.
- Usar `409 Conflict` si el email ya existe.
- Usar `422 Unprocessable Entity` para errores de schema de Pydantic.
- Usar `400 Bad Request` para validaciones de dominio no cubiertas por schema, si aplica.
- Mantener el endpoint bajo el router existente de `auth`.
- Agregar `email_verified=False` al crear el usuario.
- El usuario registrado no debe quedar habilitado para login hasta verificar email.
- Si se genera un JWT en esta HU, debe considerarse limitado/no usable para acceder a la app hasta que `email_verified=True`; opcion recomendada: no crear sesion frontend automatica hasta validar email.

## Paso 3 - Agregar dependencias de seguridad

Revisar `Backend/pyproject.toml`.

Agregar dependencias necesarias para:

- hashing de contrasena con algoritmo seguro,
- creacion y firma de JWT.

Opcion recomendada:

```toml
dependencies = [
    "...",
    "passlib[bcrypt]",
    "python-jose[cryptography]",
    "email-validator",
]
```

Si se prefiere otra libreria, debe cumplir:

- hashing con bcrypt, argon2 o equivalente seguro,
- verificacion de password hash,
- JWT firmado con expiracion,
- compatibilidad clara con Python 3.12.

Actualizar lockfile si existe o si `uv sync` lo genera en el proyecto.

No implementar hashing manual.
No almacenar contrasenas en texto plano.
No crear JWT sin expiracion.

## Paso 4 - Configurar secretos y expiracion de JWT

Actualizar:

```text
Backend/app/core/config.py
Backend/.env.example
docker-compose.yml
.env.example
```

Agregar settings backend:

```py
secret_key: str
access_token_expire_minutes: int = 30
jwt_algorithm: str = "HS256"
```

Nombre recomendado de variables:

```text
SECRET_KEY=
ACCESS_TOKEN_EXPIRE_MINUTES=30
JWT_ALGORITHM=HS256
```

Reglas:

- `SECRET_KEY` no debe tener un valor real productivo en archivos versionados.
- En `Backend/.env.example`, usar un valor claramente local de ejemplo.
- En `docker-compose.yml`, pasar `SECRET_KEY` desde variable de entorno o default local de desarrollo.
- No leer secretos desde frontend.
- No imprimir tokens ni secretos en logs.

## Paso 5 - Crear modelo persistente de usuario

Actualizar:

```text
Backend/app/database/models.py
```

Agregar un modelo SQLModel equivalente a:

```py
class User(SQLModel, table=True):
    __tablename__ = "users"

    id: int | None = Field(default=None, primary_key=True)
    email: str = Field(index=True, unique=True, nullable=False)
    full_name: str | None = Field(default=None)
    hashed_password: str = Field(nullable=False)
    is_active: bool = Field(default=True, nullable=False)
    email_verified: bool = Field(default=False, nullable=False)
    created_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc), nullable=False)
    updated_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc), nullable=False)
```

Requisitos:

- El email debe tener constraint unico en base de datos.
- El hash de contrasena debe ser obligatorio.
- No guardar password plano en ningun campo.
- Mantener timestamps en UTC.
- `is_active` debe existir y quedar en `True` al registrar.
- `email_verified` debe existir y quedar en `False` al registrar.
- No agregar datos financieros al usuario en esta HU.

Si SQLModel no soporta directamente algun argumento esperado, usar `sa_column` o constraints SQLAlchemy de forma explicita.

## Paso 6 - Crear migracion Alembic

Crear una migracion en:

```text
Backend/migrations/versions/
```

La migracion debe crear la tabla:

```text
users
```

Columnas minimas:

- `id`
- `email`
- `full_name`
- `hashed_password`
- `is_active`
- `email_verified`
- `created_at`
- `updated_at`

Constraints e indices:

- primary key en `id`,
- unique constraint o unique index en `email`,
- index para busqueda por email si no queda cubierto por unique index.

Comandos sugeridos:

```powershell
cd F:\Code\Finance-Ready\Backend
uv run alembic revision --autogenerate -m "create users table"
```

Luego revisar manualmente la migracion generada. No aceptar una migracion vacia.

Si autogenerate no funciona por configuracion local, crear la migracion manualmente siguiendo el estilo de `Backend/migrations/versions/d48a5b5c6a5e_create_migration_checks_table.py`.

## Paso 7 - Crear schemas de auth

Crear o actualizar archivos bajo:

```text
Backend/app/modules/auth/
```

Estructura recomendada:

```text
Backend/app/modules/auth/
├── __init__.py
├── router.py
├── schemas.py
├── security.py
└── service.py
```

Schemas minimos:

- `UserRegisterRequest`
- `UserResponse`
- `TokenResponse`
- `RegisterResponse`

Validaciones recomendadas:

- `email` debe ser `EmailStr`.
- `password` minimo 8 caracteres.
- `password` debe tener al menos una letra y un numero.
- `password_confirmation` debe ser requerido.
- `password_confirmation` debe coincidir con `password`.
- `full_name`, si existe, debe hacer trim y no aceptar string vacio como nombre real.
- `full_name` debe ser opcional.

No incluir `password` ni `hashed_password` en responses.

## Paso 8 - Implementar hashing y JWT

Crear:

```text
Backend/app/modules/auth/security.py
```

Funciones minimas:

- `hash_password(password: str) -> str`
- `verify_password(plain_password: str, hashed_password: str) -> bool`
- `create_access_token(subject: str | int, expires_delta: timedelta | None = None) -> str`

Reglas:

- El `sub` del JWT debe identificar de forma estable al usuario. Recomendado: `str(user.id)`.
- Incluir `exp`.
- Usar `settings.secret_key`.
- Usar `settings.jwt_algorithm` o nombre equivalente.
- No incluir la contrasena ni el hash dentro del JWT.
- No incluir datos financieros en claims.
- No incluir roles, permisos ni datos de autorizacion que todavia no existan.

Payload minimo recomendado:

```json
{
  "sub": "1",
  "email": "user@example.com",
  "exp": 1234567890
}
```

Si se incluye `email`, mantenerlo solo como dato auxiliar. La identidad principal debe ser `sub`.

## Paso 9 - Implementar servicio de registro

Crear:

```text
Backend/app/modules/auth/service.py
```

Responsabilidades:

- normalizar email,
- verificar si ya existe un usuario con ese email,
- validar que `password_confirmation` coincide con `password`,
- hashear contrasena,
- crear y persistir `User`,
- hacer commit,
- refrescar instancia,
- generar JWT,
- retornar response sin datos sensibles.

Usar `Session` desde `Backend/app/database/session.py`.

Flujo esperado:

1. Recibir request validado.
2. Normalizar email.
3. Consultar usuario existente por email.
4. Si existe, levantar error de conflicto.
5. Crear hash seguro.
6. Persistir usuario.
7. Crear access token.
8. Retornar token y usuario.

Manejar conflicto de email tambien a nivel de integridad de base de datos para evitar race conditions simples.

## Paso 10 - Implementar endpoint

Actualizar:

```text
Backend/app/modules/auth/router.py
```

Agregar:

```py
@router.post("/register", response_model=RegisterResponse, status_code=201)
```

Usar dependency injection:

```py
session: Session = Depends(get_session)
```

El router `auth` ya esta registrado con prefix `/auth` en `Backend/app/api/router.py`, por lo que el endpoint final debe quedar:

```text
POST /api/v1/auth/register
```

Conservar `GET /api/v1/auth/status` si existe y sigue siendo util para health modular.

## Paso 11 - Tests automatizados

Crear tests en:

```text
Backend/tests/test_auth_register.py
```

Cubrir como minimo:

- registro exitoso retorna `201`,
- response incluye `access_token`,
- `token_type` es `bearer`,
- usuario se persiste en base de datos,
- usuario queda con `email_verified=False`,
- `hashed_password` no coincide con password plano,
- response no expone `hashed_password`,
- email duplicado retorna `409`,
- email invalido retorna `422`,
- password debil retorna `422` o `400`, segun donde se implemente la validacion.
- password y confirmacion diferentes retornan `422` o `400`, segun donde se implemente la validacion.

Recomendacion tecnica para tests:

- Usar SQLite temporal o engine de test aislado si es viable.
- Sobrescribir dependency `get_session` en FastAPI para no depender de PostgreSQL real.
- Crear y destruir metadata alrededor de cada test o fixture.
- No usar la base `finance_ready` real para tests unitarios.
- No depender de Docker ni PostgreSQL local para validar el registro en tests automatizados.

Si el proyecto todavia no tiene infraestructura de test DB, implementarla de forma minima y local a `test_auth_register.py`.

Ejemplo de validaciones esperadas:

```py
assert response.status_code == 201
assert response.json()["access_token"]
assert response.json()["token_type"] == "bearer"
assert "hashed_password" not in response.text
```

Para verificar JWT:

- decodificar con `settings.secret_key`,
- validar `sub`,
- validar que existe `exp`.

## Paso 12 - Migracion y validacion de base de datos

Validar migracion local:

```powershell
cd F:\Code\Finance-Ready\Backend
uv run alembic upgrade head
```

Si se usa Docker para PostgreSQL:

```powershell
cd F:\Code\Finance-Ready
docker compose up -d postgres
```

Luego:

```powershell
cd F:\Code\Finance-Ready\Backend
uv run alembic upgrade head
```

No cerrar la HU si la tabla `users` no queda creada por migracion.

## Paso 13 - Validaciones tecnicas

Ejecutar:

```powershell
cd F:\Code\Finance-Ready\Backend
uv run ruff check .
uv run pytest
```

Si se modifican dependencias:

```powershell
cd F:\Code\Finance-Ready\Backend
uv sync --dev
```

Si se cambia `docker-compose.yml`:

```powershell
cd F:\Code\Finance-Ready
docker compose config
```

Si se valida con entorno completo:

```powershell
cd F:\Code\Finance-Ready
docker compose up -d --build
docker compose ps
```

No afirmar que Docker, migraciones o tests pasaron si no se ejecutaron.

## Paso 14 - Validacion manual

Con backend levantado y migraciones aplicadas, probar:

```powershell
cd F:\Code\Finance-Ready
docker compose up -d --build
```

Registrar usuario:

```powershell
Invoke-RestMethod `
  -Method Post `
  -Uri "http://localhost:8000/api/v1/auth/register" `
  -ContentType "application/json" `
  -Body '{"email":"user@example.com","password":"StrongPass123","password_confirmation":"StrongPass123","full_name":"User Example"}'
```

Resultado esperado:

- HTTP `201`.
- JSON contiene `access_token`.
- JSON contiene `token_type` igual a `bearer`.
- JSON contiene `user.email`.
- JSON contiene `user.email_verified=false`.
- JSON no contiene `password`.
- JSON no contiene `hashed_password`.

Probar duplicado:

```powershell
Invoke-RestMethod `
  -Method Post `
  -Uri "http://localhost:8000/api/v1/auth/register" `
  -ContentType "application/json" `
  -Body '{"email":"user@example.com","password":"StrongPass123","password_confirmation":"StrongPass123","full_name":"User Example"}'
```

Resultado esperado:

- HTTP `409`.
- Mensaje de error claro sin exponer detalles internos.

Probar validaciones:

- email invalido,
- password menor a 8 caracteres,
- password sin numeros,
- password_confirmation distinto,
- body sin email,
- body sin password.

## Cierre de HU

Marcar la HU como completa solo si:

- `POST /api/v1/auth/register` existe.
- El usuario puede registrarse con email y password validos.
- El email queda normalizado antes de persistir.
- La contrasena persistida es un hash seguro y no texto plano.
- La response no expone `password` ni `hashed_password`.
- El usuario queda persistido en tabla `users`.
- El usuario queda con `is_active=True`.
- El usuario queda con `email_verified=False`.
- Existe migracion Alembic para crear `users`.
- Email duplicado responde `409`.
- Validaciones basicas de email y password funcionan.
- La confirmacion de contrasena funciona.
- Se crea JWT firmado.
- El JWT incluye `sub` y `exp`.
- El JWT no incluye contrasena, hash, datos financieros, roles ni permisos inexistentes.
- `uv run ruff check .` pasa.
- `uv run pytest` pasa.
- La validacion manual del registro fue ejecutada o queda declarado por que no se ejecuto.

## Riesgo residual

Esta HU implementa solo registro. Quedan fuera de alcance:

- login con email y password,
- refresh tokens,
- logout o blacklist de tokens,
- recuperacion de contrasena,
- envio real de email,
- implementación completa de verificación de email, cubierta por
  [`HU-0104`](hu-0104-verificacion-email.md),
- roles y permisos,
- ownership checks en dominios financieros,
- integracion frontend del formulario de registro.

Riesgos a vigilar en HUs siguientes:

- Sin ownership checks, los datos financieros futuros no deben exponerse entre usuarios.
- El `SECRET_KEY` local no debe reutilizarse en produccion.
- La politica de password puede requerir endurecimiento.
- JWT sin refresh token puede requerir reautenticacion frecuente.
