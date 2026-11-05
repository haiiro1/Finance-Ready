# HU-0102 — Implementar login de usuario

## Objetivo

Implementar inicio de sesion para usuarios registrados, reutilizando el modelo `User`, el hashing de contrasena y la generacion de JWT ya creados en HU-0101. El usuario debe poder autenticarse desde backend, recibir un JWT funcional, conservar la sesion en el frontend shell y acceder a rutas protegidas.

Esta HU cruza backend y frontend:

- Backend: `Backend/app/modules/auth/`
- Frontend funcional actual: `frontend/apps/shell/`
- Contratos compartidos: `frontend/packages/shared-types`

## Decision de alcance

- Incluye login con email y password.
- Incluye endpoint para obtener usuario autenticado.
- Incluye almacenamiento de sesion en frontend.
- Incluye rutas protegidas en el shell.
- Incluye bloqueo de login para usuarios con email no verificado.
- No incluye refresh tokens.
- No incluye logout server-side ni blacklist de tokens.
- No incluye recuperacion de contrasena.
- No implementa el envio/confirmacion de email, pero exige respetar el estado `email_verified`.
- La implementación del flujo para pasar de `email_verified=false` a `true` queda definida
  en [`HU-0104`](hu-0104-verificacion-email.md).
- No incluye roles ni permisos.
- No incluye ownership checks financieros profundos; solo establece la base de autenticacion.

## Criterios de aceptacion

- [ ] Existe endpoint login.
- [ ] JWT o sesion funcional.
- [ ] Usuario autenticado correctamente.
- [ ] Usuario con email no verificado no puede iniciar sesion.
- [ ] Frontend almacena sesion.
- [ ] Rutas protegidas funcionan.

## Paso 1 - Inspeccion inicial

La IA ejecutora debe revisar:

