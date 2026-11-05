# HU-0202 — Fundamentos financieros, aprovisionamiento y auditoría

## Resumen ejecutivo

Establecer preferencias financieras por usuario, aprovisionamiento inicial idempotente y un
registro de auditoría reutilizable antes de persistir cuentas, tarjetas, préstamos o dinero.

Esta HU también amplía las categorías existentes para crear categorías iniciales y dos
categorías técnicas `Sin categoría`, una para ingresos y otra para gastos.

## Problema actual

- CLP y `America/Santiago` son supuestos visuales, no preferencias persistidas.
- Los usuarios nuevos no reciben categorías ni una base financiera consistente.
- Las categorías no distinguen registros protegidos de categorías editables.
- No existe auditoría before/after para correcciones financieras.
- `auth` no debe transformarse en dueño de preferencias financieras.

## Objetivo

- Crear un módulo o contrato explícito de `settings` para preferencias financieras.
- Aprovisionar defaults de forma idempotente al primer acceso financiero.
- Extender categorías sin romper `HU-0201` ni `HU-0301`.
- Proveer auditoría transaccional para mutaciones financieras posteriores.

## Alcance

### Incluye

- Moneda predeterminada `CLP`.
- Zona horaria predeterminada `America/Santiago`.
- Locale inicial `es-CL` si el producto decide persistirlo en esta HU.
- Categorías iniciales de ingreso y gasto.
- Categorías protegidas `Sin categoría` por tipo.
- Auditoría con actor, entidad, acción, instante, valores anteriores/nuevos y correlación.
- Ownership individual y soft delete donde aplique.

### No incluye

- Conversión de datos al cambiar moneda predeterminada.
- Cuentas, tarjetas, préstamos o movimientos.
- Roles familiares o recursos compartidos.
- Archivos adjuntos.
- UI final de configuración financiera; corresponde a una integración posterior.

## Modelo recomendado

### Preferencias financieras

```text
FinancialPreferences
  id
  user_id unique fk users.id
  default_currency CLP | USD | EUR
  timezone
  locale
  created_at UTC
  updated_at UTC
```

Reglas:

- `user_id` deriva de autenticación.
- Cambiar defaults no modifica importes, monedas ni fechas históricas.
- Timezone se valida contra una lista IANA aceptada.
- El módulo vive fuera de `auth`; preferentemente `Backend/app/modules/settings/`.

### Categorías

Agregar una marca explícita para impedir archivar o renombrar las categorías técnicas. Las
categorías iniciales normales siguen siendo editables y archivables.

El aprovisionamiento crea, como mínimo:

- ingreso: `Sin categoría`, `Sueldo`, `Honorarios`, `Reembolso`, `Otros ingresos`;
- gasto: `Sin categoría`, `Alimentación`, `Transporte`, `Vivienda`, `Salud`, `Otros gastos`.

Los nombres son una propuesta inicial y deben aprobarse antes de la migración. La operación
se identifica por clave estable de seed, no solo por nombre visible, para evitar recrear una
categoría que el usuario renombró.

### Auditoría

```text
FinancialAuditEvent
  id
  user_id
  entity_type
  entity_id
  action
  before_data JSONB nullable
  after_data JSONB nullable
  correlation_id
  occurred_at UTC
```

Reglas:

- Se escribe dentro de la misma transacción que la mutación auditada.
- No almacena tokens, credenciales, PAN, CVV, PIN ni secretos.
- Importes dentro del JSON permanecen como strings decimales.
- No se expone un endpoint global de auditoría en esta HU.
- Los eventos no se actualizan ni eliminan mediante APIs de producto.

## Contratos HTTP propuestos

```text
GET   /api/v1/settings/financial
PATCH /api/v1/settings/financial
```

No crear un endpoint público de bootstrap. Un servicio
`ensure_financial_defaults(user_id)` se ejecuta de forma idempotente al primer acceso a una
capacidad financiera y dentro de los límites transaccionales definidos.

## Criterios de aceptación

- [x] Un usuario obtiene preferencias financieras propias con defaults explícitos.
- [x] Dos usuarios nunca comparten preferencias, categorías ni auditoría.
- [x] Ejecutar el aprovisionamiento varias veces no duplica registros.
- [x] Existen dos categorías `Sin categoría`, una por tipo.
- [x] `Sin categoría` no puede renombrarse, archivarse ni cambiar de tipo.
- [x] Las categorías iniciales normales sí pueden renombrarse o archivarse.
- [x] Usuarios existentes reciben defaults sin perder sus categorías actuales.
- [x] Cambiar moneda o timezone predeterminados no reescribe históricos.
- [x] Una mutación auditada y su evento confirman o hacen rollback juntos.
- [x] Bodies con `user_id` o campos desconocidos responden `422`.
- [x] Recursos ajenos no se revelan.

## Archivos probables

- `Backend/app/modules/settings/`
- `Backend/app/modules/transactions/models.py`
- `Backend/app/modules/transactions/service.py`
- `Backend/app/modules/transactions/schemas.py`
- `Backend/migrations/env.py`
- `Backend/migrations/versions/<revision>_financial_foundations.py`
- `Backend/tests/test_financial_preferences.py`
- `Backend/tests/test_financial_bootstrap.py`
- `Backend/tests/test_financial_audit.py`

## Migración y rollback

- Crear revisión nueva sobre el único head vigente.
- Agregar preferencias, auditoría y campos de categoría sin reescribir migraciones previas.
- Backfill de usuarios existentes debe ser idempotente y distinguir categorías ya creadas.
- El downgrade no debe borrar categorías de usuario preexistentes.
- Documentar si bajar la revisión elimina eventos de auditoría creados después del upgrade.

## Validación

- Ruff y suite backend completa.
- Tests con dos usuarios.
- Carrera de dos llamadas simultáneas al bootstrap.
- Upgrade/downgrade/upgrade en PostgreSQL.
- Confirmar un solo head Alembic.
- Inspeccionar que auditoría no capture secretos ni datos completos de tarjeta.

## Riesgos

- Sembrar por nombre visible puede duplicar categorías renombradas.
- Acoplar bootstrap al registro de auth hace frágil el onboarding.
- JSONB de auditoría sin política de campos puede filtrar datos sensibles.
- Proteger todas las categorías iniciales impediría personalización legítima.

## Estado

Implementada el 2026-09-29. Se aprobaron claves de seed estables, listas permitidas de
campos auditables y la ubicación definitiva en `Backend/app/modules/settings/`.

El downgrade elimina preferencias, eventos de auditoría y metadatos de aprovisionamiento,
pero conserva todas las categorías como categorías normales para no borrar datos del usuario.
