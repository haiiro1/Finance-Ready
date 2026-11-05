# HU-0009 — Crear UI Kit compartido

## Objetivo

Crear componentes reutilizables en `frontend/packages/ui-kit` para mantener consistencia visual entre la shell y los futuros microfrontends.

## Criterios de aceptacion

- [ ] Existe package `ui-kit`
- [ ] Existe componente `Button`
- [ ] Existe componente `Input`
- [ ] Existe componente `Card`
- [ ] Shell consume componentes compartidos

## Paso 1 - Inspeccion inicial

La IA ejecutora debe revisar:

```text
frontend/package.json
frontend/pnpm-workspace.yaml
frontend/packages/ui-kit/package.json
frontend/packages/ui-kit/src/index.ts
frontend/apps/shell/package.json
frontend/apps/shell/src/App.tsx
frontend/apps/shell/src/ThemeSwitcher.tsx
frontend/apps/shell/tsconfig.app.json
frontend/apps/shell/vite.config.ts
```

Confirmar que `frontend/packages/ui-kit` existe y que esta incluido en el workspace:

```yaml
packages:
  - "apps/*"
  - "packages/*"
```

## Paso 2 - Definir el alcance del UI Kit

Para esta HU, el alcance debe ser minimo:

- `Button`
- `Input`
- `Card`

No crear sistema de diseño completo todavia.

No introducir dependencias nuevas salvo que exista una razon clara. Para esta etapa, usar React, TypeScript y clases CSS/Tailwind existentes.

## Paso 3 - Ajustar package `ui-kit`

Revisar:

```text
frontend/packages/ui-kit/package.json
```

Debe exponer el paquete como workspace reutilizable. Estructura sugerida:

```json
{
  "name": "@finance-ready/ui-kit",
  "private": true,
  "version": "0.1.0",
  "type": "module",
  "main": "./src/index.ts",
  "types": "./src/index.ts"
}
```

Si el repo ya usa otro nombre de paquete, respetar el patron existente.

## Paso 4 - Crear componente Button

Crear:

```text
frontend/packages/ui-kit/src/Button.tsx
```

Requisitos:

- Debe renderizar un `<button>`.
- Debe aceptar props nativas de `button`.
- Debe soportar variantes basicas:
  - `primary`
  - `secondary`
  - `ghost`
- Debe permitir `className` adicional.
- Debe ser accesible.

Interfaz sugerida:

```ts
import type { ButtonHTMLAttributes } from "react";

type ButtonVariant = "primary" | "secondary" | "ghost";

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant;
};
```

## Paso 5 - Crear componente Input

Crear:

```text
frontend/packages/ui-kit/src/Input.tsx
```

Requisitos:

- Debe renderizar un `<input>`.
- Debe aceptar props nativas de `input`.
- Debe permitir `className` adicional.
- Debe tener estilos base consistentes con Finance Ready.
- No debe esconder estados `disabled`, `focus` o errores futuros.

Interfaz sugerida:

```ts
import type { InputHTMLAttributes } from "react";

type InputProps = InputHTMLAttributes<HTMLInputElement>;
```

## Paso 6 - Crear componente Card

Crear:

```text
frontend/packages/ui-kit/src/Card.tsx
```

Requisitos:

- Debe renderizar un contenedor semantico.
- Debe aceptar `children`.
- Debe permitir `className` adicional.
- Puede exportar subcomponentes si es simple:
  - `Card`
  - `CardHeader`
  - `CardTitle`
  - `CardContent`

Mantener el componente acotado. No crear layout complejo.

## Paso 7 - Exportar componentes

Actualizar:

```text
frontend/packages/ui-kit/src/index.ts
```

Debe exportar:

```ts
export * from "./Button";
export * from "./Input";
export * from "./Card";
```

## Paso 8 - Hacer que shell consuma `ui-kit`

Actualizar:

```text
frontend/apps/shell/package.json
```

Agregar dependencia workspace:

```json
"@finance-ready/ui-kit": "workspace:*"
```

Luego usar componentes compartidos en la shell.

Archivo objetivo:

```text
frontend/apps/shell/src/App.tsx
```

Uso minimo esperado:

- Reemplazar cards manuales por `Card`.
- Usar `Card` en `SummaryCard` o `DomainPlaceholder`.

Si hay algun boton claro en la shell, usar `Button`. Si no existe un flujo natural para `Button` o `Input`, agregar una pequena zona de ejemplo no decorativa puede ser aceptable, pero debe tener sentido funcional. Preferir usar `Button` en acciones existentes antes que crear UI artificial.

## Paso 9 - Reglas de diseno

El UI Kit debe respetar el estilo de Finance Ready:

- Sobrio.
- Escaneable.
- Profesional.
- No decorativo.
- Radio maximo recomendado: `8px`.
- Estados `hover`, `focus-visible` y `disabled` claros.

No usar paletas llamativas ni componentes tipo landing page.

## Paso 10 - Validaciones tecnicas

Ejecutar:

```powershell
cd F:\Code\Finance-Ready\frontend
pnpm.cmd lint
pnpm.cmd build
```

Si falla resolucion del paquete `@finance-ready/ui-kit`, revisar:

- `frontend/pnpm-workspace.yaml`
- `frontend/apps/shell/package.json`
- exports de `frontend/packages/ui-kit/src/index.ts`
- configuracion TypeScript del shell

## Paso 11 - Validacion manual

Levantar shell:

```powershell
cd F:\Code\Finance-Ready\frontend
pnpm.cmd dev:shell
```

Validar:

- La shell carga sin errores.
- Las cards visibles usan el componente compartido.
- Los estilos se mantienen consistentes.
- No hay regresion responsive.
- No hay errores en consola.

## Cierre de HU

Marcar la HU como completa solo si:

- Existe `frontend/packages/ui-kit`.
- Existe `Button`.
- Existe `Input`.
- Existe `Card`.
- `frontend/packages/ui-kit/src/index.ts` exporta los componentes.
- `frontend/apps/shell` declara dependencia al paquete compartido.
- La shell consume al menos un componente del UI Kit real.
- `pnpm.cmd lint` pasa.
- `pnpm.cmd build` pasa.

## Riesgo residual

Esta HU crea una base compartida, no un sistema de diseno completo. Variantes financieras mas especificas, estados de error avanzados, formularios y componentes de datos deben quedar para HUs posteriores.
