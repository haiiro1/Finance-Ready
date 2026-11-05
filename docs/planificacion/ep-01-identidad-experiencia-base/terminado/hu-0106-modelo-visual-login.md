# HU-0106 — Definir modelo visual de login frontend

## Objetivo

Crear el modelo visual definitivo para la pantalla de login de Finance Ready, adaptando el prototipo HTML generado en canvas/chatbot a la arquitectura real del proyecto.

La implementacion debe vivir en el frontend existente:

- App funcional: `frontend/apps/shell/`
- UI compartida: `frontend/packages/ui-kit/`
- Tipos compartidos: `frontend/packages/shared-types/`
- Design system: `docs/DesignSystem-V1.md`

## Historia de usuario

Como usuario
quiero una pantalla de inicio de sesion clara, confiable y consistente
para acceder a mi informacion financiera personal sin friccion.

## Criterios de aceptacion

- [ ] Existe un modelo visual de login alineado al Design System v1.
- [ ] La pantalla usa React, TypeScript, Tailwind CSS 4 y componentes del `ui-kit`.
- [ ] No se usa HTML/CSS/JS inline copiado directamente del prototipo.
- [ ] El login conserva integracion con `POST /api/v1/auth/login`.
- [ ] La pantalla mantiene links a registro y recuperacion de contrasena.
- [ ] El estado de error de credenciales funciona.
- [ ] El estado de usuario no verificado redirige o informa correctamente.
- [ ] El diseño funciona en desktop y mobile.
- [ ] El diseño soporta modo claro y oscuro.
- [ ] `pnpm.cmd lint` y `pnpm.cmd build` pasan.

## Decision de alcance

Incluye:

- Rediseño visual de `LoginPage`.
- Adaptacion del panel de marca del prototipo.
- Adaptacion del formulario de login.
- Estados de loading, error y bloqueo por email no verificado.
- Link a registro.
- Link a recuperacion de contrasena.
- Uso de tokens visuales definidos en `docs/DesignSystem-V1.md`.

No incluye:

- Login funcional con Google.
- OAuth social real.
- Cambios backend.
- Cambios en JWT.
- Nuevas librerias de componentes externas.
- Animaciones complejas.
- Dashboard financiero completo.

Nota importante: el prototipo incluye un boton "Iniciar sesion con Google". Finance Ready hoy no tiene login social; la integracion Gmail existente es solo para enviar codigos de email, no para autenticar usuarios. El boton de Google queda permitido solo como placeholder visual para una integracion futura.

Reglas del placeholder:

- No debe ejecutar OAuth real.
- No debe llamar endpoints backend.
- Debe mostrar un estado informativo claro.
- Debe indicar que Google OAuth todavia no esta conectado.
- No debe confundirse con la integracion Gmail actual.
- No debe bloquear ni alterar el login por email y contrasena.

## Stack frontend obligatorio

La IA ejecutora debe usar el stack real del proyecto:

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

Componentes disponibles en `ui-kit`:

```text
Button
Input
Card
CardHeader
CardTitle
CardContent
```

Si se necesita un control nuevo, por ejemplo `PasswordInput` o `Alert`, debe evaluarse si corresponde agregarlo al `ui-kit`. Para esta HU se prefiere mantener el cambio acotado dentro de `LoginPage` salvo que exista duplicacion clara con registro, verificacion o recuperacion.

## Referencia visual del prototipo

El prototipo HTML define una pantalla en dos columnas:

- Panel izquierdo de marca y contexto financiero.
- Panel derecho con card de login.
- Paleta slate + teal.
- Estados warning/danger para ejemplo financiero.
- Soporte claro/oscuro.
- Formulario con email, contrasena, recordar sesion y recuperacion.

Elementos rescatables:

- Mensaje principal:

```text
Entiende que debes, cuando y como afecta tu mes.
```

- Contexto de producto:

```text
Control de obligaciones financieras
```

- Tarjeta de ejemplo financiero:

```text
Proximo vencimiento
Riesgo mensual
Proyeccion
```

- Layout responsive:

```text
Desktop: dos columnas
Mobile: solo formulario
```

Elementos a adaptar o descartar:

- Descartar `<style>` inline.
- Descartar `<script>` inline.
- Descartar validaciones manuales del DOM.
- Permitir boton Google solo como placeholder visual sin OAuth real.
- Reemplazar clases CSS custom por Tailwind y tokens existentes.
- Usar estado React para loading/error.
- Usar `authApi.login` existente.

## Reglas visuales

Seguir `docs/DesignSystem-V1.md`:

