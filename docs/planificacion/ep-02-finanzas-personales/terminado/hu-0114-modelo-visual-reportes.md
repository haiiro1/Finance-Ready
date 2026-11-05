# HU-0114 — Implementar el modelo visual del microfrontend Reportes

## Objetivo

Adaptar los elementos útiles de `preview (4).html` a `/reportes`, simplificando su arquitectura de información y evitando que métricas, gráficos o proyecciones demostrativas se interpreten como resultados financieros reales.

El módulo debe concentrarse en tres tareas del usuario:

- Comprender su situación financiera resumida.
- Comparar períodos y dominios equivalentes.
- Evaluar escenarios futuros con supuestos explícitos.

## Historia de usuario

Como usuario autenticado
quiero consultar reportes claros sobre compromisos, recurrencias, riesgos y proyecciones
para comprender mi situación financiera dentro de períodos, monedas y supuestos definidos.

## Fuente visual

```text
C:\Users\alepi\Downloads\preview (4).html
```

El mockup es una referencia visual. Solo se debe tomar el contenido propio del dominio Reportes.

No trasladar:

```text
.app
aside
.topbar
.search
.profile
.account
scripts globales de navegacion o tema
```

## Criterios de aceptación

- [ ] `/reportes` se renderiza dentro del shell existente sin duplicar sidebar, header, perfil, búsqueda ni tema.
- [ ] La página incluye encabezado y una barra global de filtros.
- [ ] Existen únicamente las tabs `Resumen`, `Comparaciones` y `Proyecciones`.
- [ ] Los filtros no se implementan como una tab independiente.
- [ ] Las métricas forman parte del Resumen y no de una tab separada.
- [ ] Los estados sin datos aparecen dentro de la sección correspondiente y no en una tab llamada `Gráficos vacíos`.
- [ ] Resumen contiene compromisos próximos, gasto recurrente, obligaciones vencidas y balance proyectado.
- [ ] Comparaciones diferencia períodos, dominios, monedas y denominadores.
- [ ] Proyecciones diferencia datos observados, supuestos y escenarios futuros.
- [ ] Toda métrica indica período, moneda, fuente y fecha de corte cuando corresponda.
- [ ] Los datos demo se identifican visiblemente y no se presentan como información real.
- [ ] No se agregan montos de monedas distintas sin conversión documentada.
- [ ] Exportar y guardar vista permanecen deshabilitados o marcados como `Próximamente`.
- [ ] No se agregan librerías de gráficos para representar placeholders.
- [ ] Gráficos, barras y tendencias cuentan con equivalentes textuales accesibles.
- [ ] La vista funciona en claro, oscuro, desktop, tablet y mobile.
- [ ] `pnpm.cmd lint` y `pnpm.cmd build` pasan.

## Decisión de arquitectura

- Usar `frontend/apps/reportes/` si ya existe composición real.
- Si no existe, usar temporalmente `frontend/apps/shell/src/reportes/` y documentar la deuda.
- Conectar únicamente a `/reportes`.
- No duplicar router, shell, `ThemeProvider` o configuración global.
- Los componentes de visualización permanecen en Reportes hasta demostrar reutilización real.
- Los contratos compartidos futuros pertenecen a `frontend/packages/shared-types`.
- Los cálculos financieros no deben implementarse dentro de componentes React presentacionales.

## Nota obligatoria sobre Tailwind y temas

Reutilizar la configuración del shell:

```css
@import 'tailwindcss';
@config '../tailwind.config.js';
@source '../../../packages/ui-kit/src';
@variant dark (&:where(.dark, .dark *));
```

- No duplicar estas directivas ni las variables `:root` y `.dark`.
- No copiar colores, gradientes o SVG hardcodeados del mockup.
- Usar `background`, `card`, `popover`, `foreground`, `muted`, `primary`, `warning`, `destructive` y el color semántico de forecast.
- Indigo identifica proyección, no certeza.
- Validar selects, options y date pickers en ambos temas.
- Modales, dropdowns y popovers deben usar superficies opacas.
- Si se modifica `index.css`, ejecutar regresión visual en autenticación y dominios ya implementados.

## Decisión de alcance

### Incluye

- Encabezado del dominio.
- Barra global de filtros.
- Tabs `Resumen`, `Comparaciones` y `Proyecciones`.
- Métricas financieras visuales.
- Evolución de compromisos.
- Resumen ejecutivo.
- Comparación por dominio y período.
- Escenarios proyectados.
- Estados vacíos por sección.
- Fixtures tipados cuando sean necesarios para validar composición.

### No incluye

- Sidebar o header propios.
- Tab `Filtros`.
- Tab `Métricas`.
- Tab `Gráficos vacíos`.
- Reportes recientes o guardados.
- Agregaciones financieras reales.
- API o persistencia.
- Exportación.
- Guardar vistas.
- Conversión de moneda.
- Forecast estadístico.
- Librerías externas de charts.
- Descarga de archivos.

