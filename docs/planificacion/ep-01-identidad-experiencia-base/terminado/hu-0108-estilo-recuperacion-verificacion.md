# HU-0108 — Unificar el estilo de recuperacion y verificacion de acceso

## Objetivo

Aplicar a las pantallas restantes del flujo de autenticacion el lenguaje visual definido e implementado en HU-0106 y HU-0107, sin modificar sus contratos ni reglas funcionales.

La implementacion debe cubrir:

- Solicitud de recuperacion de contrasena: `/forgot-password`.
- Confirmacion de recuperacion mediante codigo: `/reset-password`.
- Confirmacion de email mediante codigo: `/verify-email`.

Las tres vistas deben sentirse parte del mismo sistema que `LoginPage` y `RegisterPage`: layout sobrio de autenticacion, paleta slate + teal, card compacta, identidad de Finance Ready, modo claro/oscuro y comportamiento responsive.

## Historia de usuario

Como usuario que necesita recuperar o verificar su acceso
quiero que las pantallas de recuperacion y confirmacion mantengan una experiencia visual clara y consistente
para completar el proceso sin perder contexto ni confianza en la aplicacion.

## Criterios de aceptacion

- [ ] `ForgotPasswordPage`, `ResetPasswordPage` y `VerifyEmailPage` usan el lenguaje visual implementado en HU-0106 y HU-0107.
- [ ] Las tres pantallas conservan su comportamiento funcional, endpoints, payloads, rutas y redirecciones actuales.
- [ ] La solicitud de recuperacion mantiene estados inicial, loading, error, exito, email no enviado y codigo de desarrollo cuando el backend lo entrega.
- [ ] El restablecimiento mantiene email, codigo, nueva contrasena, confirmacion de contrasena y validacion local de coincidencia.
- [ ] La verificacion de email mantiene el email precargado desde `location.state`, el codigo de seis digitos, el reenvio y el codigo de desarrollo cuando corresponda.
- [ ] Los estados de exito ofrecen una accion clara para volver a `/login`.
- [ ] Los estados de error, warning, success y loading respetan la semantica del Design System v1.
- [ ] Los campos conservan labels visibles, atributos `autoComplete`, requisitos de entrada y navegacion por teclado.
- [ ] El texto, valor y placeholder de todos los inputs mantienen un padding horizontal consistente y no quedan pegados al borde izquierdo.
- [ ] Las acciones deshabilitadas durante solicitudes evitan envios duplicados.
- [ ] El diseño funciona sin scroll horizontal accidental en mobile y mantiene una card legible en desktop.
- [ ] El diseño funciona en modo claro y oscuro.
- [ ] Se reutilizan `Button`, `Input` y `Card` de `@finance-ready/ui-kit`.
- [ ] No se agregan dependencias externas ni cambios backend.
- [ ] `pnpm.cmd lint` y `pnpm.cmd build` pasan.

## Decision de alcance

Incluye:

- Rediseño visual de `ForgotPasswordPage`.
- Rediseño visual de `ResetPasswordPage`.
- Rediseño visual de `VerifyEmailPage`.
- Consistencia de estructura, logo, tipografia, espaciado, card, formularios y enlaces con login y registro.
- Estados visuales de solicitud, error, warning, exito, reenvio y codigo de desarrollo.
- Reutilizacion de componentes visuales internos del dominio `auth` cuando reduzca duplicacion real entre estas pantallas.
- Ajustes menores de accesibilidad directamente vinculados con los formularios y estados modificados.

No incluye:

- Cambios en endpoints o contratos backend.
- Cambios en generacion, expiracion, consumo o seguridad de codigos.
- Cambios en las reglas de contrasena.
- Inicio de sesion automatico despues de verificar email o restablecer contrasena.
- OAuth social.
- Nuevas librerias de componentes, iconos o formularios.
- Rediseño del dashboard o de rutas autenticadas.
- Refactorizacion general de `authApi`, `AuthProvider` o el enrutamiento.

## Relacion con HU-0106 y HU-0107

HU-0106 define el modelo visual de login y HU-0107 lo adapta al registro. HU-0108 debe extender el patron ya implementado, no crear una tercera variante visual.

Elementos que deben conservar coherencia:

- Layout desktop de panel contextual, divisor sutil y card de accion.
- Mobile centrado, sin panel lateral y sin contenido cortado.
- Logo real `/fr-icon.svg` y nombre Finance Ready.
- Card con ancho, borde, radio, sombra y densidad equivalentes.
- Titulos compactos y copy orientado a la tarea.
- Boton primario teal y links secundarios consistentes.
- Paleta y estados compatibles con modo claro y oscuro.

El panel contextual puede usar un mensaje comun orientado a seguridad y continuidad de acceso. No debe incluir datos financieros ficticios que distraigan del ingreso del codigo. Se permite una lista breve de pasos solo si ayuda a explicar el flujo.

## Stack frontend obligatorio

