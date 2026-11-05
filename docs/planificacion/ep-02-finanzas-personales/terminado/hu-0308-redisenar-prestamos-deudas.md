# HU-0308 — Rediseñar e integrar Préstamos y deudas

## Resumen y problema

La ruta autenticada `/prestamos-deudas` ya permite crear obligaciones, revisar calendarios,
activar y desembolsar, registrar pagos, simular prepagos, cancelar y archivar. Sin embargo, su
vista inicial prioriza conteos y acciones técnicas; no permite entender de un vistazo cuánto
capital queda por pagar o cobrar, cuál es la próxima cuota ni el avance de cada obligación.

Esta HU rediseña la experiencia usando como referencia el prototipo entregado, sin copiar su
JavaScript demostrativo ni trasladar cálculos financieros al navegador.

## Fuente visual

Prototipo inspeccionado:

```text
C:\Users\alepi\Downloads\Préstamos y deudas.html
SHA-256: 68C1BF3988CD8912118E005C70CE32D02F0DEEF8CBF43BCBBD91E93482F02329
```

La HU contiene el comportamiento canónico. La ruta local del prototipo es solo evidencia de
diseño y no puede ser una dependencia de build o runtime.

Se toman del prototipo:

- encabezado compacto con acción principal;
- tabs `Resumen`, `Yo debo` y `Me deben`;
- métricas de capital pendiente y próxima cuota;
- filas escaneables con contraparte, avance, próxima fecha y saldo;
- estados vacíos específicos por tab;
- formulario organizado por secciones y resumen lateral en desktop.

No se toman del prototipo:

- datos, nombres o montos demostrativos;
- cálculo de cuotas con `Number`, `parseFloat` o fórmulas JavaScript;
- colores hardcoded o una paleta paralela;
- manipulación directa del DOM y handlers inline;
- suma implícita de monedas;
- rojo aplicado a toda deuda aunque no esté vencida.

## Historia de usuario

Como usuario autenticado
quiero ver mis deudas y préstamos otorgados con saldos, próximas cuotas y avance claramente
diferenciados
para entender mis compromisos y cuentas por cobrar antes de registrar o revisar una operación.

## Objetivo

- Hacer que el resumen inicial responda cuánto capital está pendiente por pagar y cobrar, separado
  por moneda.
- Mostrar la próxima cuota real y el progreso de cada obligación sin descargar calendarios completos
  por cada fila.
- Reorganizar la creación en pasos visuales simples, manteniendo el preview y la activación reales.
- Conservar sin regresiones detalle, pagos, prepagos, cancelación, archivado e idempotencia.
- Corregir las brechas de confirmación, calendario de prepago, fechas, escala monetaria y
  accesibilidad detectadas en la UI vigente.

## Dependencias

- `HU-0112` — antecedente visual histórico; no se modifica.
- `HU-0205` — obligaciones, cuotas y amortización.
- `HU-0206` — desembolsos, pagos, prepagos e idempotencia.
- `HU-0304` — integración funcional vigente de `/prestamos-deudas`.
- `docs/financial-contract.md` y `docs/DesignSystem-V1.md`.

## Alcance

### Incluye

- Rediseño de la vista inicial, tabs, métricas, lista y estados vacíos.
- Rediseño responsive del formulario de creación/edición y su preview backend.
- Un resumen mínimo de próxima cuota y progreso en el contrato de listado.
- Preservación de todos los flujos persistentes existentes.
- Calendario recalculado visible antes de confirmar un prepago.
- Confirmación accesible antes de cancelar una obligación o borrador.
- Validación frontend de escala monetaria coherente con CLP, USD y EUR.
- Fechas predeterminadas correctas en fin de mes.
- Semántica accesible de tabs, campos obligatorios, errores, estados y progreso.

### No incluye

- Nuevos métodos de amortización, tasas variables o penalidades estimadas.
- Conversión de monedas ni un total consolidado multimoneda.
- Procesamiento de pagos, cobranza, recordatorios o notificaciones.
- Nuevas categorías, cuentas, instituciones o gestión de contrapartes.
- Edición destructiva de pagos confirmados.
- Un dashboard analítico general o gráficos nuevos.
- Dependencias de UI, formularios, fechas o dinero adicionales.
- Refactor general de `LoansWorkspace` fuera de lo necesario para el rediseño.

