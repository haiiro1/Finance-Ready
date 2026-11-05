# HU-0205 — Préstamos, deudas y calendarios de amortización

## Resumen ejecutivo

Implementar obligaciones en ambos sentidos: dinero que el usuario debe y dinero que le
deben. V1 genera calendarios automáticos sin interés o de cuota fija, mantiene componentes
separados y permite revisar el resultado antes de activar la obligación.

Los pagos monetarios y su efecto atómico sobre cuentas se integran en `HU-0206`.

## Problema actual

`loans` solo expone un placeholder. La UI demo no representa principal pendiente, cuotas,
intereses ni pagos. Registrar todo como ingreso/gasto produciría resultados incorrectos.

## Objetivo

- Persistir obligaciones con ownership y contraparte mínima.
- Calcular calendarios reproducibles con `Decimal`.
- Separar capital, interés, seguros, comisiones e impuestos/costos conocidos.
- Preparar pagos parciales, anticipados y ajustes sin sobrescribir historia.

## Alcance

### Incluye

- Dirección `borrowed` (`yo debo`) y `lent` (`me deben`).
- Contraparte como alias local.
- Moneda única por obligación.
- Método sin interés y método de cuota fija.
- Tasa mensual o anual explícita.
- CAE opcional e informativa.
- Frecuencia mensual en V1, salvo decisión explícita antes de implementar.
- Primera fecha de vencimiento configurable.
- Calendario con desglose por cuota.
- Simulación de prepago reduciendo plazo o cuota.
- Estados derivados de obligación y cuotas.
- Archivado/cancelación trazable según reglas aprobadas.

### No incluye

- RUT, teléfono, email o dirección de personas.
- Cobranza, transferencias automáticas o procesamiento de pagos.
- Cálculo automático de multas por mora.
- Uso de CAE como tasa contractual.
- Tasas variables, UF, IPC u otros índices en V1.
- Refinanciamiento automático.

## Modelo recomendado

### Contraparte

```text
FinancialCounterparty
  id
  user_id
  alias
  normalized_alias
  created_at UTC
  updated_at UTC
  archived_at UTC nullable
```

### Obligación

```text
LoanObligation
  id
  user_id
  direction borrowed | lent
  counterparty_id nullable
  institution_id nullable
  name
  currency
  principal
  amortization_method none | fixed_payment
  rate
  rate_period monthly | annual_effective
  cae nullable
  installment_count
  started_on
  first_due_on
  status draft | active | paid | cancelled
  created_at UTC
  updated_at UTC
  archived_at UTC nullable
```

La obligación puede referenciar una institución o una contraparte, según origen, pero toda
referencia pertenece al mismo usuario.

### Cuota

```text
LoanInstallment
  id
  user_id
  loan_id
  sequence
  due_on
  principal_amount
  interest_amount
  insurance_amount
  fee_amount
  other_cost_amount
  total_amount
  status scheduled | partially_paid | paid | overdue | cancelled
  paid_amount
  created_at UTC
  updated_at UTC
```

Los importes son `NUMERIC(19,4)` y se exponen como strings decimales.

## Motor de cálculo

- Usar `Decimal` en todas las operaciones.
- No redondear cada operación intermedia.
- Materializar cada componente según escala de moneda.
- El calendario debe reconciliar exactamente principal e importes totales.
- Aplicar diferencias deterministas a la última cuota o componente documentado.
- Mostrar calendario completo antes de activar.
- Una obligación activa con pagos no permite reescribir método, principal o calendario.

Para cuota fija, la fórmula, conversión de tasa anual a periódica y casos de tasa cero deben
documentarse con ejemplos verificables antes de programar.

### Decisiones de cálculo aprobadas para Chile

- `rate` es un string porcentual: `"1.5"` representa 1,5 %.
- Una tasa `monthly` se aplica directamente al saldo insoluto de cada período.
- Una tasa `annual_effective` se convierte con `(1 + tasa)^(1/12) - 1`; no se interpreta
  una tasa nominal o meramente anualizada como efectiva.
- El método `fixed_payment` usa cuota fija francesa. El caso de tasa cero se distribuye como
  capital sin interés.
- Los cálculos intermedios usan `Decimal`; al materializar se usa `ROUND_HALF_UP`, con cero
  decimales para CLP y dos para USD/EUR. El residuo de capital queda en la última cuota.
- Ejemplo sin interés: CLP 10.000 en tres cuotas produce capital `3.333`, `3.333`, `3.334`.
- Seguro, comisión y otros costos conocidos se mantienen como componentes separados por
  cuota. No se inventan multas ni gastos de cobranza.
