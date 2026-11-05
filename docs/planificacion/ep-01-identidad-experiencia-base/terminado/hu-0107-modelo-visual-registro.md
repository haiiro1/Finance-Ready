# HU-0107 — Definir modelo visual de registro frontend

## Objetivo

Crear el modelo visual definitivo para la pantalla de registro de Finance Ready, reutilizando el lenguaje visual definido en HU-0106 para login y adaptandolo al flujo real de creacion de cuenta.

La implementacion debe vivir en el frontend existente:

- App funcional: `frontend/apps/shell/`
- UI compartida: `frontend/packages/ui-kit/`
- Tipos compartidos: `frontend/packages/shared-types/`
- Design system: `docs/DesignSystem-V1.md`
- Referencia previa: [`HU-0106`](hu-0106-modelo-visual-login.md)

## Historia de usuario

Como usuario nuevo
quiero una pantalla de registro clara, confiable y consistente
para crear mi cuenta y comenzar el proceso de verificacion de email.

## Criterios de aceptacion

- [ ] Existe un modelo visual de registro alineado al Design System v1.
- [ ] La pantalla mantiene consistencia visual con el login definido en HU-0106.
- [ ] La pantalla usa React, TypeScript, Tailwind CSS 4 y componentes del `ui-kit`.
- [ ] El registro conserva integracion con `POST /api/v1/auth/register`.
- [ ] Se mantiene confirmacion de contrasena.
- [ ] Se mantiene redireccion a `/verify-email` con `email`, `verification_code` y `email_sent`.
- [ ] El estado de error de validacion funciona.
- [ ] El diseño funciona en desktop y mobile.
- [ ] El diseño soporta modo claro y oscuro.
- [ ] No se usa HTML/CSS/JS inline copiado directamente del prototipo.
- [ ] `pnpm.cmd lint` y `pnpm.cmd build` pasan.

## Decision de alcance

Incluye:

- Rediseño visual de `RegisterPage`.
- Reutilizacion del panel de marca o estructura visual definida para login.
- Adaptacion del formulario de registro.
- Estados de loading y error.
- Link a login.
- Uso de tokens visuales definidos en `docs/DesignSystem-V1.md`.
- Uso de componentes `Button`, `Input` y `Card` del `ui-kit`.

No incluye:

- Cambios backend.
- Cambios en JWT.
- Cambios en hashing de contrasena.
- Login funcional con Google.
- OAuth social real.
- Consentimiento legal o politica de privacidad.
- Nuevas librerias externas.
- Dashboard financiero completo.

## Relacion con HU-0106

HU-0106 define el modelo visual de login. HU-0107 debe reutilizar el mismo lenguaje:

- Layout sobrio tipo SaaS financiero.
- Paleta slate + teal.
- Panel de marca en desktop.
- Formulario compacto en una card.
- Mobile centrado y sin panel lateral.
- Modo claro/oscuro.
- Logo y assets de identidad existentes.

La pantalla de registro no debe sentirse como una experiencia separada del login. Debe parecer parte del mismo sistema de autenticacion.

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

## Modelo de pantalla propuesto

### Desktop

Layout recomendado:

```text
main min-h-screen grid lg:grid-cols-[1.05fr_1px_0.95fr]
```

Panel izquierdo:

- Reutilizar el mismo panel de marca del login cuando sea razonable.
- Mantener contexto financiero, pero ajustar el mensaje al onboarding.
- Ejemplo de headline:

```text
Empieza ordenando tus obligaciones financieras desde el primer dia.
```

- Ejemplo de supporting copy:

```text
Crea tu cuenta para registrar tarjetas, prestamos, gastos recurrentes y proyectar tu capacidad mensual.
```

Card derecha:

- Logo Finance Ready.
- Titulo: "Crear cuenta".
- Subtitulo: "Configura tu acceso y verifica tu email para continuar."
- Campo nombre opcional.
- Campo email.
- Campo contrasena.
- Campo confirmar contrasena.
- Boton primario "Crear cuenta".
- Link "Ya tienes cuenta? Inicia sesion".

### Mobile

Reglas:

- Ocultar panel izquierdo.
- Centrar card de registro.
- Mantener logo visible arriba del formulario.
- Evitar textos largos dentro de botones.
- La card debe poder crecer verticalmente sin cortar contenido.

## Comportamiento funcional

La pantalla debe conservar el flujo actual:

