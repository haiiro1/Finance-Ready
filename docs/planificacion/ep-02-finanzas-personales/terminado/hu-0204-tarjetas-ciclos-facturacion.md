# HU-0204 — Tarjetas y ciclos de facturación

## Resumen ejecutivo

Implementar tarjetas de débito, crédito y prepago sin procesar pagos ni almacenar datos
sensibles. Las tarjetas de crédito pueden mantener libros y ciclos separados por moneda.

La HU establece el producto y su calendario; las compras, cuotas y pagos que alteran el
libro financiero se materializan en `HU-0206`.

## Problema actual

`cards` es un router placeholder y la pantalla muestra datos demo. Sin productos ni ciclos
reales no se puede asociar una compra, conocer el período facturado o distinguir deuda de
gasto.

## Objetivo

- Persistir tarjetas con datos mínimos y ownership.
- Aplicar comportamiento distinto por tipo.
- Modelar libros por moneda para crédito y prepago.
- Generar ciclos mensuales deterministas con cierre y vencimiento.
- Proveer una frontera segura para que `transactions` registre compras y pagos.

## Datos permitidos y prohibidos

Permitidos:

- alias;
- institución emisora;
- tipo `debit`, `credit` o `prepaid`;
- red, por ejemplo Visa o Mastercard;
- últimos cuatro dígitos;
- mes y año de vencimiento opcionales;
- cuenta vinculada cuando corresponde;
- monedas, límites y reglas de ciclo.

Prohibidos:

- PAN completo;
- CVV/CVC/CID;
- PIN o PIN block;
- datos de banda o chip;
- credenciales bancarias;
- tokens de pago.

La API tampoco debe solicitar esos valores en notas libres o logs.

## Modelo recomendado

### Tarjeta

```text
FinancialCard
  id
  user_id
  institution_id
  linked_account_id nullable
  alias
  type debit | credit | prepaid
  network nullable
  last_four nullable
  expiration_month nullable
  expiration_year nullable
  created_at UTC
  updated_at UTC
  archived_at UTC nullable
```

Reglas:

- Débito requiere una cuenta vinculada del mismo usuario.
- Una compra débito afecta la cuenta vinculada, no un saldo independiente de tarjeta.
- Crédito no requiere cuenta pagadora fija; cada pago declara desde qué cuenta sale.
- Prepago mantiene saldo propio y se recarga mediante transferencias, no ingresos.
- `last_four` acepta exactamente cuatro dígitos cuando está presente.
- No almacenar los primeros dígitos/BIN en V1.

### Libro por moneda

```text
CardCurrencyBook
  id
  user_id
  card_id
  currency
  book_type credit | prepaid
  credit_limit nullable
  closing_day nullable
  due_day nullable
  created_at UTC
  updated_at UTC
  archived_at UTC nullable
```

- `(card_id, currency)` es único entre libros activos.
- Límites y saldos nunca se agregan entre monedas.
- CLP, USD y EUR respetan escala canónica.

### Ciclo

```text
CardBillingCycle
  id
  user_id
  card_currency_book_id
  period_start date
  period_end date
  closing_on date
  due_on date
  status open | closed | paid
  closed_at UTC nullable
  paid_at UTC nullable
  created_at UTC
  updated_at UTC
```

Definir antes de implementar cómo se resuelve un día inexistente, por ejemplo día 31 en
febrero. Recomendación: último día válido del mes, de forma determinista.

## Reglas de ciclo

- Meses de Finanzas y ciclos de tarjeta son períodos distintos.
- Una operación conserva fecha de compra y fecha de contabilización del emisor cuando se
conozca.
- El sistema propone ciclo según cierre/contabilización.
- Mientras el ciclo esté abierto se permite escoger manualmente el primer ciclo de cuota.
- Un ciclo cerrado o pagado no se reabre silenciosamente.
- Correcciones posteriores generan ajustes o reversos mediante `HU-0206`.
- Marcar `paid` requiere un pago enlazado; no es un toggle visual aislado.