```text
React 19
React DOM 19
React Router DOM 7
Vite 8
TypeScript 6
Tailwind CSS 4
@finance-ready/ui-kit
@finance-ready/shared-types
```

## Comportamiento funcional que debe preservarse

### Solicitud de recuperacion

```text
Usuario ingresa email
Frontend llama requestPasswordRecovery
Backend procesa POST /api/v1/auth/password-recovery/request
Frontend muestra una respuesta no enumerativa
Usuario continua a /reset-password
```

- Mantener el mensaje que no confirma si la cuenta existe.
- Mantener `email_sent` y `recovery_code` como estados separados.
- Mostrar el codigo de desarrollo solo cuando la respuesta lo contiene.
- Mantener el link de retorno a `/login`.

### Restablecimiento con codigo

```text
Usuario ingresa email, codigo y nueva contrasena
Frontend valida que ambas contrasenas coincidan
Frontend llama confirmPasswordReset
Backend procesa POST /api/v1/auth/password-recovery/confirm
Frontend confirma el exito y ofrece volver a /login
```

- Contrasenas distintas no deben llamar al backend.
- El codigo debe conservar `autoComplete="one-time-code"` e `inputMode="numeric"`.
- Mantener los mensajes para codigo invalido, expirado o usado y para contrasena que no cumple requisitos.

### Verificacion de email con codigo

```text
Registro o login no verificado navega a /verify-email
Frontend recibe o solicita email y codigo
Frontend llama confirmEmailVerification
Backend procesa POST /api/v1/auth/email-verification/confirm
Frontend confirma el exito y ofrece volver a /login
```

- Mantener la precarga de `email`, `verification_code` y `email_sent` desde `location.state`.
- Mantener el reenvio mediante `resendEmailVerification` y `POST /api/v1/auth/email-verification/resend`.
- El reenvio debe usar el email actualmente visible en el formulario.
- Mantener estados independientes para verificar y reenviar.
- El codigo debe conservar longitud maxima de seis digitos.

## Reglas visuales y de contenido

- Seguir `docs/DesignSystem-V1.md`.
- Priorizar una accion principal por estado de pantalla.
- Usar danger para errores, warning para problemas de entrega o codigos de desarrollo y success para confirmaciones completadas.
- No representar el codigo de desarrollo como un estado de exito productivo.
- Mantener explicaciones breves y accionables.
- No ocultar labels usando solamente placeholders.
- Corregir el espaciado interno de los inputs para que placeholders como `tu@correo.com` y `••••••••` tengan separacion visual suficiente respecto del borde izquierdo.
- El ajuste de padding debe aplicarse de forma consistente a email, contrasena, confirmacion de contrasena y codigos, sin desalinear controles internos como la accion `Ver` de los campos de contrasena.
- Si el defecto proviene del componente compartido `Input`, corregirlo en `frontend/packages/ui-kit/src/Input.tsx` y validar todas las pantallas de autenticacion que lo consumen. No aplicar overrides diferentes en cada pantalla salvo que exista una necesidad especifica demostrable.
- Evitar gradientes agresivos, glassmorphism, sombras pesadas y decoracion sin funcion.
- No copiar HTML, CSS o JavaScript inline de prototipos externos.
- No exponer codigos adicionales en frontend; solo renderizar los que el backend ya entrega en el contrato existente.

## Paso 1 - Inspeccion inicial

Revisar antes de modificar:

```text
docs/planificacion/ep-01-identidad-experiencia-base/hu-0106-modelo-visual-login.md
docs/planificacion/ep-01-identidad-experiencia-base/hu-0107-modelo-visual-registro.md
docs/DesignSystem-V1.md
frontend/apps/shell/src/auth/LoginPage.tsx
frontend/apps/shell/src/auth/RegisterPage.tsx
frontend/apps/shell/src/auth/ForgotPasswordPage.tsx
frontend/apps/shell/src/auth/ResetPasswordPage.tsx
frontend/apps/shell/src/auth/VerifyEmailPage.tsx
frontend/apps/shell/src/auth/authApi.ts
frontend/apps/shell/src/App.tsx
frontend/apps/shell/src/index.css
frontend/packages/ui-kit/src/
frontend/packages/shared-types/src/index.ts
```

Confirmar con busqueda que no existan otras rutas o pantallas relacionadas:

```powershell
cd F:\Code\Finance-Ready
rg -n "forgot-password|reset-password|verify-email|password-recovery|email-verification" frontend Backend
```

## Paso 2 - Definir la estructura visual compartida

1. Comparar la estructura efectiva de `LoginPage` y `RegisterPage`.
2. Identificar elementos duplicados que las tres pantallas nuevas necesiten: logo, panel contextual, divisor y contenedor de card.
3. Si se extrae un componente compartido, mantenerlo dentro de `frontend/apps/shell/src/auth/` y darle una API pequeña orientada a contenido.
4. No mover componentes al `ui-kit` si son especificos del flujo de autenticacion.
5. No convertir esta HU en una refactorizacion completa de login y registro; modificar esas pantallas solo si es indispensable para compartir una estructura sin regresiones.

