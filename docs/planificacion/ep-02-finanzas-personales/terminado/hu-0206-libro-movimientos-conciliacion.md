# HU-0206 — Libro de movimientos, pagos y conciliación

## Resumen ejecutivo

Implementar la fuente de verdad de hechos financieros observados. El libro debe representar
resultado, flujo de caja y cambios de obligaciones sin duplicar gastos y sin depender de
referencias polimórficas sin integridad.

Esta HU habilita ingresos/gastos manuales y las operaciones especializadas de tarjetas y
préstamos. No convierte `transactions` en dueño de productos ni calendarios.

## Problema actual

- No existe modelo ni API de movimientos.
- La maqueta de Finanzas no persiste el formulario.
- Un modelo simple `income | expense` no representa pagos de tarjeta, capital de préstamos,
  transferencias, devoluciones ni ajustes.
- Calcular saldos desde widgets o páginas paginadas generaría resultados incompletos.

## Objetivo

- Crear un evento financiero con componentes explícitos y ownership.
- Implementar ingresos y gastos manuales confirmados.
- Orquestar compras/pagos de tarjetas y desembolsos/pagos de préstamos de forma atómica.
- Implementar conciliación manual, reversos, ajustes y auditoría.
- Proveer historial, saldos y agregados backend separados por moneda.

## Modelo recomendado

### Evento

```text
FinancialEvent
  id
  user_id
  kind
  occurred_on date
  occurred_at timestamptz nullable
  posted_on date nullable
  description
  note nullable
  original_event_id nullable
  idempotency_key nullable
  reconciliation_status unreconciled | reconciled
  reconciled_at UTC nullable
  reconciliation_reference nullable
  created_at UTC
  updated_at UTC
  deleted_at UTC nullable
```

Tipos iniciales requeridos:

```text
manual_income
manual_expense
account_transfer
card_purchase
card_payment
loan_disbursement
loan_payment
refund
reversal
adjustment
```

El tipo describe el evento; los importes viven en componentes positivos con dirección
explícita.

### Componentes tipados

Evitar `thing_type + thing_id`. Usar relaciones con foreign keys reales, por ejemplo:

```text
AccountPosting
  event_id
  account_id
  direction inflow | outflow
  amount
  currency

ResultPosting
  event_id
  type income | expense
  category_id
  amount
  currency

CardPosting
  event_id
  card_currency_book_id
  direction increase | decrease
  amount
  currency

LoanPosting
  event_id
  loan_id
  installment_id nullable
  direction increase | decrease
  principal_amount
  currency
```

El diseño final puede usar tablas equivalentes, pero debe mantener foreign keys, ownership,
moneda y dirección verificables. Intereses, seguros y comisiones se expresan como
`ResultPosting`, no dentro de una disminución opaca de principal.

## Invariantes por operación

### Ingreso manual

- Un `AccountPosting inflow`.
- Un `ResultPosting income` por el mismo importe y moneda.
- Categoría de ingreso o `Sin categoría` de ingreso.

### Gasto manual o débito

- Un `AccountPosting outflow`.
- Un `ResultPosting expense`.
- Categoría de gasto compatible.

### Compra con crédito

- Un `ResultPosting expense` por el precio completo en la fecha de compra.
- Un `CardPosting increase` que conserva compromiso y calendario.
- No hay salida de cuenta en la compra.
- Las cuotas no crean gastos nuevos.

### Pago de tarjeta

- Un `AccountPosting outflow` desde la cuenta pagadora.
- Un `CardPosting decrease` en el mismo libro/moneda.
- No existe `ResultPosting` salvo costos financieros nuevos y explícitos.

### Préstamo recibido

- `AccountPosting inflow`.
- `LoanPosting increase` del principal debido.
- No existe ingreso.

### Pago de préstamo propio

- `AccountPosting outflow` por el total pagado.
- `LoanPosting decrease` por capital.
- `ResultPosting expense` por intereses, seguros, comisiones y otros costos.

