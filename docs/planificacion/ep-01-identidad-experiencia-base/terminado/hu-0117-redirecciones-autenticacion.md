# HU-0117 — Normalizar redirecciones de autenticación

## Prioridad

Urgente.

## Objetivo

Hacer que `http://localhost:5173/` redirija inmediatamente a `/login` y normalizar las
redirecciones del flujo público de autenticación para que toda acción terminal conduzca al
login, salvo el inicio de sesión exitoso, que debe conducir al dashboard.

La navegación no debe crear ciclos entre `/`, `/login` y las páginas públicas cuando ya
existe una sesión autenticada.

## Interpretación de "terminar una acción"

Para esta HU, una acción terminal es una operación después de la cual el usuario ya no debe
continuar en el formulario actual:

- verificación de email confirmada;
- contraseña restablecida;
- cierre de sesión;
- acceso no autenticado a una ruta protegida.

No son acciones terminales:

- registro exitoso, porque debe continuar en `/verify-email`;
- solicitud de recuperación exitosa, porque debe continuar hacia `/reset-password`;
- reenvío de un código, porque el usuario permanece en el formulario actual;
- inicio de sesión exitoso, cuya salida correcta es `/dashboard`, no `/login`.

## Historia de usuario

Como usuario
quiero que las rutas públicas y los cierres de los flujos de autenticación tengan destinos
predecibles
para no quedar en una landing temporal, una pantalla ya completada o un ciclo de navegación.

## Criterios de aceptación

- [ ] Visitar `/` redirige a `/login` usando reemplazo de historial.
- [ ] La landing deja de ser el elemento servido en `/`, pero sus archivos no se eliminan.
- [ ] Un login exitoso redirige a `/dashboard`.
- [ ] Un usuario autenticado que visite `/login`, `/register`, `/verify-email`,
  `/forgot-password` o `/reset-password` es redirigido a `/dashboard`.
- [ ] Confirmar correctamente el email redirige automáticamente a `/login` después de recibir
  una respuesta exitosa del backend.
- [ ] Restablecer correctamente la contraseña redirige automáticamente a `/login` después de
  recibir una respuesta exitosa del backend.
- [ ] Cerrar sesión limpia el estado de autenticación y redirige explícitamente a `/login`.
- [ ] Intentar entrar sin sesión a una ruta protegida redirige a `/login`.
- [ ] Registrar una cuenta conserva la navegación a `/verify-email`.
- [ ] Solicitar recuperación conserva el paso necesario hacia `/reset-password` y no envía al
  login antes de restablecer la contraseña.
- [ ] Reenviar un código no cambia de ruta.
- [ ] Ninguna redirección ocurre antes de confirmar una respuesta exitosa del backend.
- [ ] Los errores de API mantienen al usuario en el formulario y muestran el error existente.
- [ ] No existe un ciclo entre `/`, `/login` y `/dashboard` con o sin sesión.
- [ ] `/privacy` y `/terms` continúan accesibles sin autenticación.
- [ ] Frontend lint y build pasan.

## Decisiones de alcance

### Incluye

- Política de redirección para rutas públicas y protegidas.
- Cambio del destino de `/`.
- Destino posterior al login.
- Destino posterior a verificación, restablecimiento y logout.
- Prevención de ciclos para usuarios autenticados.
- Validación manual con sesión ausente, válida y cerrada.

### No incluye

- Cambios en endpoints o schemas backend.
- Inicio de sesión automático después de verificar el email.
- Inicio de sesión automático después de restablecer la contraseña.
- Cambios visuales a formularios de autenticación.
- Eliminación de `LandingPage`, `PrivacyPage` o `TermsPage`.
- Definir una nueva URL pública para la landing.
- Redirigir al login después de acciones internas del dashboard o módulos financieros.
- Temporizadores arbitrarios antes de navegar.

## Política de rutas esperada

| Estado | Origen o acción | Destino |
|---|---|---|
| Cualquiera | Visitar `/` | `/login` |
| Sin sesión | Login exitoso | `/dashboard` |
| Con sesión | Visitar una ruta pública de auth | `/dashboard` |
| Sin sesión | Registro exitoso | `/verify-email` |
| Sin sesión | Email verificado | `/login` |
| Sin sesión | Recuperación solicitada | Continuar a `/reset-password` |
| Sin sesión | Contraseña restablecida | `/login` |
| Con sesión | Cerrar sesión | `/login` |
| Sin sesión | Visitar ruta protegida | `/login` |

Todas las redirecciones que cierran o sustituyen una pantalla deben usar semántica de
reemplazo de historial cuando corresponda para evitar que `Atrás` reabra un estado terminal.

## Paso 1 - Inspección inicial

Revisar antes de cambiar código:

```text
docs/architecture.md
docs/hu-numbering.md
frontend/apps/shell/src/App.tsx
frontend/apps/shell/src/auth/AuthProvider.tsx
frontend/apps/shell/src/auth/authContext.ts
frontend/apps/shell/src/auth/ProtectedRoute.tsx
frontend/apps/shell/src/auth/LoginPage.tsx
frontend/apps/shell/src/auth/RegisterPage.tsx
frontend/apps/shell/src/auth/VerifyEmailPage.tsx
frontend/apps/shell/src/auth/ForgotPasswordPage.tsx
frontend/apps/shell/src/auth/ResetPasswordPage.tsx
frontend/apps/shell/src/shell/ShellLayout.tsx
```