## Decisiones funcionales y financieras

### Métricas

- `Yo debo` muestra capital pendiente de obligaciones `borrowed` activas y no archivadas.
- `Me deben` muestra capital pendiente de obligaciones `lent` activas y no archivadas.
- Los importes se agrupan por moneda; nunca se suman CLP, USD y EUR entre sí.
- Las etiquetas deben decir `Capital pendiente por pagar` y `Capital pendiente por cobrar` para no
  confundir principal con intereses y costos futuros.
- `Próxima cuota` muestra obligación, dirección, fecha, importe restante y moneda. El copy distingue
  `por pagar` de `por cobrar`.
- Borradores, pagadas, canceladas y archivadas no participan en saldos ni próxima cuota.
- `Me deben` no se presenta como ingreso ni dinero disponible hasta confirmar un pago.

### Progreso por obligación

- La fila muestra texto como `3 de 12 cuotas pagadas`; la barra no es la única señal.
- Una cuota parcialmente pagada no cuenta como pagada.
- La próxima cuota es la primera cuota no pagada ni cancelada, ordenada por fecha y secuencia.
- Su importe restante se calcula en backend como total exigible menos pagos confirmados.
- Mora y estados continúan derivados por backend con la zona horaria financiera del usuario.

### Dinero y fechas

- API y tipos compartidos mantienen decimal strings y moneda explícita.
- El frontend solo formatea al renderizar; no usa `Number` para sumar importes contractuales.
- CLP admite 0 decimales; USD/EUR, como máximo 2.
- La fecha predeterminada de primera cuota avanza un mes y limita el día al último disponible del
  mes destino; no puede saltarse febrero u otro mes corto.
- `due_on`, `started_on` y `occurred_on` conservan semánticas diferentes.

## Contrato cross-layer mínimo

Extender de forma aditiva `LoanResponse` y `LoanObligation` con:

```text
paid_installment_count: integer
next_installment: {
  id: integer
  sequence: integer
  due_on: date ISO
  remaining_amount: decimal string
  status: scheduled | partially_paid | overdue
} | null
```

Reglas:

- `paid_installment_count` cuenta únicamente cuotas `paid`.
- `next_installment` es `null` para borradores, pagadas, canceladas, archivadas o sin cuotas
  pendientes.
- `remaining_amount` conserva la moneda de la obligación y nunca es negativo.
- Listar obligaciones no genera una petición HTTP adicional por obligación.
- Ownership forma parte de todas las consultas y un recurso ajeno continúa respondiendo `404`.
- La ampliación no cambia cursores, filtros ni campos existentes.
- Si la consulta agregada requiere cambios de índices, se documenta migración; no se agrega una
  migración preventiva sin evidencia.

## Experiencia objetivo

### Encabezado y tabs

- Mantener título y descripción dentro del shell, sin duplicar sidebar o topbar.
- `+ Agregar` conserva la elección explícita entre `Nueva deuda` y `Nuevo préstamo`.
- Tabs: `Resumen`, `Yo debo`, `Me deben`.
- La tab activa es distinguible visualmente y mediante `aria-selected`; soporta flechas, Home y End,
  o se implementa como botones agrupados sin declarar un patrón ARIA incompleto.

### Resumen

- Tres bloques: capital por pagar, capital por cobrar y próxima cuota.
- Si hay más de una moneda, cada bloque muestra una línea por moneda o un estado explícito que evite
  un total falso.
- Los estados loading, empty, error y success no desplazan ni duplican el shell.
- El resumen desaparece fuera de la tab `Resumen`.

### Lista

Cada obligación muestra:

- nombre y contraparte con rol explícito;
- `Yo debo` o `Me deben`;
- estado textual;
- cuotas pagadas y total de cuotas;
- barra de progreso accesible;
- próxima cuota con fecha, importe y moneda cuando exista;
- capital pendiente con copy `por pagar` o `por cobrar`;
- acceso al detalle, y edición separada para borradores.