```text
Backend/app/modules/auth/router.py
Backend/app/modules/auth/schemas.py
Backend/app/modules/auth/security.py
Backend/app/modules/auth/service.py
Backend/app/database/models.py
Backend/app/database/session.py
Backend/app/core/config.py
Backend/tests/test_auth_register.py
frontend/apps/shell/src/App.tsx
frontend/apps/shell/src/config.ts
frontend/apps/shell/src/main.tsx
frontend/apps/shell/package.json
frontend/packages/shared-types/src/index.ts
frontend/packages/ui-kit/src/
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

Si hay fallas preexistentes, documentarlas antes de implementar.

## Paso 2 - Definir contrato backend de login

Implementar endpoint:

```text
POST /api/v1/auth/login
```

Request recomendado:

```json
{
  "email": "user@example.com",
  "password": "StrongPass123"
}
```

Response debe reutilizar la forma de registro cuando sea posible:

```json
{
  "access_token": "<jwt>",
  "token_type": "bearer",
  "user": {
    "id": 1,
    "email": "user@example.com",
    "full_name": "User Example",
    "is_active": true,
    "email_verified": true
  }
}
```

Reglas:

- Normalizar `email` con trim y lowercase.
- Validar password con `verify_password`.
- Retornar `401 Unauthorized` para credenciales invalidas.
- Usar un mensaje generico para email inexistente o password incorrecto.
- No exponer si el email existe.
- No devolver `password` ni `hashed_password`.
- No crear usuarios desde login.
- No permitir login si `email_verified=False`.
- No modificar estado financiero ni datos de dominio.

## Paso 3 - Definir endpoint de usuario autenticado

Implementar endpoint:

```text
GET /api/v1/auth/me
```

Request:

```text
Authorization: Bearer <jwt>
```

Response:

```json
{
  "id": 1,
  "email": "user@example.com",
  "full_name": "User Example",
  "is_active": true,
  "email_verified": true
}
```

Reglas:

- JWT ausente, invalido o expirado debe responder `401`.
- Usuario inexistente debe responder `401`.
- Usuario inactivo debe responder `403` o `401`; elegir uno y documentar en tests. Recomendado: `403`.
- Usuario con email no verificado debe responder `403`.
- No devolver datos sensibles.
- Este endpoint sera la base para validar sesion al recargar frontend.

## Paso 4 - Extender schemas de auth

Actualizar:

```text
Backend/app/modules/auth/schemas.py
```

Agregar:

- `UserLoginRequest`
- reutilizar `UserResponse`
- reutilizar `RegisterResponse` o renombrar a un contrato mas generico como `AuthResponse`

Decision recomendada:

- Crear `AuthResponse` con `access_token`, `token_type`, `user`.
- Mantener `RegisterResponse` como alias o reemplazarlo cuidadosamente si no rompe tests.

Validaciones:

- `email` debe ser `EmailStr`.
- `password` debe ser requerido.
- No aplicar regla de password fuerte en login; en login basta con verificar credenciales. La politica de fortaleza pertenece al registro.

## Paso 5 - Extender seguridad JWT

Actualizar:

```text
Backend/app/modules/auth/security.py
```

Agregar funciones:

- `decode_access_token(token: str) -> dict`
- `get_token_subject(token: str) -> str`

Reglas:

- Validar firma con `settings.secret_key`.
- Validar algoritmo con `settings.jwt_algorithm`.
- Validar expiracion.
- Convertir errores de JWT en una excepcion controlada que el router transforme en `401`.
- No aceptar tokens sin `sub`.
- No confiar en `email` del token para cargar usuario; usar `sub`.

Si se necesita dependencia FastAPI:

- crear `get_current_user` en `service.py` o un archivo `dependencies.py` dentro de `auth`.
- Usar `HTTPBearer` u `OAuth2PasswordBearer` de forma consistente.

Opcion recomendada por simplicidad:

```text
Backend/app/modules/auth/dependencies.py
```

Con:

- extraccion de Bearer token,
- decode,
- carga de `User` desde DB,
- validacion de `is_active`,
- validacion de `email_verified`.

## Paso 6 - Implementar servicio de login

Actualizar:

```text
Backend/app/modules/auth/service.py
```

Agregar:

- `authenticate_user(email: str, password: str, session: Session) -> User | None`
- `login_user(request: UserLoginRequest, session: Session) -> AuthResponse`

Flujo esperado:

1. Normalizar email.
2. Buscar usuario por email.
3. Si no existe, retornar error generico de credenciales.
4. Verificar password con `verify_password`.
5. Si falla, retornar error generico de credenciales.
6. Si `is_active` es `False`, rechazar acceso.
7. Si `email_verified` es `False`, rechazar acceso.
8. Generar JWT con `sub = str(user.id)`.
9. Retornar `AuthResponse`.

No usar `ValueError` generico para todos los casos si dificulta mapear `401` vs `403`. Usar excepciones internas claras o retornar estados que el router pueda convertir en status codes correctos.

## Paso 7 - Implementar endpoints en router

Actualizar:

```text
Backend/app/modules/auth/router.py
```

Agregar:

```py
@router.post("/login", response_model=AuthResponse)
```

Y:

```py
@router.get("/me", response_model=UserResponse)
```

Status codes:

- Login exitoso: `200`.
- Credenciales invalidas: `401`.
- Token ausente/invalido/expirado: `401`.
- Usuario inactivo: `403`.
- Usuario con email no verificado: `403`.

Mantener:

```text
POST /api/v1/auth/register
GET /api/v1/auth/status
```

## Paso 8 - Tests backend

Crear o actualizar:

```text
Backend/tests/test_auth_login.py
```

Cubrir:

- login exitoso retorna `200`.
- login exitoso retorna `access_token`.
- `token_type` es `bearer`.
- response contiene `user`.
- response no contiene `password` ni `hashed_password`.
- password incorrecto retorna `401`.
- email inexistente retorna `401`.
- email invalido retorna `422`.
- login normaliza email.
- usuario inactivo no puede iniciar sesion.
- usuario con email no verificado no puede iniciar sesion.
- `GET /api/v1/auth/me` con token valido retorna usuario.
- `GET /api/v1/auth/me` sin token retorna `401`.
- `GET /api/v1/auth/me` con token invalido retorna `401`.

Usar base de test aislada como en `test_auth_register.py`.

No depender de Docker ni PostgreSQL real para tests unitarios.

## Paso 9 - Definir contratos frontend compartidos

Actualizar:

```text
frontend/packages/shared-types/src/index.ts
```

Agregar tipos compartidos:

```ts
export type AuthUser = {
  id: number;
  email: string;
  full_name: string | null;
  is_active: boolean;
  email_verified: boolean;
};

