# HU-0110 — Implementar el modelo visual del microfrontend Finanzas

## Objetivo

Adaptar el contenido principal de `preview.html` al apartado `/finanzas`, reutilizando el shell autenticado definido en HU-0109 y los colores establecidos en `docs/DesignSystem-V1.md`.

Esta HU debe incorporar solamente el contenido propio del dominio Finanzas. No debe copiar ni volver a implementar:

- Sidebar.
- Header o topbar.
- Busqueda global.
- Notificaciones.
- Perfil de usuario.
- Cambio de tema global.
- Cierre de sesion.

Esos elementos pertenecen al shell y deben envolver el microfrontend mediante el `Outlet` o mecanismo de composicion vigente.

## Historia de usuario

Como usuario autenticado
quiero visualizar el espacio de Finanzas con una estructura clara para ingresos, gastos y movimientos
para comprender el alcance del modulo y disponer de una base visual consistente antes de implementar sus operaciones reales.

## Fuente visual

Mockup proporcionado:

```text
C:\Users\alepi\Downloads\preview.html
```

La referencia se limita al contenido dentro de `<section class="content">`. La IA ejecutora no debe trasladar `.app`, `.sidebar`, `.topbar`, perfil, navegacion ni scripts globales.

## Criterios de aceptacion

- [ ] `/finanzas` se renderiza dentro del shell autenticado de HU-0109 sin duplicar sidebar ni header.
- [ ] La pagina contiene breadcrumb, encabezado, descripcion y accion principal `Nuevo movimiento`.
- [ ] Existe un aviso visible que identifica el modulo como pendiente de integracion funcional.
- [ ] Se muestran cuatro cards: `Ingresos`, `Gastos`, `Saldo neto` y `Movimientos`.
- [ ] La pagina incluye las secciones `Evolucion mensual`, `Categorias de gastos`, `Movimientos recientes` y `Proximos vencimientos`.
- [ ] Se incluye un tip financiero compacto al final del contenido.
- [ ] Los colores usan tokens y clases coherentes con el Design System de Finance Ready, no variables copiadas del HTML.
- [ ] Ingresos usan success/emerald, gastos usan expense/slate y no danger/rose salvo que exista un error o atraso real.
- [ ] Saldo neto usa teal y los datos auxiliares usan colores neutrales o info cuando corresponda.
- [ ] La vista funciona en claro y oscuro aunque el mockup original este diseñado principalmente en oscuro.
- [ ] El modal mantiene una superficie opaca, contraste suficiente y separacion clara respecto del overlay en temas claro y oscuro.
- [ ] Inputs, selects, options, placeholders, labels y botones del modal usan los tokens del tema activo y permanecen legibles en ambos modos.
- [ ] Los estados vacios no muestran `$0` como resultado financiero confirmado cuando no existen datos reales.
- [ ] Filtros, botones y acciones sin integracion no aparentan guardar, filtrar o navegar con exito.
- [ ] El contenido funciona en desktop, tablet y mobile sin scroll horizontal accidental.
- [ ] No se copia `<style>`, `<script>`, handlers inline ni manipulacion directa del DOM.
- [ ] No se agregan dependencias de graficos para representar placeholders.
- [ ] `pnpm.cmd lint` y `pnpm.cmd build` pasan.

## Decision de arquitectura

El repositorio contiene `frontend/apps/finanzas/package.json`, pero el paquete todavia no tiene scaffold ni mecanismo de composicion con el shell.

Antes de implementar, la IA ejecutora debe confirmar si HU-0109 u otro cambio ya establecio un contrato real de microfrontends.

- Si existe un mecanismo de composicion, el contenido debe vivir en `frontend/apps/finanzas/` y exportarse mediante ese contrato.
- Si no existe, la vista debe vivir temporalmente en un directorio de dominio como `frontend/apps/shell/src/finanzas/` y conectarse a `/finanzas` desde el shell.
- No se debe inventar Module Federation, iframes, un segundo router ni un segundo `ThemeProvider` dentro de esta HU.
- La ubicacion temporal debe quedar documentada como deuda arquitectonica, sin mezclar componentes de Finanzas con Dashboard.

## Decision de alcance

### Incluye

- Contenido visual del modulo Finanzas.
- Layout responsive de metricas y secciones.
- Estados vacios para graficos, categorias, movimientos y vencimientos.
- Adaptacion del modal de `Nuevo movimiento` como vista previa no persistente, solo si queda inequivocamente identificado como no disponible.
- Componentes presentacionales y tipos locales del dominio.
- Uso de componentes genericos existentes en `@finance-ready/ui-kit`.

### No incluye

- Sidebar o header propios.
- Registro real de movimientos.
- Persistencia del formulario.
- Integracion backend.
- Calculo de ingresos, gastos o saldo neto.
- Filtros funcionales por periodo.
- Graficos o distribucion real por categorias.
- Listado real de movimientos o vencimientos.
- Nuevas rutas fuera de `/finanzas`.
- Librerias externas de charts, iconos, formularios o modales.

## Modelo visual esperado

### Breadcrumb y encabezado