```text
Usuario ingresa datos
Frontend valida que password y password_confirmation coincidan
Frontend llama authApi.register
Backend crea usuario con email_verified=false
Backend genera codigo de verificacion
Frontend navega a /verify-email
```

Payload:

```json
{
  "email": "user@example.com",
  "password": "StrongPass123",
  "password_confirmation": "StrongPass123",
  "full_name": "User Example"
}
```

Errores:

- `409`: mostrar "El email ya esta registrado".
- `422`: mostrar error de contrasena o validacion.
- Passwords distintas: mostrar "Las contrasenas no coinciden" sin llamar al backend.
- Error generico: mostrar "Error al registrar".

Loading:

- Deshabilitar boton mientras se envia.
- Texto recomendado: "Registrando...".

Navegacion posterior:

```ts
navigate('/verify-email', {
  state: {
    email,
    verification_code: res.verification_code,
    email_sent: res.email_sent,
  },
});
```

## Reglas visuales

Seguir `docs/DesignSystem-V1.md`:

- Estetica SaaS financiera profesional.
- Paleta slate + teal.
- Sin gradientes agresivos.
- Sin glassmorphism.
- Sin sombras pesadas.
- Sin elementos decorativos innecesarios.
- Componentes compactos.
- Bordes `rounded-lg` o equivalentes a `0.5rem`.
- Estados semanticos claros.

Reglas especificas para registro:

- Evitar que el formulario parezca un landing page.
- No agregar texto explicativo excesivo dentro de la app.
- No agregar Google OAuth como funcionalidad.
- Si se incluye algun placeholder visual de integracion futura, debe quedar claramente inactivo y no llamar backend.
- Mantener foco en crear cuenta y verificar email.

## Archivos a revisar

```text
frontend/apps/shell/src/auth/RegisterPage.tsx
frontend/apps/shell/src/auth/LoginPage.tsx
frontend/apps/shell/src/auth/authApi.ts
frontend/apps/shell/src/auth/useAuth.ts
frontend/apps/shell/src/App.tsx
frontend/apps/shell/src/index.css
frontend/packages/ui-kit/src/
frontend/packages/shared-types/src/index.ts
docs/DesignSystem-V1.md
docs/planificacion/ep-01-identidad-experiencia-base/hu-0106-modelo-visual-login.md
```

## Pasos de implementacion para la IA ejecutora

1. Revisar `RegisterPage.tsx` actual y confirmar flujo funcional existente.
2. Revisar `LoginPage.tsx` para reutilizar estructura visual y evitar duplicacion innecesaria.
3. Revisar `DesignSystem-V1.md` y tokens CSS actuales en `index.css`.
4. Adaptar el layout de HU-0106 al registro.
5. Usar `Button`, `Input` y `Card` del `ui-kit`.
6. Mantener `authApi.register` como unica via de registro.
7. Mantener validacion local de confirmacion de contrasena.
8. Mantener navegacion a `/verify-email`.
9. Verificar responsive desktop/mobile.
10. Verificar tema claro/oscuro.
11. Ejecutar validaciones.

## Validaciones requeridas

```powershell
cd F:\Code\Finance-Ready\frontend
pnpm.cmd lint
pnpm.cmd build
```

Si se cambian contratos compartidos:

```powershell
cd F:\Code\Finance-Ready\Backend
uv run pytest
```

## Entregable esperado

- `RegisterPage.tsx` redisenado y funcional.
- Consistencia visual con `LoginPage`.
- Sin cambios innecesarios en backend.
- Sin dependencias externas nuevas.
- Sin HTML estatico pegado.
- Sin CSS global nuevo salvo que sea estrictamente necesario.
- Registro usable y alineado con el Design System v1.

## Contexto breve para canvas/chatbot de diseno

Usar este resumen si se piden variantes visuales:

```text
Finance Ready es una app SaaS de finanzas personales enfocada en deudas, tarjetas, prestamos, vencimientos, ingresos, gastos y proyecciones. La pantalla de registro debe sentirse como hermana directa del login de HU-0106: sobria, confiable, compacta, profesional, con paleta slate + teal, modo claro/oscuro y layout desktop de dos columnas. El registro debe priorizar crear cuenta, confirmar contrasena y continuar a verificacion de email. No debe parecer landing page ni agregar OAuth social funcional. Stack real: React 19, TypeScript, Tailwind CSS 4, React Router 7 y ui-kit interno con Button, Input y Card.
```