## Elementos del mockup que deben excluirse

- Toast `Reporte exportado`.
- Confirmación `Reporte guardado`.
- Confirmación falsa `Filtros aplicados`.
- Botón `Conectar datos` sin flujo real.
- Botón `Mantener placeholder`.
- Tabla `Reportes recientes` mientras no exista persistencia.
- Líneas, barras, porcentajes o valores presentados como datos reales sin fuente.
- Recomendaciones como `Ahorro posible` o `Riesgo de atraso` sin reglas definidas.

## Modelo visual esperado

### Encabezado

```text
Próximo módulo
Reportes
Análisis de compromisos, costos financieros, comparaciones y proyecciones.

[Exportar] [Guardar vista]
```

- `Exportar` y `Guardar vista` deben permanecer deshabilitados o marcados como `Próximamente`.
- No mostrar confirmaciones de éxito.

### Filtros globales

Filtros previstos:

```text
Período
Dominio
Moneda
Estado
Comparar con
```

Reglas:

- Los filtros permanecen visibles sobre el contenido de las tres tabs.
- Usar estado React; no manipular el DOM.
- Si no existe consulta real, deben estar disabled o identificados como preview.
- `Período personalizado` requiere fecha inicial y final explícitas.
- `Estado` aplica solamente a datos que posean ese estado.
- `Comparar con` requiere períodos equivalentes.
- No mostrar `Aplicado` si no se recalculó información.

### Tabs

```text
Resumen
Comparaciones
Proyecciones
```

Implementar con `role="tablist"`, `aria-selected`, paneles asociados, teclado y overflow local en mobile.

## Resumen

### Métricas

```text
Compromisos próximos
Gasto recurrente
Obligaciones vencidas
Balance proyectado
```

Reglas:

- Cuatro columnas en desktop, dos en tablet y una en mobile.
- Sin datos, mostrar `Sin datos suficientes`.
- `Compromisos próximos` indica horizonte temporal.
- `Gasto recurrente` indica período y componentes incluidos.
- `Obligaciones vencidas` solo incluye saldos pendientes con fecha vencida.
- `Balance proyectado` se etiqueta como estimación y muestra horizonte.
- Gastos ordinarios no usan danger; danger queda reservado para atrasos o riesgo crítico.

### Evolución de compromisos

- Preparar contenedor para evolución mensual.
- Diferenciar línea observada y proyectada mediante estilo y texto.
- Sin datos reales, usar estado vacío; no dibujar curvas ficticias.
- Ejes futuros deben incluir unidad, moneda y período.
- El gráfico debe tener resumen textual accesible.

### Resumen ejecutivo

Bloques potenciales:

```text
Mayor presión de caja
Oportunidad de reducción
Riesgo de atraso
Horizonte proyectado
```

- Solo mostrar resultados reales cuando existan reglas y fuentes.
- Mientras tanto, presentar estructura vacía o contenido demo claramente etiquetado.
- `Oportunidad de reducción` no equivale a ahorro confirmado.
- `Riesgo de atraso` debe explicar los factores utilizados.

## Comparaciones

Comparaciones previstas:

```text
Deudas
Suscripciones
Tarjetas
Capacidad disponible
```

Cada comparación debe incluir:

- Período actual.
- Período base.
- Monto actual y anterior.
- Moneda.
- Variación absoluta.
- Variación porcentual.
- Denominador y fuente.

Reglas:

- No comparar períodos de distinta duración sin normalización explícita.
- No mezclar saldos de cuentas con deudas como si fueran la misma magnitud.
- No usar rojo únicamente porque un valor aumentó; el significado depende de la métrica.
- Las barras no pueden ser la única forma de comunicar el resultado.

## Proyecciones

Horizontes previstos:

```text
30 días
60 días
90 días
```

Escenarios potenciales:

```text
Escenario actual
Reducción de recurrencias
Pago anticipado de deuda
```

Cada escenario debe indicar:

- Fecha de cálculo.
- Horizonte.
- Moneda.
- Saldo inicial.
- Obligaciones consideradas.
- Ingresos considerados.
- Supuestos.
- Resultado estimado.

Reglas:

- Histórico observado y proyección deben verse inequívocamente distintos.
- Indigo identifica forecast, no certeza.
- No presentar ahorro proyectado como saldo disponible actual.
- No afirmar que pagar anticipadamente mejora el flujo sin considerar costo, interés, comisión y liquidez.
- Sin motor de proyección, mostrar estado vacío y explicar qué datos faltan.

## Estados vacíos

Usar estados vacíos dentro de Resumen, Comparaciones o Proyecciones:

```text
Aún no hay datos suficientes
Registra movimientos y obligaciones para construir este análisis.
```

- No crear una tab exclusiva de placeholders.
- No mostrar skeleton permanente cuando no existe carga real.
- Las acciones deben dirigir a rutas existentes o permanecer disabled.

