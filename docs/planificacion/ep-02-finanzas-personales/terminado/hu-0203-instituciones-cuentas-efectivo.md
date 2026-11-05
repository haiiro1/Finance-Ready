# HU-0203 — Instituciones, cuentas y efectivo

## Resumen ejecutivo

Implementar los contenedores donde el usuario mantiene dinero: instituciones personales,
cuentas bancarias, billeteras y efectivo. Cada cuenta tiene una sola moneda y una posición
inicial fechada; el saldo corriente se derivará del libro de movimientos.

## Problema actual

El módulo `banks` solo devuelve un placeholder y la UI usa demostraciones. Sin cuentas reales
no es posible saber dónde ocurrió un ingreso, gasto, transferencia o pago.

## Objetivo

- Persistir instituciones y cuentas con ownership.
- Aprovisionar `Efectivo — CLP` con saldo inicial cero.
- Representar posición inicial sin clasificarla como ingreso.
- Preparar referencias estables para tarjetas y movimientos.

## Alcance

### Incluye

- Instituciones creadas por cada usuario.
- Cuentas `cash`, `checking`, `savings` y `digital_wallet`.
- Alias, moneda, posición inicial y fecha de apertura financiera.
- Archivado y restauración explícita.
- Listado paginado y filtros por tipo, moneda y estado.
- Contrato de saldo derivado, aunque su cálculo completo depende de `HU-0206`.

### No incluye

- Catálogo bancario global.
- Credenciales u OAuth bancario.
- Importación de cartolas.
- Transferencias o movimientos.
- Tarjetas de débito, crédito o prepago; corresponden a `HU-0204`.
- Sumar cuentas de monedas distintas.

## Modelo recomendado

### Institución

```text
FinancialInstitution
  id
  user_id
  name
  normalized_name
  alias nullable
  created_at UTC
  updated_at UTC
  archived_at UTC nullable
```

Una institución con productos relacionados se archiva; no se elimina físicamente.

### Cuenta

```text
FinancialAccount
  id
  user_id
  institution_id nullable
  name
  normalized_name
  kind cash | checking | savings | digital_wallet
  currency CLP | USD | EUR
  opening_amount NUMERIC(19,4)
  opening_on date
  created_at UTC
  updated_at UTC
  archived_at UTC nullable
```

Reglas:

- `institution_id` es obligatorio salvo `cash` o casos explícitos como billetera sin banco.
- La institución relacionada pertenece al mismo usuario y debe estar activa al crear.
- Cada cuenta tiene una moneda inmutable una vez que posee historial.
- `opening_amount` puede ser cero; su signo y semántica deben definirse antes de migrar. Para
  activos ordinarios se recomienda no aceptar negativos en V1.
- `opening_on` es una fecha financiera, no `created_at`.
- `Efectivo — CLP` usa una clave de seed estable y se crea una sola vez.
- Archivar bloquea nuevas operaciones, pero conserva historial y referencias.

## Contratos HTTP propuestos

```text
POST /api/v1/banks/institutions
GET /api/v1/banks/institutions
GET /api/v1/banks/institutions/{id}
PATCH /api/v1/banks/institutions/{id}
DELETE /api/v1/banks/institutions/{id}
POST /api/v1/banks/institutions/{id}/restore

POST /api/v1/banks/accounts
GET /api/v1/banks/accounts
GET /api/v1/banks/accounts/{id}
PATCH /api/v1/banks/accounts/{id}
DELETE /api/v1/banks/accounts/{id}
POST /api/v1/banks/accounts/{id}/restore
```

El response de cuenta expone posición inicial. No debe inventar un `current_balance` hasta
que `HU-0206` pueda calcularlo desde el libro completo.

## Criterios de aceptación

- [x] Todo recurso pertenece al usuario autenticado.
- [x] Recurso inexistente o ajeno responde `404`.
- [x] `user_id` no forma parte de bodies públicos.
- [x] Cada cuenta declara exactamente una moneda habilitada.
- [x] CLP rechaza fracciones; USD/EUR aceptan máximo dos decimales.
- [x] La posición inicial no aparece como ingreso.
- [x] `Efectivo — CLP` se crea una sola vez y comienza en cero.
- [x] Una cuenta archivada conserva identidad e historial.
- [x] No se puede archivar una institución dejando productos activos incoherentes; la API
  debe bloquear o exigir archivado coordinado según contrato aprobado.
- [x] La paginación usa cursor ligado a usuario y filtros.
- [x] No se aceptan credenciales ni números de tarjeta en estos endpoints.

## Archivos probables

- `Backend/app/modules/banks/models.py`
- `Backend/app/modules/banks/schemas.py`
- `Backend/app/modules/banks/service.py`
- `Backend/app/modules/banks/router.py`
- `Backend/migrations/env.py`
- `Backend/migrations/versions/<revision>_institutions_accounts.py`
- `Backend/tests/test_financial_institutions.py`
- `Backend/tests/test_financial_accounts.py`

## Migración y rollback

- Crear tablas con foreign keys sin cascadas destructivas.
- Índices comienzan por `user_id` y contemplan `archived_at`.
- Constraints de moneda, tipo y escala tienen nombres explícitos.
- Upgrade/downgrade/upgrade se valida con PostgreSQL.
- El rollback que elimine productos debe ejecutarse solo sobre datos controlados y quedar
  documentado; no prometer un downgrade sin pérdida si ya existen cuentas reales.

## Pruebas

- Auth y usuario no verificado.
- Ownership con dos usuarios en todas las relaciones.
- Institución ajena o archivada al crear cuenta.
- Escala por moneda y campos extra.
- Idempotencia de `Efectivo — CLP`.
- Archivado/restauración y nombres duplicados normalizados.
- Cursor manipulado o reutilizado con filtros distintos.
- Posición inicial ausente de agregados de ingreso.

## Riesgos

- Persistir un saldo corriente mutable crea drift con el historial.
- Permitir cambiar moneda con movimientos obliga a conversiones inexistentes.
- Borrar una institución en cascada elimina trazabilidad.
- Usar un catálogo global prematuro introduce mantenimiento y datos incompletos.

## Estado

Implementada el 2026-09-30. Validada con Ruff, 187 pruebas backend y ciclo
upgrade/downgrade/upgrade sobre PostgreSQL 16 en Docker. La integración visual queda en
`HU-0303` según el alcance aprobado.