Para `lent`, las direcciones se invierten de forma explícita y testeada.

## Compras, cuotas y conversión

- Conservar moneda/importe original y moneda/importe facturado.
- Si difieren, guardar tasa, fuente, `rate_observed_at` y `converted_at`.
- El primer ciclo es propuesto por `cards` y puede cambiar mientras esté abierto.
- El calendario reconcilia precio, intereses y costos exactamente.
- Una compra en cuotas afecta gasto completo al comprar y flujo al pagar la tarjeta.

## Edición y corrección

- Eventos manuales no conciliados admiten PATCH y auditoría before/after.
- Eventos conciliados o especializados no se sobrescriben.
- Reverso crea evento relacionado y conserva el original.
- Ajuste explica una diferencia posterior sin reabrir ciclos o cuotas pagadas.
- Devolución referencia la compra original y no usa importe negativo.
- Soft delete solo aplica donde el contrato no requiera reverso; nunca oculta silenciosamente
  un efecto ya conciliado.

## Conciliación y duplicados

- V1 permite marcar manualmente un evento como conciliado con fecha y referencia opcional.
- Desconciliar un hecho requiere política explícita y auditoría; no es un toggle libre.
- Coincidencias por instrumento, fecha, importe, moneda y descripción producen advertencia.
- Una advertencia de duplicado no bloquea dos hechos reales idénticos.

## Contratos HTTP propuestos

Movimientos manuales e historial:

```text
POST /api/v1/transactions
GET /api/v1/transactions
GET /api/v1/transactions/{id}
PATCH /api/v1/transactions/{id}
DELETE /api/v1/transactions/{id}
POST /api/v1/transactions/{id}/restore
POST /api/v1/transactions/{id}/reconcile
POST /api/v1/transactions/{id}/reverse
POST /api/v1/transactions/{id}/refund
POST /api/v1/transactions/{id}/adjust
GET /api/v1/transactions/summary
```

Operaciones especializadas:

```text
POST /api/v1/cards/{card_id}/purchases
POST /api/v1/cards/{card_id}/billing-cycles/{cycle_id}/payments
POST /api/v1/loans/{loan_id}/disbursements
POST /api/v1/loans/{loan_id}/payments
POST /api/v1/loans/{loan_id}/prepayments
```

Aunque el endpoint viva en el router del dominio dueño de la operación, el commit de evento,
postings, obligación y auditoría ocurre en una única transacción de base de datos. Cada
operación especializada acepta una idempotency key estable.

## Historial y filtros

`GET /transactions` usa cursor opaco y orden:

```text
occurred_on DESC, id DESC
```

Filtros mínimos:

- rango inclusivo `from`/`to`;
- tipo de evento;
- resultado `income|expense`;
- moneda;
- categoría;
- cuenta;
- tarjeta;
- préstamo;
- conciliado/no conciliado;
- activos/eliminados cuando corresponda.

El cursor queda ligado al usuario y a todos los filtros.

## Resumen backend

`GET /transactions/summary` calcula sobre la selección completa y devuelve grupos por
moneda con decimal strings:

- ingresos;
- gastos adquiridos;
- entradas de caja;
- salidas de caja;
- saldo neto de resultado;
- variación de caja;
- cantidad de eventos;
- serie mensual;
- gastos por categoría.

No incluye total multimoneda ni se calcula desde la página visible.

## Criterios de aceptación

- [x] Todos los importes cumplen Decimal/NUMERIC/string y escala por moneda.
- [x] Cada relación pertenece al usuario autenticado.
- [x] Compra y pago de tarjeta no duplican gasto.
- [x] Desembolso y capital de préstamo no se contabilizan como ingreso/gasto.
- [x] Intereses y costos sí afectan resultado con categoría válida.
- [x] Operaciones especializadas son atómicas e idempotentes.
- [x] Recurso relacionado ajeno o archivado responde `404` o conflicto aprobado sin filtrar
  existencia.