- La CAE es un dato informativo del contrato y nunca alimenta el cálculo de cuotas.
- Las estimaciones de prepago usan convención chilena `30/360`, aceptan una comisión de
  prepago explícita y no sustituyen la liquidación oficial del acreedor.
- Un prepago inferior al 20 % del capital insoluto advierte que puede requerir consentimiento
  del acreedor. Reducir plazo o cuota es una simulación, no un derecho contractual inferido.
- UF, tasas nominales, tasas variables y créditos reajustables permanecen fuera de V1.

## Pagos y anticipos: contrato para HU-0206

- Cada pago declara aplicación a capital, interés, seguro, comisión y otros costos.
- El calendario propone el desglose; el usuario puede corregirlo antes de confirmar.
- Un pago parcial actualiza la cuota sin marcarla pagada prematuramente.
- Un prepago genera una simulación del nuevo calendario.
- El usuario confirma reducción de plazo o de cuota según contrato real.
- El movimiento de caja y la aplicación a la obligación confirman o hacen rollback juntos.
- Reintentos usan idempotency key y no duplican pagos.

## Contratos HTTP propuestos

```text
POST /api/v1/loans/counterparties
GET /api/v1/loans/counterparties
PATCH /api/v1/loans/counterparties/{id}
DELETE /api/v1/loans/counterparties/{id}
POST /api/v1/loans/counterparties/{id}/restore

POST /api/v1/loans
GET /api/v1/loans
GET /api/v1/loans/{id}
PATCH /api/v1/loans/{id}
DELETE /api/v1/loans/{id}
POST /api/v1/loans/{id}/restore
POST /api/v1/loans/{id}/preview-schedule
POST /api/v1/loans/{id}/activate
POST /api/v1/loans/{id}/cancel
GET /api/v1/loans/{id}/installments
POST /api/v1/loans/{id}/preview-prepayment
```

Los endpoints de pago se definen en `HU-0206` para preservar atomicidad con cuentas.

## Criterios de aceptación

- [x] Existen obligaciones `borrowed` y `lent` con semántica inversa probada.
- [x] Contrapartes almacenan solo alias.
- [x] Moneda y escala cumplen el contrato financiero.
- [x] Método sin interés reconcilia principal exactamente.
- [x] Cuota fija produce calendario determinista para tasa cero y positiva.
- [x] Tasa exige periodicidad; CAE no alimenta el cálculo.
- [x] Calendario se previsualiza antes de activar.
- [x] Cuotas separan capital, interés y costos.
- [x] Atraso no inventa penalidades.
- [x] Obligación activa con pagos no se reescribe.
- [x] Simulación de prepago no muta hasta confirmación posterior.
- [x] Recursos ajenos responden `404`.

## Archivos probables

- `Backend/app/modules/loans/models.py`
- `Backend/app/modules/loans/schemas.py`
- `Backend/app/modules/loans/amortization.py`
- `Backend/app/modules/loans/service.py`
- `Backend/app/modules/loans/router.py`
- `Backend/migrations/env.py`
- `Backend/migrations/versions/<revision>_loan_obligations.py`
- `Backend/tests/test_loan_amortization.py`
- `Backend/tests/test_loans.py`

## Pruebas críticas

- Calendarios CLP, USD y EUR.
- Tasa cero, tasa positiva, plazos de uno y múltiples meses.
- Primer vencimiento a fin de mes y año bisiesto.
- Reconciliación exacta de principal y última cuota.
- Ownership de institución, contraparte y obligación.
- Activación idempotente y bloqueo de cambios estructurales.
- Estados `overdue` derivados de fecha y zona horaria, no escritos arbitrariamente.
- Simulación de prepago sin side effects.
- PostgreSQL para precisión y constraints.

## Riesgos

- Usar CAE como tasa produce cuotas falsas.
- Redondear por componente sin reconciliar altera principal pendiente.
- Permitir editar calendarios pagados rompe auditoría.
- Un algoritmo único no representa contratos variables o indexados; quedan fuera de V1.

## Estado

Implementada el 2026-09-30. Incluye contrapartes mínimas, obligaciones en ambas direcciones,
borrador y activación idempotente, calendarios deterministas, componentes separados,
vencimiento derivado, cancelación/archivo y simulación de prepago chilena sin efectos. Los
pagos reales, la aplicación parcial y el paso a `paid` permanecen en `HU-0206`.
