# HU-0201 — Implementar categorías financieras del usuario

## Objetivo

Implementar la primera capacidad persistente del dominio `transactions`: categorías
personalizadas para clasificar ingresos y gastos, protegidas por autenticación y ownership.

Esta HU establece el patrón técnico que reutilizarán los movimientos financieros:

- modelo de dominio dentro de `Backend/app/modules/transactions/`;
- schemas explícitos de entrada y salida;
- servicio con reglas de negocio;
- router protegido bajo `/api/v1/transactions`;
- migración Alembic;
- eliminación lógica;
- errores estables;
- tests de aislamiento entre usuarios.

## Historia de usuario

Como usuario autenticado
quiero crear y administrar categorías separadas para ingresos y gastos
para clasificar mis movimientos financieros sin compartir ni exponer mis categorías a otros
usuarios.

## Decisión de alcance

### Incluye

- Categorías personales de tipo `income` o `expense`.
- Nombre visible y nombre normalizado para controlar duplicados.
- Token de color visual estable.
- Creación, listado, detalle, edición, eliminación lógica y restauración.
- Filtro por tipo.
- Paginación por cursor conforme a `docs/financial-contract.md`.
- Autenticación y ownership en todos los endpoints.
- Migración y tests backend.

### No incluye

- Modelo o CRUD de movimientos.
- Importes, monedas o cálculos financieros.
- Categorías predeterminadas creadas durante registro.
- Categorías globales compartidas entre usuarios.
- Jerarquías, subcategorías, iconos o presupuestos.
- Conteo de movimientos por categoría.
- Integración con `/configuracion` en frontend.
- Eliminación o reasignación de movimientos asociados; todavía no existe ese modelo.

## Contrato de categoría

### Tipos permitidos

```text
income
expense
```

El tipo se define al crear la categoría y es inmutable. Permitir cambiarlo después podría
reclasificar movimientos históricos de ingreso como gasto o viceversa.

### Tokens de color permitidos

```text
slate
sky
teal
violet
fuchsia
cyan
orange
pink
emerald
amber
indigo
rose
```

La API persiste un token semántico, no clases Tailwind como `bg-sky-400`. El frontend decide
qué estilo corresponde a cada token. El color es exclusivamente visual y no expresa estado
financiero.

### Campos persistidos

```text
id: int
user_id: int
name: str
normalized_name: str
type: income | expense
color_token: str
created_at: datetime UTC
updated_at: datetime UTC
deleted_at: datetime UTC | null
```

Reglas:

- `user_id` se obtiene del token y nunca del body.
- `name` admite entre 1 y 80 caracteres después de normalizar espacios.
- La normalización elimina espacios exteriores, colapsa espacios consecutivos y genera una
  versión comparable sin distinguir mayúsculas y minúsculas.
- `(user_id, type, normalized_name)` es único, incluidos registros eliminados.
- Una categoría eliminada reserva su nombre y debe restaurarse; no se crea un duplicado.
- Dos usuarios pueden utilizar el mismo nombre.
- Un mismo usuario puede usar el mismo nombre una vez para `income` y otra para `expense`.
- `color_token` es obligatorio y debe pertenecer a la lista permitida.

## Contratos HTTP

Todos los endpoints requieren `Authorization: Bearer <token>` y viven bajo
`/api/v1/transactions/categories`.

### Crear categoría

```http
POST /api/v1/transactions/categories
```

```json
{
  "name": "Alimentación",
  "type": "expense",
  "color_token": "orange"
}
```

Respuesta `201 Created`:

```json
{
  "id": 1,
  "name": "Alimentación",
  "type": "expense",
  "color_token": "orange",
  "created_at": "2026-06-27T16:00:00Z",
  "updated_at": "2026-06-27T16:00:00Z",
  "deleted_at": null
}
```

La respuesta no necesita exponer `user_id`; la pertenencia se deriva de la sesión.

### Listar categorías

```http
GET /api/v1/transactions/categories?type=expense&limit=50&cursor=<opaque>
```

Respuesta `200 OK`:

```json
{
  "items": [],
  "next_cursor": null,
  "has_more": false
}
```

Reglas:

- Excluye categorías eliminadas por defecto.
- Acepta `include_deleted=true` para administración explícita.
- Orden estable: `normalized_name ASC, id ASC`.
- `limit` predeterminado `50` y máximo `100`.
- El cursor es opaco y conserva el filtro y orden de la consulta.

### Obtener categoría

```http
GET /api/v1/transactions/categories/{category_id}
```

Devuelve `404` si no existe o pertenece a otro usuario. Una categoría eliminada no aparece
en el detalle normal; su consulta administrativa se realiza mediante el listado con
`include_deleted=true` hasta que exista una necesidad de producto distinta.

### Editar categoría

```http
PATCH /api/v1/transactions/categories/{category_id}
```

```json
{
  "name": "Comida",
  "color_token": "amber"
}
```