export type AuthResponse = {
  access_token: string;
  token_type: 'bearer';
  user: AuthUser;
};

export type LoginRequest = {
  email: string;
  password: string;
};
```

Reglas:

- Mantener nombres alineados con backend.
- No duplicar estos tipos en `apps/shell`.
- No usar `any` para responses de auth.

## Paso 10 - Crear cliente auth frontend

Crear estructura recomendada:

```text
frontend/apps/shell/src/auth/
├── AuthProvider.tsx
├── ProtectedRoute.tsx
├── authApi.ts
├── authStorage.ts
└── useAuth.ts
```

`authApi.ts` debe:

- usar `appConfig.apiUrl`,
- implementar `login(request)`,
- implementar `getMe(token)`,
- manejar errores HTTP con mensajes claros,
- no loguear tokens.

`authStorage.ts` debe:

- guardar `access_token` y usuario autenticado.
- leer sesion inicial.
- limpiar sesion al cerrar sesion.

Decision de almacenamiento:

- Para esta HU se permite `localStorage` por simplicidad de MVP.
- Documentar riesgo residual: XSS podria exponer token.
- No usar cookies httpOnly en esta HU porque requiere decisiones adicionales de backend/CORS/CSRF.

Nombre recomendado de keys:

```text
finance-ready-auth-token
finance-ready-auth-user
```

## Paso 11 - Implementar estado de sesion frontend

`AuthProvider.tsx` debe exponer:

- `user`
- `token`
- `isAuthenticated`
- `isLoading`
- `login(email, password)`
- `logout()`

Comportamiento:

- Al montar, leer token desde storage.
- Si hay token, llamar `GET /api/v1/auth/me`.
- Si `me` responde OK, mantener sesion.
- Si falla, limpiar storage y dejar usuario no autenticado.
- Durante validacion inicial mostrar estado de carga estable.
- `logout()` limpia storage y redirige a `/login`.

Integrar provider en:

```text
frontend/apps/shell/src/main.tsx
```

Debe envolver `App`.

## Paso 12 - Crear pantalla de login

Crear en el shell:

```text
frontend/apps/shell/src/auth/LoginPage.tsx
```

Requisitos UX:

- Formulario con email y password.
- Boton submit.
- Loading state durante request.
- Error state para credenciales invalidas.
- Validacion minima client-side: campos requeridos.
- No mostrar textos largos de tutorial.
- No guardar password en estado global ni storage.
- Si el login es exitoso, redirigir a `/`.

Usar componentes existentes de `@finance-ready/ui-kit` cuando aplique:

- `Input`
- `Button`
- `Card`

Mantener diseño sobrio, funcional y consistente con el shell actual.

## Paso 13 - Proteger rutas del shell

Actualizar:

```text
frontend/apps/shell/src/App.tsx
```

Agregar ruta publica:

```text
/login
```

Proteger rutas principales:

```text
/
/dashboard
/finanzas
/bancos-tarjetas
/prestamos-deudas
/suscripciones
/reportes
/configuracion
```

Comportamiento esperado:

- Usuario no autenticado que entra a ruta protegida va a `/login`.
- Usuario autenticado que entra a `/login` va a `/`.
- Al cerrar sesion vuelve a `/login`.
- La navegacion lateral solo se muestra cuando hay usuario autenticado.
- El header debe mostrar usuario o accion de cerrar sesion de forma discreta.

No convertir esta HU en redisenio general del shell.

## Paso 14 - Tests y validacion frontend

Si el proyecto no tiene framework de tests frontend configurado, no introducir uno solo para esta HU salvo decision explicita. Validar con lint, build y flujo manual.

Ejecutar:

```powershell
cd F:\Code\Finance-Ready\frontend
pnpm.cmd lint
pnpm.cmd build
```

Validar manualmente:

1. Abrir `http://localhost:5173`.
2. Sin sesion, debe redirigir a `/login`.
3. Ingresar credenciales validas de un usuario registrado.
4. Login debe redirigir a `/`.
5. Recargar navegador mantiene sesion si el token sigue valido.
6. Cerrar sesion limpia storage y vuelve a `/login`.
7. Token invalido o borrado debe dejar al usuario no autenticado.
8. Rutas de dominio deben quedar inaccesibles sin sesion.