## Compras en cuotas: contrato para HU-0206

El módulo debe exponer reglas puras y testeables para:

- número de cuotas positivo;
- primer ciclo configurable;
- precio original separado de intereses y costos;
- calendario que reconcilia exactamente con el total;
- residuo de redondeo aplicado de forma determinista a la última cuota;
- moneda original y moneda facturada preservadas;
- tasa, fuente y fecha de conversión cuando existan.

Esta HU no debe persistir una compra ficticia sin evento financiero asociado.

## Contratos HTTP propuestos

```text
POST /api/v1/cards
GET /api/v1/cards
GET /api/v1/cards/{id}
PATCH /api/v1/cards/{id}
DELETE /api/v1/cards/{id}
POST /api/v1/cards/{id}/restore

POST /api/v1/cards/{id}/currency-books
GET /api/v1/cards/{id}/currency-books
PATCH /api/v1/cards/{id}/currency-books/{book_id}
DELETE /api/v1/cards/{id}/currency-books/{book_id}
POST /api/v1/cards/{id}/currency-books/{book_id}/restore

GET /api/v1/cards/{id}/currency-books/{book_id}/cycles
GET /api/v1/cards/{id}/currency-books/{book_id}/cycles/{cycle_id}
PATCH /api/v1/cards/{id}/currency-books/{book_id}/cycles/{cycle_id}
```

La creación de ciclos puede ser interna/lazy y determinista. No exponer un endpoint de
generación manual sin un caso de producto aprobado.

## Criterios de aceptación

- [x] No existe campo ni log para PAN, CVV, PIN, track o credenciales.
- [x] Toda relación incluye ownership y recursos ajenos responden `404`.
- [x] Débito exige una cuenta compatible del mismo usuario.
- [x] Crédito y prepago mantienen semánticas distintas.
- [x] Una tarjeta puede tener libros CLP, USD y EUR separados.
- [x] Límites usan decimal strings en API y `NUMERIC(19,4)` en DB.
- [x] Ciclos se generan sin solapamientos y con fechas deterministas.
- [x] El primer ciclo puede ajustarse solo mientras está abierto.
- [x] Cerrar/pagar un ciclo deja auditoría. El cierre es automático y auditado; `paid` no se
  expone como toggle y queda reservado al pago real de `HU-0206`.
- [x] Archivar conserva ciclos e historial.
- [x] No se presenta un saldo derivado hasta que exista el libro de `HU-0206`.

## Archivos probables

- `Backend/app/modules/cards/models.py`
- `Backend/app/modules/cards/schemas.py`
- `Backend/app/modules/cards/service.py`
- `Backend/app/modules/cards/router.py`
- `Backend/migrations/env.py`
- `Backend/migrations/versions/<revision>_cards_billing_cycles.py`
- `Backend/tests/test_cards.py`
- `Backend/tests/test_card_billing_cycles.py`
- `Backend/tests/test_card_installment_rules.py`

## Pruebas críticas

- Tipos de tarjeta y relaciones requeridas.
- Cuenta o institución ajena/archivada.
- Validación estricta de últimos cuatro y vencimiento.
- Rechazo de campos sensibles y campos extra.
- Varios libros por moneda sin mezcla.
- Día 28/29/30/31, cambio de año y zona horaria.
- Override de primer ciclo abierto y rechazo sobre cerrado.
- Carrera de cierre y unicidad de ciclos.
- Soft delete sin cascadas.

## Riesgos

- Tratar débito y crédito igual duplica o desvía saldos.
- Guardar número completo amplía innecesariamente superficie de cumplimiento y ataque.
- Estado `paid` editable sin pago real crea deuda engañosa.
- Generar cuotas antes del libro puede duplicar hechos financieros.

## Estado

Implementada el 2026-09-30. Incluye tarjetas, libros por moneda, ciclos lazy deterministas,
ownership, auditoría, archivado/restauración y migración PostgreSQL reversible. El estado
`paid`, compras, cuotas, pagos y saldos derivados permanecen deliberadamente en `HU-0206`.