- `type` no forma parte del schema de actualización.
- Debe enviarse al menos un campo modificable.
- No se permite editar una categoría eliminada.
- Actualiza `updated_at`.

### Eliminar categoría

```http
DELETE /api/v1/transactions/categories/{category_id}
```

Respuesta `204 No Content`.

- Asigna `deleted_at` en UTC.
- No elimina físicamente el registro.
- Una segunda eliminación responde `404` para mantener la semántica del recurso activo.

### Restaurar categoría

```http
POST /api/v1/transactions/categories/{category_id}/restore
```

Respuesta `200 OK` con la categoría restaurada.

- Solo opera sobre una categoría eliminada del usuario autenticado.
- Limpia `deleted_at` y actualiza `updated_at`.
- Una categoría activa responde `409 category_not_deleted`.

## Contrato de errores

Usar el formato definido en `docs/financial-contract.md`:

```json
{
  "detail": {
    "code": "category_name_conflict",
    "message": "A category with this name and type already exists",
    "field": "name"
  }
}
```

Casos mínimos:

| Código | HTTP | Caso |
|---|---:|---|
| `category_name_conflict` | `409` | Nombre normalizado duplicado para el mismo usuario y tipo |
| `category_not_deleted` | `409` | Intento de restaurar una categoría activa |
| `category_not_found` | `404` | Categoría inexistente, eliminada en flujo normal o ajena |
| validación Pydantic | `422` | Nombre vacío, tipo inválido, color inválido o body inválido |

## Criterios de aceptación

- [ ] Los endpoints están bajo `/api/v1/transactions/categories`.
- [ ] Todos los endpoints requieren un usuario activo y con email verificado.
- [ ] El backend nunca acepta `user_id` desde el request body.
- [ ] Un usuario no puede consultar, editar, eliminar ni restaurar categorías de otro.
- [ ] Crear una categoría válida responde `201` y la persiste.
- [ ] `income` y `expense` son los únicos tipos permitidos.
- [ ] El tipo de una categoría no puede editarse.
- [ ] El nombre se limpia y compara sin distinguir mayúsculas o espacios redundantes.
- [ ] No existen duplicados por usuario, tipo y nombre normalizado.
- [ ] El color se persiste como token permitido, no como clase CSS.
- [ ] El listado filtra por tipo, excluye eliminadas por defecto y usa cursor opaco.
- [ ] Eliminar asigna `deleted_at` y no borra físicamente.
- [ ] Restaurar una categoría eliminada conserva su identidad.
- [ ] Los errores de dominio usan códigos estables.
- [ ] Existe una migración Alembic reversible.
- [ ] Ruff y Pytest pasan.

## Paso 1 - Inspección inicial

Revisar antes de cambiar código:

```text
docs/financial-contract.md
docs/product-domains.md
Backend/app/api/router.py
Backend/app/database/models.py
Backend/app/database/session.py
Backend/app/modules/auth/dependencies.py
Backend/app/modules/transactions/router.py
Backend/migrations/env.py
Backend/migrations/versions/
Backend/tests/test_auth_register.py
frontend/apps/shell/src/configuracion/ConfiguracionPage.tsx
```

Ejecutar la línea base:

```powershell
cd F:\Code\Finance-Ready\Backend
uv run ruff check .
uv run pytest
```

Documentar cualquier fallo preexistente antes de implementar.

## Paso 2 - Crear el modelo del dominio

Crear:

```text
Backend/app/modules/transactions/models.py
```

Implementar `FinancialCategory` con tabla `financial_categories` y los campos definidos en
esta HU.

Decisiones:

- Mantener el modelo en el módulo `transactions`, no agregarlo al archivo central
  `Backend/app/database/models.py`.
- Agregar foreign key hacia `users.id` sin borrado en cascada.
- Agregar constraint para `income` y `expense`.
- Agregar unique constraint para `(user_id, type, normalized_name)`.
- Agregar índice de consulta sobre `(user_id, type, deleted_at)`.
- Usar timestamps timezone-aware en UTC.
- Importar el modelo desde `Backend/migrations/env.py` para poblar `SQLModel.metadata`.

No mover los modelos existentes de auth dentro de esta HU.

## Paso 3 - Crear schemas y normalización

Crear:

```text
Backend/app/modules/transactions/schemas.py
```

Incluir schemas separados para:

```text
CategoryCreate
CategoryUpdate
CategoryResponse
CategoryListResponse
DomainErrorDetail
```

Crear enums string para tipo y color. La función de normalización debe ser única y
determinista; no duplicarla entre schema y servicio.

No incluir `user_id` en schemas públicos de creación o actualización.

## Paso 4 - Implementar servicio de categorías

Crear:

```text
Backend/app/modules/transactions/service.py
```

Implementar funciones para:

1. Crear una categoría del usuario autenticado.
2. Listar categorías activas o administrativas.
3. Obtener una categoría activa por ID y ownership.
4. Actualizar nombre o color.
5. Asignar `deleted_at`.
6. Restaurar una categoría eliminada.
7. Traducir conflictos de integridad concurrentes a `category_name_conflict`.
8. Codificar y validar el cursor opaco sin aceptar orden arbitrario del cliente.