## Paso 3 - Adaptar la solicitud de recuperacion

1. Aplicar la estructura visual de autenticacion a `ForgotPasswordPage`.
2. Mantener una jerarquia clara para titulo, descripcion, email y accion principal.
3. Diseñar el estado posterior al envio dentro de la misma card.
4. Diferenciar visualmente email no enviado, codigo de desarrollo y confirmacion de solicitud.
5. Mantener acciones a `/reset-password` y `/login`.

## Paso 4 - Adaptar el restablecimiento por codigo

1. Aplicar la misma estructura a `ResetPasswordPage`.
2. Mantener visibles y correctamente asociados los cuatro labels.
3. Mantener validacion de contrasenas antes de ejecutar la solicitud.
4. Mantener loading y error cerca de la accion principal.
5. Diseñar el estado exitoso con una unica accion primaria hacia `/login`.

## Paso 5 - Adaptar la verificacion de email

1. Aplicar la misma estructura a `VerifyEmailPage`.
2. Mantener la precarga y edicion del email.
3. Mantener confirmacion y reenvio como acciones diferentes, con estados de loading independientes.
4. Mantener visibles los mensajes de entrega y codigo de desarrollo cuando correspondan.
5. Diseñar el estado exitoso con retorno claro a `/login`.

## Paso 6 - Revisar accesibilidad y responsive

1. Verificar foco visible y orden de tabulacion.
2. Confirmar que botones, links y mensajes sigan siendo legibles en ambos temas.
3. Confirmar que los estados dinamicos sean comprensibles y no dependan solo del color.
4. Probar textos largos y errores sin desbordamiento.
5. Verificar que el teclado movil use entrada apropiada para email y codigo.
6. Verificar visualmente que valores y placeholders tengan padding izquierdo uniforme y no toquen el borde del input.
7. Confirmar que el padding derecho preserve espacio suficiente para controles superpuestos como `Ver` u `Ocultar`.

## Validaciones tecnicas

Ejecutar:

```powershell
cd F:\Code\Finance-Ready\frontend
pnpm.cmd lint
pnpm.cmd build
```

Si se cambian contratos compartidos o comportamiento backend, documentar la razon porque queda fuera del alcance previsto y ejecutar:

```powershell
cd F:\Code\Finance-Ready\Backend
uv run pytest
```

## Validacion manual

Iniciar el frontend y recorrer:

```text
http://localhost:5173/forgot-password
http://localhost:5173/reset-password
http://localhost:5173/verify-email
```

Validar como minimo:

- Desktop en tema claro y oscuro.
- Mobile con ancho aproximado de `375px` en tema claro y oscuro.
- Solicitud de recuperacion exitosa y fallida.
- Respuesta con `email_sent=false` y con `recovery_code`, si el entorno local la permite.
- Confirmacion con contrasenas distintas sin solicitud de red.
- Restablecimiento con codigo valido e invalido.
- Verificacion con estado recibido desde registro y acceso directo sin `location.state`.
- Reenvio exitoso y fallido usando el email visible.
- Estados loading sin doble envio.
- Navegacion de retorno a `/login`.
- Padding interno consistente en inputs de login, registro, recuperacion, restablecimiento y verificacion.
- Placeholders separados del borde izquierdo y controles `Ver`/`Ocultar` sin solaparse con el texto.
- Ausencia de scroll horizontal, solapamientos y contenido cortado.

## Cierre de HU

- [ ] Las tres rutas usan una experiencia visual consistente con HU-0106 y HU-0107.
- [ ] Todos los estados funcionales existentes fueron preservados y revisados.
- [ ] No se modificaron contratos ni reglas backend sin justificacion documentada.
- [ ] `pnpm.cmd lint` pasa o su fallo queda documentado con causa.
- [ ] `pnpm.cmd build` pasa o su fallo queda documentado con causa.
- [ ] Se completo la validacion manual en desktop, mobile, claro y oscuro.
- [ ] Se verificaron los flujos validos y los errores principales.
- [ ] No se agregaron dependencias externas.
- [ ] Cualquier riesgo residual o validacion pendiente quedo documentado.

## Riesgo residual

- La entrega real de emails depende de la configuracion y disponibilidad del servicio backend; una validacion local con codigo de desarrollo no sustituye una prueba de entrega real.
- Esta HU no cambia la seguridad, expiracion ni proteccion contra abuso de los codigos.
- El patron visual de login y registro contiene componentes locales duplicados. Solo debe consolidarse lo necesario para estas pantallas; una normalizacion mayor del sistema de autenticacion requiere otra HU.
- La ausencia de pruebas automatizadas de interfaz puede dejar regresiones visuales o de navegacion no detectadas por `lint` y `build`; por eso la validacion manual es obligatoria.