Buscar todas las redirecciones existentes:

```powershell
cd F:\Code\Finance-Ready
rg -n "Navigate|navigate\(|logout\(" frontend/apps/shell/src
```

Levantar línea base:

```powershell
cd F:\Code\Finance-Ready\frontend
pnpm.cmd lint
pnpm.cmd build
```

## Paso 2 - Cambiar la ruta raíz

En `frontend/apps/shell/src/App.tsx`:

1. Reemplazar el elemento de `/` por una redirección declarativa a `/login`.
2. Usar `replace` para que `/` no quede como una entrada inútil en el historial.
3. Retirar solamente el import no utilizado de `LandingPage`.
4. No eliminar los archivos de landing ni modificar `/privacy` y `/terms`.

## Paso 3 - Evitar ciclos para sesiones autenticadas

En las páginas públicas de autenticación:

1. Reemplazar redirecciones autenticadas hacia `/` por `/dashboard`.
2. Mantener la espera de `isLoading` antes de decidir el destino.
3. No limpiar una sesión válida sólo por visitar una ruta pública.
4. Confirmar que `/login` nunca redirija a `/`, porque `/` conduce nuevamente a `/login`.

## Paso 4 - Normalizar acciones terminales

1. En `LoginPage`, navegar a `/dashboard` únicamente después de que `login()` termine sin
   error.
2. En `VerifyEmailPage`, navegar a `/login` únicamente después de que
   `confirmEmailVerification()` termine sin error.
3. En `ResetPasswordPage`, navegar a `/login` únicamente después de que
   `confirmPasswordReset()` termine sin error.
4. En `ShellLayout`, después de ejecutar `logout()`, navegar explícitamente a `/login` con
   reemplazo de historial.
5. Mantener `ProtectedRoute` apuntando a `/login` para accesos sin sesión.
6. No redirigir tras errores ni tras un reenvío de código.

No agregar demoras con `setTimeout`. Si se necesita comunicar éxito, transportarlo como
estado de navegación hacia `/login` y mostrarlo allí sólo si existe un patrón ya aprobado;
de lo contrario, priorizar la redirección determinista solicitada.

## Paso 5 - Preservar pasos no terminales

1. Confirmar que `RegisterPage` continúa enviando email, `email_sent` y código de desarrollo
   hacia `/verify-email` como estado de navegación.
2. Confirmar que `ForgotPasswordPage` permite continuar a `/reset-password`.
3. Confirmar que el reenvío de código mantiene email, estado y ruta actuales.
4. No modificar contratos de `authApi.ts` ni `shared-types` si los contratos actuales ya
   soportan estos flujos.

## Validaciones técnicas

```powershell
cd F:\Code\Finance-Ready\frontend
pnpm.cmd lint
pnpm.cmd build
```

Si existe infraestructura de pruebas de navegación al implementar esta HU, agregar casos
para la matriz de rutas. No introducir una dependencia de testing nueva sólo para esta
corrección urgente.

## Validación manual

Con frontend y backend disponibles:

1. Sin sesión, abrir `http://localhost:5173/`; debe terminar en `/login`.
2. Pulsar `Atrás`; no debe aparecer la landing por la redirección raíz.
3. Iniciar sesión correctamente; debe terminar en `/dashboard`.
4. Con sesión válida, abrir directamente cada ruta pública de auth; todas deben terminar en
   `/dashboard` sin ciclos ni parpadeos persistentes.
5. Cerrar sesión desde el menú; debe terminar en `/login` y `Atrás` no debe recuperar una
   pantalla protegida utilizable.
6. Sin sesión, abrir `/dashboard`, `/finanzas` y `/configuracion`; deben terminar en `/login`.
7. Registrar una cuenta; debe continuar en `/verify-email`.
8. Ingresar un código de verificación inválido; debe permanecer en `/verify-email`.
9. Confirmar un código válido; debe terminar en `/login`.
10. Solicitar recuperación; debe permitir avanzar a `/reset-password`.
11. Ingresar un código de recuperación inválido; debe permanecer en `/reset-password`.
12. Restablecer correctamente la contraseña; debe terminar en `/login`.
13. Confirmar que `/privacy` y `/terms` siguen disponibles sin sesión.
14. Repetir los puntos críticos en desktop y mobile.

## Cierre de HU

- [ ] La matriz de rutas esperada está implementada.
- [ ] `/` ya no renderiza la landing.
- [ ] Login exitoso termina en `/dashboard`.
- [ ] Verificación, restablecimiento y logout terminan en `/login`.
- [ ] Registro y solicitud de recuperación conservan sus pasos intermedios.
- [ ] No existen ciclos de redirección.
- [ ] Los errores no expulsan al usuario del formulario.
- [ ] `/privacy` y `/terms` se conservan.
- [ ] Lint y build pasan o sus fallos están documentados.
- [ ] La validación manual fue completada o sus brechas quedaron documentadas.

## Riesgo residual

- La landing queda temporalmente sin una ruta pública asignada, pero se conserva para una
  decisión posterior.
- La redirección automática tras éxito reduce el tiempo visible del mensaje de confirmación;
  esta HU prioriza el destino solicitado y no agrega un sistema global de mensajes.
- Sin una suite de pruebas de router, la matriz depende de lint, build y validación manual.
- Esta HU no redefine qué ocurre ante expiración de sesión durante llamadas internas; ese
  comportamiento debe mantenerse bajo `ProtectedRoute` y los clientes API existentes.