La consulta por ID debe incluir `user_id` en el mismo predicado; no consultar primero y
validar ownership después.

## Paso 5 - Implementar router protegido

Reemplazar el placeholder de:

```text
Backend/app/modules/transactions/router.py
```

Mantener el registro existente en `Backend/app/api/router.py` y agregar las rutas de esta HU
con:

```python
current_user: User = Depends(get_current_user)
session: Session = Depends(get_session)
```

Usar response models explícitos y los códigos HTTP establecidos. El router traduce errores
de dominio a HTTP; el servicio no debe depender de `HTTPException`.

No conservar `GET /api/v1/transactions` devolviendo una lista vacía como si fuera un
historial real. Si se necesita preservar temporalmente la ruta, debe responder un estado de
módulo explícito o quedar para la siguiente HU sin simular datos.

## Paso 6 - Crear migración Alembic

Crear una revisión nueva en:

```text
Backend/migrations/versions/
```

La migración debe:

1. Crear `financial_categories`.
2. Crear foreign key, primary key, check y unique constraints con nombres explícitos.
3. Crear los índices de ownership y consulta.
4. Usar `DateTime(timezone=True)` para timestamps.
5. Implementar downgrade en orden inverso.

Revisar manualmente la migración; no aceptar autogeneración sin inspección.

## Paso 7 - Agregar tests

Crear:

```text
Backend/tests/test_transaction_categories.py
```

Cubrir como mínimo:

- `401` sin token.
- `403` para usuario inactivo o no verificado mediante la dependencia existente.
- Creación válida `201` para `income` y `expense`.
- Rechazo de tipo y color inválidos.
- Limpieza de espacios del nombre.
- Conflicto por mayúsculas o espacios equivalentes.
- Mismo nombre permitido entre tipos distintos.
- Mismo nombre permitido para usuarios distintos.
- Listado aislado por usuario y filtro por tipo.
- Cursor estable y `limit` máximo.
- Detalle, edición y eliminación de recurso propio.
- `404` para operaciones sobre recurso ajeno.
- Tipo inmutable en PATCH.
- Eliminación lógica verificable en sesión.
- Exclusión de eliminadas en consultas normales.
- Inclusión administrativa con `include_deleted=true`.
- Restauración correcta y conflicto al restaurar una activa.

Los tests deben importar el modelo de categorías antes de ejecutar
`SQLModel.metadata.create_all()` para que la tabla exista en SQLite.

## Validaciones técnicas

```powershell
cd F:\Code\Finance-Ready\Backend
uv run ruff check .
uv run pytest
```

Validar migraciones contra PostgreSQL, no únicamente SQLite:

```powershell
cd F:\Code\Finance-Ready
docker compose up -d postgres

cd F:\Code\Finance-Ready\Backend
uv run alembic upgrade head
uv run alembic downgrade -1
uv run alembic upgrade head
```

No ejecutar `docker compose down -v` como parte de esta HU porque elimina datos locales.

## Validación manual

Con PostgreSQL y backend disponibles, abrir:

```text
http://localhost:8000/docs
```

Validar con dos usuarios activos y verificados:

1. Crear una categoría `expense` para el usuario A.
2. Listarla y editar su nombre y color.
3. Confirmar que el usuario B no puede obtenerla ni modificarla.
4. Eliminarla y confirmar que desaparece del listado normal.
5. Listar con `include_deleted=true` y confirmar `deleted_at`.
6. Restaurarla y confirmar que conserva el mismo ID.
7. Intentar crear un duplicado cambiando mayúsculas o espacios y confirmar `409`.

## Cierre de HU

- [ ] Todos los criterios de aceptación están satisfechos.
- [ ] El modelo permanece dentro del dominio `transactions`.
- [ ] La migración upgrade/downgrade fue revisada y validada en PostgreSQL.
- [ ] Los tests prueban ownership con al menos dos usuarios.
- [ ] No se introdujeron importes, monedas ni movimientos antes de su HU.
- [ ] No se modificaron fixtures o comportamiento frontend.
- [ ] `uv run ruff check .` pasa o el fallo está documentado.
- [ ] `uv run pytest` pasa o el fallo está documentado.
- [ ] La validación manual fue realizada o su brecha quedó documentada.

## Riesgo residual

- Las categorías predeterminadas todavía son fixtures de frontend; no se crearán en backend
  hasta definir catálogo inicial, localización y estrategia de onboarding.
- Cuando existan movimientos, eliminar una categoría deberá conservar referencias históricas
  e impedir su asignación a movimientos nuevos.
- El contrato estructurado de errores se aplicará primero a este dominio; auth todavía usa
  mensajes `detail` simples y su unificación queda fuera de alcance.
- La paginación por cursor debe reutilizar una utilidad compartida solo después de existir un
  segundo consumidor real; esta HU no debe crear una abstracción global prematura.