- Estetica SaaS financiera profesional.
- Paleta principal teal + slate.
- Sin gradientes agresivos.
- Sin glassmorphism.
- Sin sombras pesadas.
- Sin elementos decorativos innecesarios.
- Mucho espacio negativo.
- Componentes compactos.
- Bordes `rounded-lg` o equivalentes a `0.5rem`.
- Estados semanticos claros:
  - Warning para vencimientos o pendientes.
  - Danger para riesgo alto o errores.
  - Primary teal para accion principal.

## Modelo de pantalla propuesto

### Desktop

Layout recomendado:

```text
main min-h-screen grid lg:grid-cols-[1.05fr_0.95fr]
```

Panel izquierdo:

- Logo Finance Ready.
- Selector de tema si ya existe el componente disponible.
- Eyebrow: "Control de obligaciones financieras".
- Headline orientado al valor del producto.
- Texto breve.
- Mini resumen financiero ficticio, solo como contexto visual.

Panel derecho:

- Card de login con ancho maximo aproximado `430px`.
- Titulo "Iniciar sesion".
- Subtitulo "Accede a tu panel financiero personal."
- Campo email.
- Campo contrasena.
- Link "Olvidaste tu contrasena".
- Boton primario "Iniciar sesion".
- Link "Crear cuenta".

### Mobile

Reglas:

- Ocultar panel izquierdo.
- Centrar card de login.
- Mantener logo visible arriba del formulario.
- No reducir fuente con viewport width.
- Evitar textos largos que rompan botones.

## Comportamiento funcional

La pantalla debe conservar el flujo actual:

```text
Usuario ingresa email/password
Frontend llama authApi.login
Backend responde AuthResponse
AuthProvider guarda sesion
Usuario entra a ruta protegida
```

Errores:

- `401`: mostrar "Credenciales invalidas".
- `403`: mostrar "Debes verificar tu email antes de iniciar sesion".
- Error generico: mostrar "Error al iniciar sesion".

Loading:

- Deshabilitar boton mientras se envia.
- Texto recomendado: "Validando...".

## Archivos a revisar

```text
frontend/apps/shell/src/auth/LoginPage.tsx
frontend/apps/shell/src/auth/authApi.ts
frontend/apps/shell/src/auth/useAuth.ts
frontend/apps/shell/src/App.tsx
frontend/apps/shell/src/index.css
frontend/apps/shell/src/ThemeSwitcher.tsx
frontend/packages/ui-kit/src/
frontend/packages/shared-types/src/index.ts
docs/DesignSystem-V1.md
```

## Pasos de implementacion para la IA ejecutora

1. Revisar `LoginPage.tsx` actual y confirmar flujo funcional existente.
2. Revisar `DesignSystem-V1.md` y tokens CSS actuales en `index.css`.
3. Convertir el prototipo HTML a JSX/TSX idiomatico.
4. Reemplazar CSS custom por Tailwind.
5. Usar componentes `Button`, `Input` y `Card` del `ui-kit`.
6. Mantener `authApi.login` como unica via de autenticacion.
7. Si se conserva el boton Google, dejarlo solo como placeholder visual sin OAuth real.
8. Mantener links a `/register` y `/forgot-password`.
9. Verificar responsive desktop/mobile.
10. Verificar tema claro/oscuro.
11. Ejecutar validaciones.

## Validaciones requeridas

```powershell
cd F:\Code\Finance-Ready\frontend
pnpm.cmd lint
pnpm.cmd build
```

Si hay cambios compartidos en tipos o contratos:

```powershell
cd F:\Code\Finance-Ready\Backend
uv run pytest
```

## Entregable esperado

- `LoginPage.tsx` redisenado y funcional.
- Sin cambios innecesarios en backend.
- Sin dependencias externas nuevas.
- Sin HTML estatico pegado.
- Sin CSS global nuevo salvo que sea estrictamente necesario.
- Login usable y alineado con el Design System v1.

## Contexto breve para canvas/chatbot de diseno

Usar este resumen si se pide generar variantes visuales:

```text
Finance Ready es una app SaaS de finanzas personales enfocada en deudas, tarjetas, prestamos, vencimientos, ingresos, gastos y proyecciones. El login debe sentirse sobrio, confiable y profesional, similar a Linear, Notion, Stripe Dashboard o GitHub. Usar paleta slate + teal, modo claro/oscuro, mucho espacio negativo, componentes compactos, sin gradientes agresivos, sin glassmorphism, sin estilo crypto y sin landing page de marketing. Desktop puede usar dos columnas: panel izquierdo con contexto financiero y panel derecho con formulario. Mobile debe mostrar solo el formulario. Stack real: React 19, TypeScript, Tailwind CSS 4, React Router 7 y ui-kit interno con Button, Input y Card.
```
