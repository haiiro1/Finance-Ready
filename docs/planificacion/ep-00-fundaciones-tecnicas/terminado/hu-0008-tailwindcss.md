# HU-0008 — Configurar TailwindCSS

## Objetivo

Configurar TailwindCSS como base visual del frontend para acelerar el desarrollo de interfaces consistentes, responsivas y mantenibles.

## Criterios de aceptacion

- [ ] TailwindCSS instalado
- [ ] Configuracion funcional
- [ ] Estilos globales aplicados
- [ ] Responsive funcionando

## Paso 1 - Inspeccion inicial

La IA ejecutora debe revisar:

```text
frontend/package.json
frontend/apps/shell/package.json
frontend/apps/shell/vite.config.ts
frontend/apps/shell/src/index.css
frontend/apps/shell/src/App.css
frontend/apps/shell/src/App.tsx
frontend/apps/shell/src/main.tsx
```

Confirmar si ya existen dependencias:

```powershell
cd F:\Code\Finance-Ready\frontend
pnpm.cmd list tailwindcss
pnpm.cmd list @tailwindcss/vite
```

## Paso 2 - Validar dependencias

Si TailwindCSS no esta instalado en `apps/shell`, instalarlo en el workspace correcto:

```powershell
cd F:\Code\Finance-Ready\frontend
pnpm.cmd --filter shell add -D tailwindcss @tailwindcss/vite
```

Si ya esta instalado, no reinstalar.

## Paso 3 - Configurar Vite

Revisar:

```text
frontend/apps/shell/vite.config.ts
```

Debe incluir el plugin de Tailwind:

```ts
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [react(), tailwindcss()],
})
```

Mantener cualquier configuracion existente, como aliases o server config, si ya existe.

## Paso 4 - Configurar estilos globales

Revisar:

```text
frontend/apps/shell/src/index.css
```

Debe importar Tailwind:

```css
@import "tailwindcss";
```

Luego definir variables globales del producto:

```css
:root {
  font-family: Inter, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
  color: #172033;
  background: #f5f7fb;
}

* {
  box-sizing: border-box;
}

body {
  margin: 0;
  min-width: 320px;
  min-height: 100vh;
}
```

Evitar una paleta demasiado decorativa. Finance Ready debe sentirse como herramienta financiera: sobria, clara y escaneable.

## Paso 5 - Aplicar Tailwind en la UI

Revisar:

```text
frontend/apps/shell/src/App.tsx
frontend/apps/shell/src/App.css
```

Hay dos opciones validas:

### Opcion recomendada

Mantener `App.css` si ya contiene la estructura visual principal, pero usar Tailwind para layout o mejoras incrementales.

### Opcion alternativa

Migrar gradualmente clases de `App.css` a utility classes de Tailwind.

No hacer una reescritura completa si no es necesaria. El objetivo de esta HU es configuracion funcional, no rediseño completo.

## Paso 6 - Verificar responsive

La IA ejecutora debe confirmar que el layout responde en:

- Desktop: `>= 1024px`
- Tablet: `768px`
- Mobile: `375px`

Validar especialmente:

- Sidebar o navegacion no se rompe.
- Textos no se superponen.
- Cards o paneles pasan a una columna en mobile.
- El contenido mantiene ancho minimo usable.
- No hay scroll horizontal accidental.

Si ya existe media query funcional en `App.css`, puede conservarse.

## Paso 7 - Validaciones tecnicas

Ejecutar:

```powershell
cd F:\Code\Finance-Ready\frontend
pnpm.cmd lint
pnpm.cmd build
```

Si hay errores de tipos o build, corregir antes de cerrar.

## Paso 8 - Validacion manual

Levantar shell:

```powershell
cd F:\Code\Finance-Ready\frontend
pnpm.cmd dev:shell
```

Abrir:

```text
http://localhost:5173
```

Validar manualmente:

- La app carga estilos globales.
- La navegacion se ve correctamente.
- El layout responde en mobile y desktop.
- No hay pantalla sin estilos.
- No hay errores en consola del navegador.

## Cierre de HU

Marcar la HU como completa solo si:

- `tailwindcss` esta instalado.
- `@tailwindcss/vite` esta instalado si se usa Tailwind v4.
- `vite.config.ts` registra Tailwind.
- `index.css` importa Tailwind.
- La app sigue compilando.
- El layout responde correctamente en mobile y desktop.
- `pnpm.cmd lint` pasa.
- `pnpm.cmd build` pasa.

## Riesgo residual

Esta HU no debe convertirse en rediseño visual completo. Si aparecen problemas grandes de UI, crear una HU separada para refactor visual o diseño responsive avanzado.