- [x] Eventos conciliados no se editan directamente.
- [x] Reversos, devoluciones y ajustes conservan relación al original.
- [x] Soft-deleted no participa en saldos ni agregados activos.
- [x] Cursor manipulado, cross-user o con filtros cambiados responde error estable.
- [x] Totales y series se separan por moneda.
- [x] Posición inicial participa en saldo, no en ingresos.
- [x] Auditoría y mutación confirman o hacen rollback juntas.

## Archivos probables

- `Backend/app/modules/transactions/models.py`
- `Backend/app/modules/transactions/schemas.py`
- `Backend/app/modules/transactions/service.py`
- `Backend/app/modules/transactions/router.py`
- `Backend/app/modules/cards/service.py`
- `Backend/app/modules/cards/router.py`
- `Backend/app/modules/loans/service.py`
- `Backend/app/modules/loans/router.py`
- `Backend/migrations/env.py`
- `Backend/migrations/versions/<revision>_financial_ledger.py`
- `Backend/tests/test_transactions.py`
- `Backend/tests/test_card_purchases_payments.py`
- `Backend/tests/test_loan_payments.py`
- `Backend/tests/test_transaction_summary.py`

## Pruebas críticas

- Matriz completa con dos usuarios y recursos relacionados ajenos.
- CLP fraccionario, USD/EUR con exceso de escala, cero y negativos.
- Cada invariante de operación con persistencia y rollback forzado.
- Reintento con igual idempotency key y payload distinto.
- Compras en cuotas y cambio manual de primer ciclo abierto.
- Pago parcial, anticipo y desglose de préstamo.
- Edición antes de conciliar y rechazo después.
- Reverso/devolución sin modificar original.
- Duplicado advertido pero confirmable.
- Orden con fechas iguales y cursor ligado a filtros.
- Agregados completos con más de una página.
- Monedas múltiples nunca combinadas.
- Constraints, concurrencia y timezone sobre PostgreSQL.

## Migración y rollback

- Crear una revisión nueva sobre el único head; no reescribir categorías.
- Usar foreign keys sin cascadas destructivas.
- Nombrar constraints e índices explícitamente.
- Índices de historial comienzan por ownership y estado activo.
- Validar base nueva y base actualizada.
- Downgrade con hechos financieros puede ser destructivo; documentar precondiciones y no
  ejecutarlo sobre datos reales sin respaldo/autorización.

## Riesgos

- Una tabla plana con `type` insuficiente vuelve ambiguos pagos y transferencias.
- Referencias polimórficas sin FK permiten asociaciones cross-user u huérfanas.
- Idempotencia parcial duplica pagos aunque el movimiento no se duplique.
- Editar hechos conciliados rompe saldos históricos.
- Agregados cliente sobre cursor muestran cifras parciales.

## Estado

Implementada el 2026-09-30. El diseño aprobado usa un encabezado `FinancialEvent` y cuatro
componentes con FK real: `AccountPosting`, `ResultPosting`, `CardPosting` y `LoanPosting`.
Todos los importes son positivos y la dirección expresa el efecto financiero.

```text
FinancialEvent
  ├── AccountPosting ──> FinancialAccount
  ├── ResultPosting  ──> FinancialCategory
  ├── CardPosting    ──> CardCurrencyBook / CardBillingCycle
  └── LoanPosting    ──> LoanObligation / LoanInstallment
```

Ejemplo de ingreso manual aprobado:

```json
{
  "kind": "manual_income",
  "account_id": 10,
  "category_id": 4,
  "amount": "250000",
  "currency": "CLP",
  "occurred_on": "2026-09-30",
  "description": "Honorarios"
}
```

Una compra crea gasto y obligación de tarjeta; su pago crea salida de cuenta y disminución
de obligación, sin un segundo gasto. Un desembolso de préstamo afecta caja y capital, no
resultado. Reversos, devoluciones y ajustes son eventos nuevos ligados por
`original_event_id`; nunca reescriben silenciosamente el hecho confirmado.