La fila completa puede ser interactiva solo si conserva una acción con nombre accesible y funciona
con teclado. En mobile se convierte en card vertical sin scroll horizontal global.

### Estados vacíos

- `Resumen`: invita a registrar la primera obligación.
- `Yo debo`: explica que todavía no existen deudas activas.
- `Me deben`: explica que todavía no existen préstamos otorgados activos.
- La acción vacía abre el formulario con la dirección correspondiente.
- No se incluyen controles de demo en producción.

### Formulario y preview

- Desktop: formulario principal y panel lateral sticky; mobile: una sola columna y panel debajo.
- Secciones: tipo, detalles/contraparte, monto y cuotas, fechas, opciones adicionales.
- El panel lateral no calcula cuotas localmente. Antes del preview muestra una guía neutral; después
  de `preview-schedule`, muestra únicamente el calendario devuelto por backend.
- Cambiar un campo estructural invalida el preview anterior.
- La activación sigue requiriendo preview vigente, cuenta de la misma moneda y confirmación explícita.
- Si activación o desembolso se reintentan, se conserva la misma clave idempotente mientras el
  payload no cambie.

### Detalle, pagos y prepagos

- El rediseño no elimina acciones ni datos actuales del detalle.
- Pago y prepago mantienen desglose explícito de capital, interés, seguro, comisión y otros costos.
- Un prepago debe renderizar `result.installments` completo antes de habilitar su confirmación.
- Cancelar muestra una confirmación accesible que explica el efecto sobre la obligación y las cuotas.
- Archivar y restaurar conservan historial y soft delete.

## Criterios de aceptación

- [ ] La página coincide con la jerarquía del prototipo sin copiar su CSS, JavaScript ni datos demo.
- [ ] Resumen, `Yo debo` y `Me deben` muestran datos persistidos y estados honestos.
- [ ] Capital por pagar y cobrar se separa por dirección y moneda.
- [ ] No se suman monedas ni se presenta capital pendiente como costo total del crédito.
- [ ] La próxima cuota proviene del backend e incluye dirección, obligación, fecha, importe y moneda.
- [ ] Cada fila muestra progreso textual y visual basado en estados de cuotas persistidos.
- [ ] El listado obtiene los resúmenes sin una petición HTTP por obligación.
- [ ] Borradores, pagadas, canceladas y archivadas no contaminan métricas activas.
- [ ] Estados vacíos específicos abren el formulario en la dirección correcta.
- [ ] El formulario queda organizado por secciones y el preview lateral usa respuesta backend.
- [ ] Modificar términos invalida el preview antes de activar.
- [ ] El calendario completo del prepago se muestra antes de confirmar.
- [ ] Cancelar obligación o borrador requiere confirmación accesible.
- [ ] CLP rechaza fracciones y USD/EUR rechazan más de dos decimales antes del request.
- [ ] La primera cuota predeterminada no salta meses en días 29, 30 o 31.
- [ ] Campos obligatorios y errores exponen `required`, `aria-required`, `aria-invalid` y descripción.
- [ ] Pagado usa success, activo/pendiente usa warning y atrasado usa danger; el color no es la única
      señal.
- [ ] Desktop, tablet y mobile no presentan scroll horizontal global; el CTA principal permanece
      completamente visible.
- [ ] Claro, oscuro y system usan tokens existentes del shell.
- [ ] Loading, error, retry, success y sesiones expiradas siguen funcionando.
- [ ] Pagos, prepagos, desembolso, archivado, restauración e idempotencia no presentan regresiones.
- [ ] Recursos ajenos no se revelan y ownership continúa probado.

## Archivos y módulos probables

- `Backend/app/modules/loans/schemas.py`
- `Backend/app/modules/loans/service.py`
- `Backend/tests/test_loans.py`
- `frontend/packages/shared-types/src/index.ts`
- `frontend/apps/shell/src/loans/loansApi.ts`
- `frontend/apps/shell/src/loans/LoansWorkspace.tsx`
- `frontend/apps/shell/src/prestamos-deudas/PrestamosDeudasPage.tsx` solo si necesita composición.
- `frontend/packages/ui-kit/` únicamente si un componente ya generalizado evita duplicación real.