```text
Finanzas > Resumen

Finanzas
Registro de ingresos, gastos y movimientos personales.

[Nuevo movimiento]
```

Reglas:

- El breadcrumb debe integrarse con el espaciado del shell.
- `Nuevo movimiento` es la accion primaria teal.
- Mientras no exista persistencia, la accion debe indicar `Proximamente`, estar deshabilitada o abrir una vista previa que no permita confirmar un guardado falso.

### Aviso de estado

Mostrar un bloque info/teal que comunique:

```text
Este modulo sera implementado en una proxima iteracion.
Por ahora puedes revisar la estructura prevista para ingresos, gastos y movimientos.
```

No mostrar un toast de exito ni mensajes como `guardado visualmente`.

### Metricas

Grid previsto:

```text
Ingresos
Gastos
Saldo neto
Movimientos
```

Reglas:

- Cuatro columnas en desktop, dos en tablet y una en mobile.
- Usar `Sin datos` o `Pendiente de conectar` mientras no exista fuente real.
- No usar sparkline falsa como si representara una tendencia calculada.
- Si se conserva la zona de sparkline como placeholder, debe identificarse visualmente como no disponible.
- Ingresos: `--fr-income` / emerald.
- Gastos: `--fr-expense` / slate. Rose queda reservado para errores, atrasos o sobrepasos reales.
- Saldo neto: teal cuando sea neutral o favorable; el color futuro debe depender del valor real.
- Movimientos: neutral o info, sin introducir un azul distinto al sistema sin necesidad.

### Evolucion mensual

- Card amplia con titulo y ayuda contextual.
- Selector de periodo visible solo como disabled o informativo mientras no filtre datos reales.
- Estado vacio centrado: `Aqui veras la evolucion de tus finanzas`.
- No dibujar ejes, curvas o valores que puedan interpretarse como informacion calculada.
- No agregar una libreria de graficos hasta que exista una HU funcional con datos reales.

### Categorias de gastos

- Card complementaria con titulo y periodo.
- Estado vacio: `Aqui veras la distribucion de tus gastos`.
- El donut multicolor del mockup no debe mostrarse como distribucion real sin datos.
- Se permite un placeholder neutral accesible que no dependa solo del color.

### Movimientos recientes

- Card preparada para nombre, categoria, fecha, tipo, monto y moneda.
- En esta HU debe mostrar un estado vacio, no filas ficticias.
- `Ver todos` debe estar deshabilitado o marcado como proximo mientras no exista destino funcional.

### Proximos vencimientos

- Card preparada para obligacion, fecha, monto, moneda y estado.
- Mostrar estado vacio cuando no exista fuente real.
- Warning y danger solo se aplicaran a vencimientos o atrasos reales.
- `Ver todos` no debe navegar a una ruta inexistente.

### Tip financiero

- Card o notice compacto al final.
- Copy inicial permitido:

```text
Lleva un registro constante de tus movimientos para tomar mejores decisiones.
```

- No presentar recomendaciones personalizadas si no se basan en datos reales.
- La accion para mas tips debe estar oculta o identificada como proxima si no existe contenido adicional.

### Modal de nuevo movimiento

El mockup contiene un modal con tipo, monto, descripcion y categoria. En esta HU se permite implementarlo solo como preview del formulario futuro.

Condiciones:

- Debe anunciar claramente que aun no guarda informacion.
- No debe ejecutar `fakeSave`, mostrar exito ni alterar metricas.
- Debe poder cerrarse con boton, backdrop cuando sea apropiado y tecla `Escape`.
- Debe gestionar foco de entrada y devolverlo al trigger al cerrar.
- Los campos deben usar labels visibles y padding consistente.
- La superficie debe usar tokens `popover` o `card` opacos; no debe heredar transparencia del overlay.
- El overlay debe oscurecer el fondo sin reducir la opacidad del contenido del dialogo.
- Los `<option>` del selector nativo deben conservar fondo y texto legibles en claro y oscuro; validar el desplegable abierto, no solo el control cerrado.
- El monto no debe modelarse con `float` ni convertirse en un valor financiero dentro de esta HU.
- Si estas condiciones agregan complejidad innecesaria, preferir un boton disabled con texto `Proximamente`.

## Reglas de color y estilo

Usar `docs/DesignSystem-V1.md` y los tokens efectivos de `frontend/apps/shell/src/index.css`:

- Fondo: `background` / slate.
- Cards: `card` con borde `border`.
- Texto principal: `foreground`.
- Texto secundario: `muted-foreground`.
- Accion primaria: teal.
- Ingresos y success: emerald.
- Gastos ordinarios: slate, no rose.
- Warning: amber para compromisos proximos.
- Danger: rose solo para errores, atrasos o estados criticos.
- Info: usar el token informativo existente cuando corresponda.
- Bordes y radios moderados; sin glassmorphism ni gradientes decorativos pesados.
- Sombras minimas y consistentes con el shell.

El mockup usa gradientes, blur y colores hardcoded orientados a dark mode. Deben traducirse al sistema real, no copiarse literalmente.

## Paso 1 - Inspeccion inicial

Revisar:

```text
C:\Users\alepi\Downloads\preview.html
docs/planificacion/ep-02-finanzas-personales/hu-0109-modelo-visual-dashboard.md
docs/DesignSystem-V1.md
frontend/apps/shell/src/App.tsx
frontend/apps/shell/src/index.css
frontend/apps/finanzas/package.json
frontend/packages/ui-kit/src/
frontend/packages/shared-types/src/index.ts
```

Confirmar el estado de composicion y rutas:

```powershell
cd F:\Code\Finance-Ready
rg -n "finanzas|DomainPlaceholder|Outlet|ShellLayout" frontend/apps
rg -n "background|card|foreground|muted|primary|success|warning|destructive" frontend/apps/shell/src/index.css frontend/packages/ui-kit/src
```

## Paso 2 - Separar el contenido del shell

1. Identificar el contenedor proporcionado por HU-0109.
2. Implementar solamente el equivalente de `.content` del mockup.
3. No añadir `min-h-screen`, sidebar, topbar o `ThemeProvider` al componente de Finanzas.
4. Evitar padding duplicado entre shell y pagina de dominio.
5. Conectar el contenido a `/finanzas` sin crear un router anidado innecesario.

## Paso 3 - Implementar encabezado y estado del modulo

1. Crear breadcrumb, titulo, descripcion y accion principal.
2. Añadir el aviso de modulo pendiente.
3. Garantizar que la accion no simule persistencia.
4. Mantener copy breve y orientado a la tarea.

## Paso 4 - Implementar metricas y analisis vacios

1. Crear las cuatro cards responsive.
2. Crear las cards de evolucion y categorias.
3. Usar estados vacios honestos y accesibles.
4. No usar valores, tendencias, sparklines ni donuts que aparenten provenir de datos reales.

## Paso 5 - Implementar actividad y vencimientos

1. Crear cards para movimientos recientes y proximos vencimientos.
2. Preparar jerarquia visual para los datos futuros sin inventar filas.
3. Añadir el tip financiero.
4. Deshabilitar u ocultar acciones sin destino.

## Paso 6 - Evaluar el modal preview

1. Implementar el modal solo si cumple accesibilidad y comunica que no guarda.
2. Usar componentes del `ui-kit` cuando correspondan.
3. No conectar el formulario a estado financiero ni mostrar confirmacion de guardado.
4. Si no aporta valor verificable, dejar `Nuevo movimiento` como accion proxima.

## Paso 7 - Responsive y temas

1. Validar grids en cuatro, dos y una columna.
2. Colapsar las secciones dobles a una columna en mobile.
3. Verificar que titulos, selects, botones y estados vacios no se solapen.
4. Validar contraste y semantica tanto en light como dark.
5. Confirmar que el contenido no genera un segundo scroll horizontal dentro del shell.
6. Abrir el modal y desplegar cada selector en ambos temas para comprobar superficie, opciones, foco, placeholder y estados disabled.

## Validaciones tecnicas

```powershell
cd F:\Code\Finance-Ready\frontend
pnpm.cmd lint
pnpm.cmd build
```

Si se crea un scaffold real en `frontend/apps/finanzas/`, sus scripts `lint` y `build` deben dejar de ser placeholders y participar correctamente en estos comandos.

## Validacion manual

Abrir autenticado:

```text
http://localhost:5173/finanzas
```

Validar:

- El shell conserva una sola sidebar y un solo header.
- Desktop alrededor de `1440px`.
- Tablet alrededor de `900px`.
- Mobile en `375px`.
- Tema claro y oscuro.
- Breadcrumb, hero, aviso y accion primaria.
- Metricas en cuatro, dos y una columna.
- Estados vacios de evolucion, categorias, movimientos y vencimientos.
- Ausencia de `$0`, tendencias o graficos presentados como datos confirmados.
- Gastos ordinarios no representados como errores danger.
- Acciones no disponibles sin mensajes falsos de exito.
- Modal, foco y tecla `Escape` si se implementa el preview.
- Modal opaco y legible, incluido el listado abierto de opciones nativas, en temas claro y oscuro.
- Sin scroll horizontal, contenido cortado ni padding duplicado con el shell.

## Cierre de HU

- [ ] El contenido de Finanzas refleja el mockup sin duplicar shell.
- [ ] La paleta fue adaptada al Design System real.
- [ ] La vista funciona en claro, oscuro y mobile.
- [ ] Los estados sin datos son honestos y accesibles.
- [ ] No se simula persistencia ni calculos financieros.
- [ ] La ubicacion temporal o mecanismo real del microfrontend queda documentado.
- [ ] `pnpm.cmd lint` pasa o el fallo queda documentado.
- [ ] `pnpm.cmd build` pasa o el fallo queda documentado.
- [ ] La validacion manual fue completada o sus brechas quedaron documentadas.

## Riesgo residual

- `frontend/apps/finanzas/` no tiene actualmente scaffold ni composicion real con el shell.
- Las cards y estados vacios validan estructura visual, no reglas financieras.
- El formulario preview no sustituye la definicion de contratos, moneda, precision, categorias y persistencia.
- Evolucion, categorias, movimientos y vencimientos requieren HUs funcionales y fuentes de datos reales.