## Invariantes financieras

- Todo importe conserva moneda y precisión decimal.
- Nunca usar `float` para dinero.
- Un total solo agrega valores compatibles bajo la misma moneda o conversión documentada.
- Los rangos tienen límites inclusivos o exclusivos definidos.
- Datos observados, compromisos futuros y proyecciones permanecen separados.
- Todo porcentaje declara su denominador.
- El redondeo se realiza bajo reglas financieras, no por componente visual.
- `paid`, `pending` y `overdue` no se solapan sin jerarquía explícita.
- Una obligación pagada no aparece como vencida.
- Préstamos otorgados no se contabilizan como deuda propia.
- Proyecciones siempre muestran fecha de cálculo, horizonte y supuestos.

## Datos demo

Si se necesitan fixtures:

- Centralizarlos en `reportsDemoData.ts`.
- Usar tipos explícitos; no usar `any`.
- Separar monto y moneda.
- Incluir período y fecha de corte.
- Marcar valores observados, calculados y proyectados con tipos diferentes.
- No copiar nombres, cuentas, montos o datos personales del mockup.
- Mostrar un banner demo visible.
- Evitar cálculos dentro de JSX.

## Paso 1 - Inspección inicial

```text
C:\Users\alepi\Downloads\preview (4).html
docs/planificacion/ep-02-finanzas-personales/hu-0109-modelo-visual-dashboard.md
docs/planificacion/ep-02-finanzas-personales/hu-0110-modelo-visual-finanzas.md
HU-0111 — documento histórico no disponible en el repositorio
docs/planificacion/ep-02-finanzas-personales/hu-0112-modelo-visual-prestamos-deudas.md
docs/planificacion/ep-02-finanzas-personales/hu-0113-modelo-visual-suscripciones.md
docs/DesignSystem-V1.md
frontend/apps/shell/src/App.tsx
frontend/apps/shell/src/index.css
frontend/apps/shell/tailwind.config.js
frontend/apps/reportes/package.json
frontend/packages/ui-kit/src/
frontend/packages/shared-types/src/index.ts
```

```powershell
cd F:\Code\Finance-Ready
rg -n "reportes|DomainPlaceholder|Outlet|ShellLayout" frontend/apps
rg -n "@config|@source|@variant|forecast|popover" frontend/apps/shell/src/index.css frontend/apps/shell/tailwind.config.js
```

## Paso 2 - Implementación

1. Separar contenido del shell y conectar `/reportes`.
2. Crear encabezado y filtros globales.
3. Crear tres tabs accesibles.
4. Crear métricas y Resumen.
5. Crear Comparaciones con equivalentes textuales.
6. Crear Proyecciones con supuestos explícitos.
7. Crear estados vacíos por sección.
8. Aplicar tokens y responsive sin librerías de charts.

## Validaciones técnicas

```powershell
cd F:\Code\Finance-Ready\frontend
pnpm.cmd lint
pnpm.cmd build
```

Si se crea scaffold real en `frontend/apps/reportes/`, sus scripts deben dejar de ser placeholders.

## Validación manual

Validar `/reportes` autenticado en `1440px`, `900px` y `375px`, claro y oscuro.

Revisar:

- Una sola sidebar y header.
- Filtros globales en las tres tabs.
- Tabs por mouse y teclado.
- Métricas en cuatro, dos y una columna.
- Estados vacíos dentro de cada sección.
- Diferencia visual y textual entre observado y proyectado.
- Período, moneda, fuente y fecha de corte.
- Comparaciones con denominador explícito.
- Proyecciones con horizonte y supuestos.
- Selects, options y date pickers en ambos temas.
- Acciones Exportar y Guardar vista sin éxito falso.
- Ausencia de scroll horizontal global.
- Regresión visual en dominios anteriores si cambia CSS global.

## Cierre de HU

- [ ] El contenido útil del mockup fue adaptado sin duplicar el shell.
- [ ] Solo existen las tabs Resumen, Comparaciones y Proyecciones.
- [ ] Filtros y métricas están ubicados correctamente.
- [ ] Estados vacíos reemplazan gráficos ficticios.
- [ ] Observado, comparado y proyectado son inequívocos.
- [ ] Moneda, período, fecha de corte y supuestos son explícitos.
- [ ] No se simulan filtros, exportación, guardado o cálculos.
- [ ] Se reutilizó Tailwind y el tema existente.
- [ ] Validaciones completadas o documentadas.

## Riesgo residual

- Agregaciones, conversiones, rangos, redondeo y proyecciones requieren reglas backend y contratos compartidos.
- Un reporte visual no valida la exactitud de sus cálculos.
- Recomendaciones financieras y escenarios requieren explicar supuestos y limitaciones.
- Exportación y vistas guardadas necesitan persistencia, autorización y manejo seguro de datos.
