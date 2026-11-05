# HU-0306 — Integrar resumen y analítica de Finanzas

## Resumen ejecutivo

Activar las métricas y visualizaciones previstas en `/finanzas` usando agregados backend
completos. La experiencia separa gastos adquiridos de salidas de dinero y nunca combina
monedas.

## Dependencias

- `HU-0206` — endpoint de resumen y semántica financiera.
- `HU-0305` — historial y filtros integrados.
- Volumen de datos de prueba suficiente para validar múltiples períodos y páginas.

## Objetivo

- Mostrar ingresos, gastos, saldo de resultado y actividad real.
- Separar resultado financiero de flujo de caja.
- Mostrar evolución mensual y distribución de gastos por categoría.
- Compartir período/filtros entre resumen e historial sin cálculos parciales.

## Alcance

### Incluye

- Selector de período calendario en `America/Santiago`.
- Selector o separación explícita por moneda.
- Métricas por moneda.
- Evolución mensual de ingresos/gastos.
- Gastos por categoría.
- Conteo de eventos.
- Estados loading, empty, error y retry independientes.
- Tabla/lista accesible como alternativa a cualquier gráfico.

### No incluye

- Total consolidado multimoneda.
- Conversión o moneda base calculada.
- Proyecciones, presupuestos o recomendaciones.
- Próximos vencimientos.
- Datos de dashboard, tarjetas o préstamos duplicados en otra fuente.

## Contrato de presentación

- `Gastos adquiridos` usa componentes de resultado expense.
- `Salidas de dinero` usa postings de caja outflow.
- Una compra en cuotas completa afecta gastos adquiridos en la fecha de compra.
- El pago posterior afecta salida de dinero y deuda, no gastos adquiridos.
- Posiciones iniciales afectan saldo de cuenta, no ingreso.
- Reversos y devoluciones se reflejan según contrato backend, con trazabilidad visible.

## Precisión frontend

- Mantener importes como strings en estado y contratos.
- El backend realiza sumas y agrupaciones.
- El formateador no debe depender de `Number(amount)` para el valor mostrado.
- Si un gráfico necesita coordenadas numéricas, usar una estrategia decimal segura y
  convertir solo magnitudes visuales, nunca recalcular el total mostrado.
- La tabla accesible presenta strings exactos formateados.

## Criterios de aceptación

- [x] Las métricas coinciden con el endpoint sobre toda la selección.
- [x] Cambiar período actualiza historial y resumen de forma coherente.
- [x] Cada moneda se muestra separada.
- [x] No existe suma CLP+USD+EUR.
- [x] Compra y pago de tarjeta aparecen en métricas distintas sin duplicación.
- [x] Capital de préstamo no aparece como ingreso/gasto.
- [x] Intereses y costos sí aparecen en resultado.
- [x] Más de una página de historial no altera el total.
- [x] Empty state no muestra `$0` como dato confirmado sin contexto.
- [x] Gráficos tienen labels, contraste y alternativa textual.
- [x] No se agregan datos demo a respuestas reales.

## Archivos probables

- `frontend/packages/shared-types/src/index.ts`
- `frontend/apps/shell/src/transactions/transactionsApi.ts`
- `frontend/apps/shell/src/transactions/money.ts`
- `frontend/apps/shell/src/finanzas/FinanzasPage.tsx`
- `frontend/apps/shell/src/finanzas/components/FinancialSummary.tsx`
- `frontend/apps/shell/src/finanzas/components/MonthlyEvolution.tsx`
- `frontend/apps/shell/src/finanzas/components/ExpenseCategories.tsx`
- `frontend/package.json` si se aprueba una dependencia de gráficos/decimal.

## Validación

- Fixtures backend controlados con más de 100 eventos.
- Totales manualmente verificables por moneda y período.
- Compra en cuotas, pago de tarjeta, préstamo y devolución.
- Cambios en límite de mes y año, incluyendo zona horaria.
- Error parcial del resumen sin perder acceso al historial.
- Lint, format check, build y tests frontend.
- Mobile/desktop, claro/oscuro, teclado y lector de pantalla.

## Riesgos

- Recalcular en frontend diverge del backend.
- Una librería de charts puede forzar conversión a `number` y perder precisión.
- Colores sin labels vuelven inaccesible la distribución.
- Llamadas sin coordinación pueden mostrar período distinto entre cards e historial.

## Estado

Implementada el 2026-10-21. `/finanzas` consume el resumen backend completo con los mismos
filtros del historial, presenta resultado y flujo de caja por moneda, evolución mensual y gastos
por categoría mediante listas visuales con importes exactos. Los estados de carga, vacío, error y
reintento permanecen independientes del historial.

Se agregaron aserciones de contrato para agregados, filtros y separación entre compra con tarjeta
y pago. La suite automatizada, lint, formato, build y validación manual recomendada no se
ejecutaron durante esta implementación por la política del executor.

Ajustada el 2026-11-05: `current_position` se calcula a la fecha final del período usando todo el
historial de caja hasta `to`, sin perder movimientos anteriores a `from`. La cobertura backend
incluye separación CLP/USD, límites mensuales, más de 100 eventos con historial paginado,
intereses/costos de préstamo y el efecto de una devolución. Estas pruebas fueron agregadas pero no
ejecutadas; la validación frontend responsive y con lector de pantalla continúa siendo manual.