Verificar responsive:

- login usable en mobile.
- sidebar/header no se superponen.
- textos de botones no se cortan.

## Paso 15 - Validacion backend

Ejecutar:

```powershell
cd F:\Code\Finance-Ready\Backend
uv run ruff check .
uv run pytest
```

Validacion manual backend:

Registrar usuario si hace falta:

```powershell
Invoke-RestMethod `
  -Method Post `
  -Uri "http://localhost:8000/api/v1/auth/register" `
  -ContentType "application/json" `
  -Body '{"email":"login@example.com","password":"StrongPass123","full_name":"Login User"}'
```

Login:

```powershell
Invoke-RestMethod `
  -Method Post `
  -Uri "http://localhost:8000/api/v1/auth/login" `
  -ContentType "application/json" `
  -Body '{"email":"login@example.com","password":"StrongPass123"}'
```

`me` con token:

```powershell
$token = "<access_token>"
Invoke-RestMethod `
  -Method Get `
  -Uri "http://localhost:8000/api/v1/auth/me" `
  -Headers @{ Authorization = "Bearer $token" }
```

Resultado esperado:

- Login responde `200`.
- Login devuelve `access_token`.
- `me` responde usuario autenticado.
- Credenciales invalidas responden `401`.
- Token invalido responde `401`.

## Paso 16 - Validacion integrada Docker

Si se valida entorno completo:

```powershell
cd F:\Code\Finance-Ready
docker compose up -d --build
docker compose ps
```

Verificar:

- backend healthy,
- frontend healthy,
- login desde UI funciona contra `VITE_API_URL`,
- tokens se crean con `SECRET_KEY` configurado.

Si solo se valida local sin Docker, declararlo al cierre.

## Cierre de HU

Marcar completa solo si:

- `POST /api/v1/auth/login` existe.
- Login exitoso valida password hasheado y retorna JWT.
- Credenciales invalidas retornan `401` sin revelar si email existe.
- `GET /api/v1/auth/me` valida Bearer token.
- Token invalido o expirado retorna `401`.
- Usuario inactivo no obtiene acceso.
- Usuario con email no verificado no obtiene acceso.
- Frontend tiene pantalla `/login`.
- Frontend guarda token y usuario autenticado.
- Frontend valida sesion contra `/auth/me` al recargar.
- Frontend limpia sesion en logout.
- Rutas principales quedan protegidas.
- `uv run ruff check .` pasa.
- `uv run pytest` pasa.
- `pnpm.cmd lint` pasa.
- `pnpm.cmd build` pasa.
- Flujo manual login/logout/ruta protegida fue validado o queda documentado por que no se ejecuto.

## Riesgo residual

Esta HU deja fuera:

- refresh tokens,
- cookies httpOnly,
- CSRF,
- revocacion server-side,
- confirmacion de email,
- recuperacion de contrasena,
- MFA,
- roles y permisos,
- ownership checks financieros por recurso.

Riesgos a vigilar:

- `localStorage` simplifica MVP pero expone tokens ante XSS.
- Sin refresh token, el usuario debera volver a iniciar sesion cuando expire el JWT.
- Las rutas protegidas frontend no reemplazan validaciones backend en futuras APIs financieras.
- Las futuras rutas de datos financieros deben exigir usuario autenticado y ownership checks en backend.