No se prevén cambios en modelos persistidos, migraciones, rutas globales ni configuración Tailwind.

## Plan ejecutable

1. Agregar el resumen de progreso/próxima cuota al response backend y a los tipos compartidos.
2. Cubrir derivación, monedas, partial payments, ausencia de próxima cuota y ownership en backend.
3. Reemplazar métricas de conteo por métricas financieras agrupadas por moneda.
4. Rediseñar filas y estados vacíos manteniendo filtros y detalle actuales.
5. Reorganizar el formulario y mover el preview backend al panel lateral responsive.
6. Aplicar las correcciones de prepago, confirmación, escala, fecha y accesibilidad.
7. Validar regresiones de todos los flujos reales y de los estados visuales.

## Migración y rollback

- El contrato es aditivo; consumidores existentes pueden ignorar los campos nuevos.
- No debe existir migración de datos salvo que una consulta real demuestre la necesidad de un índice.
- Rollback frontend: restaurar la composición anterior conservando el contrato aditivo.
- Rollback backend: solo retirar campos después de confirmar que ningún consumidor los utiliza.
- No reescribir ni borrar obligaciones, cuotas, pagos o eventos existentes.

## Validación automatizada

Backend:

```powershell
Set-Location Backend
uv run ruff check .
uv run pytest tests/test_loans.py tests/test_financial_ledger.py
uv run alembic heads
```

Frontend:

```powershell
Set-Location frontend
pnpm.cmd lint
pnpm.cmd format:check
pnpm.cmd build
```

No se agrega una librería de tests frontend solo para esta HU. Si ya existe una red de pruebas al
implementarla, cubrir resumen, tabs y formulario con ella.

## Validación manual

- Usuario sin obligaciones; solo deudas; solo préstamos otorgados; ambas direcciones.
- CLP, USD y EUR por separado y combinadas, sin total multimoneda.
- Borrador, activa al día, parcialmente pagada, atrasada, pagada, cancelada y archivada.
- Próxima cuota con pago parcial y obligación sin cuotas pendientes.
- Creación sin interés y cuota fija, preview, activación y reintento de desembolso.
- Pago parcial/completo y ambas estrategias de prepago, viendo el nuevo calendario antes de confirmar.
- Cancelación con confirmar, cancelar y Escape.
- Fechas de inicio 28, 29, 30 y 31, incluyendo febrero bisiesto.
- Teclado, foco, lector de pantalla y zoom de 200 %.
- Claro, oscuro y system en 1440 px, 900 px, 390 px y 320 px.
- Sin CTA cortado, scroll horizontal global ni pérdida de acciones de detalle.
- Verificación directa de que las métricas coinciden con cuotas, postings y saldos persistidos.

## Riesgos

- Sumar decimal strings mediante `Number` produce saldos incorrectos.
- Tratar cuentas por cobrar como ingreso disponible engaña al usuario.
- Mostrar capital como deuda total oculta intereses y costos futuros.
- Resolver progreso descargando todos los calendarios genera un N+1 de red y degrada la pantalla.
- Una query agregada sin ownership puede exponer datos cross-user.
- Copiar la fórmula del prototipo diverge del backend y rompe redondeo/fin de mes.
- Rediseñar solo la lista puede ocultar o romper pagos, prepagos y recuperación de desembolso.
- Copiar colores del prototipo puede usar danger para deuda vigente y contradecir el Design System.

## Estado

Implementada el 2026-11-05. El listado incorpora progreso y próxima cuota derivados por backend sin
una petición HTTP por obligación; el resumen separa capital por dirección y moneda; el formulario,
preview, prepago y cancelación mantienen los flujos persistentes y las reglas monetarias.

La suite automatizada, lint, formato, build y validación manual recomendada no se ejecutaron durante
esta implementación por la política del executor.
