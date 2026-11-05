# Plan transversal — Modelo financiero y trazabilidad

## Propósito

Definir la semántica común que deben respetar cuentas, tarjetas, préstamos, movimientos y
resúmenes. Este documento evita que cada módulo interprete de forma distinta una compra, un
pago o un saldo.

## Separaciones obligatorias

### Resultado financiero

Responde qué se ganó o consumió:

- ingreso;
- gasto de compra o consumo;
- interés, seguro, comisión o costo financiero;
- devolución o reverso relacionado con un hecho original.

Solo estos componentes usan categorías de ingreso o gasto.

### Flujo de caja

Responde dónde aumentó o disminuyó dinero disponible:

- cuenta bancaria;
- efectivo;
- saldo prepago;
- transferencia entre cuentas;
- pago de tarjeta o préstamo.

Un flujo no es automáticamente ingreso o gasto.

### Obligaciones

Responde cuánto se debe o cuánto deben al usuario:

- saldo de tarjeta por moneda y ciclo;
- principal pendiente de un préstamo;
- intereses y costos exigibles conocidos;
- pagos aplicados y calendario restante.

### Posición de apertura

Un saldo inicial establece la posición de una cuenta en una fecha. Participa en la
reconciliación del saldo, pero no en métricas de ingresos ni gastos.

## Eventos de referencia

| Evento | Resultado | Caja | Obligación |
|---|---|---|---|
| Ingreso manual en cuenta | Ingreso | Aumenta cuenta | Sin efecto |
| Gasto pagado con débito | Gasto | Disminuye cuenta vinculada | Sin efecto |
| Compra con crédito | Gasto completo en fecha de compra | Sin salida inmediata | Aumenta tarjeta |
| Pago de tarjeta | Sin nuevo gasto | Disminuye cuenta pagadora | Disminuye tarjeta |
| Desembolso de préstamo recibido | Sin ingreso | Aumenta cuenta | Aumenta deuda propia |
| Pago de préstamo propio | Solo intereses/costos son gasto | Disminuye cuenta | Disminuye principal |
| Cobro de préstamo otorgado | Solo intereses/costos son ingreso | Aumenta cuenta | Disminuye cuenta por cobrar |
| Transferencia propia | Sin resultado | Disminuye origen y aumenta destino | Sin efecto |
| Devolución | Revierte resultado enlazado | Ajusta el instrumento correspondiente | Ajusta obligación si aplica |

## Forma recomendada del libro

No implementar un único registro con campos polimórficos como `thing_type` y `thing_id` sin
foreign keys. El diseño detallado debe aprobarse en `HU-0206`, pero debe permitir:

- un evento financiero con identidad, ownership, fecha efectiva y descripción;
- componentes positivos con dirección explícita;
- referencias validadas a cuenta, libro de tarjeta u obligación;
- componentes de resultado clasificados por categoría;
- relación explícita con evento original para reversos y ajustes;
- estado de conciliación separado del estado financiero;
- idempotency key para operaciones originadas por otros dominios;
- auditoría de cambios sin sobrescribir hechos cerrados.

La persistencia puede materializar encabezado y componentes separados o una alternativa que
demuestre los mismos invariantes. La HU no debe aprobarse si solo resuelve ingresos/gastos y
deja pagos de tarjeta o capital de préstamos como montos ambiguos.

## Fechas

- `occurred_on`: fecha económica del hecho.
- `occurred_at`: instante opcional conocido por una fuente.
- `posted_on`: fecha en que un emisor registra la operación, cuando aplica.
- `billing_cycle_id`: ciclo donde se factura una compra o cuota.
- `due_date`: vencimiento de una obligación.
- `reconciled_at`: instante técnico de conciliación.
- `created_at`, `updated_at`, `deleted_at`: timestamps técnicos UTC.

Estas fechas no se sustituyen entre sí.

## Compras en cuotas

- Conservar importe y moneda original de la compra.
- Conservar importe facturado y conversión si cambia la moneda.
- Registrar número de cuotas y primer ciclo de facturación.
- Proponer el primer ciclo según cierre, pero permitir override mientras esté abierto.
- Generar calendario determinista y reconciliar exactamente contra el total.
- Separar precio, interés y otros costos.
- Aplicar residuos de redondeo de forma documentada, por defecto en la última cuota.
- Un ciclo cerrado no se reescribe; se crea ajuste o reverso.

## Préstamos

- Distinguir `borrowed` (`yo debo`) y `lent` (`me deben`).
- Contraparte es un alias local del usuario.
- Métodos iniciales: sin interés y cuota fija.
- Tasa guarda valor y periodicidad; CAE es solo referencia.
- Calendario muestra capital, interés, seguro, comisión y total por cuota.
- Pagos parciales registran aplicación explícita por componente.
- Abonos anticipados permiten simular reducción de plazo o de cuota.
- Atrasos no inventan penalidades; los costos se incorporan cuando se conocen.

## Moneda y precisión

- CLP, USD y EUR son las primeras monedas habilitadas.
- Todo importe transporta moneda explícita.
- Importes individuales son positivos; el sentido se expresa mediante tipo o dirección.
- Python usa `Decimal`; PostgreSQL `NUMERIC(19,4)`; JSON usa string decimal.
- CLP admite escala cero; USD y EUR admiten máximo dos decimales.
- Agregados se separan por moneda.
- Una conversión conserva importe original, facturado, tasa, fuente y fechas.
- El frontend no usa `number` para cálculo financiero.

## Edición, conciliación y auditoría

- Un hecho manual no conciliado puede editarse y genera auditoría before/after.
- Un hecho conciliado, un ciclo cerrado o un pago confirmado se corrige mediante ajuste o
  reverso relacionado.
- Conciliación V1 es manual, con fecha y referencia opcional.
- Un posible duplicado produce advertencia y evidencia de coincidencia; no bloqueo absoluto.
- Soft delete excluye el registro de vistas activas, pero no elimina auditoría ni relaciones.

## Ownership y privacidad

- `user_id` deriva de autenticación y forma parte de toda consulta.
- Recursos inexistentes o ajenos responden `404`.
- Toda referencia relacionada pertenece al mismo usuario.
- V1 tiene ownership individual.
- Tarjetas guardan solo alias, institución, tipo, red, últimos cuatro dígitos y vencimiento
  opcional.
- Nunca se almacenan PAN completo, CVV, PIN, track/chip ni credenciales bancarias.
- Notas libres no deben solicitar datos sensibles.

## Agregados y UI

- El backend calcula agregados sobre la selección completa, no sobre una página cargada.
- Finanzas muestra por separado resultado y flujo de caja.
- Compras, pagos, ajustes y reversos son distinguibles en el historial.
- Dashboard y reportes consumen este libro; no persisten una segunda fuente de saldos.

## Puerta de aprobación

Antes de crear la primera migración monetaria deben existir:

- diagrama de entidades y relaciones;
- ejemplos JSON de cada evento de referencia;
- invariantes y estados permitidos;
- estrategia de idempotencia y transacción atómica;
- constraints PostgreSQL revisados;
- matriz de ownership y errores;
- casos de prueba con dos usuarios y varias monedas;
- decisión explícita sobre rollback y datos ya conciliados.
