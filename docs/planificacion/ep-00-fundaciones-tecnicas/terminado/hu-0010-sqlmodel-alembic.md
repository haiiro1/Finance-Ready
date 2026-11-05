# HU-0010 — Configurar SQLModel y Alembic

## Objetivo

Configurar soporte ORM con SQLModel y migraciones con Alembic para gestionar cambios de esquema de base de datos de forma trazable.

## Criterios de aceptacion

- [ ] SQLModel configurado
- [ ] Alembic configurado
- [ ] Primera migracion creada
- [ ] Migraciones ejecutan correctamente

## Paso 1 - Inspeccion inicial

La IA ejecutora debe revisar:

```text
Backend/pyproject.toml
Backend/alembic.ini
Backend/app/core/config.py
Backend/app/database/session.py
Backend/migrations/env.py
Backend/migrations/versions/
Backend/app/modules/
Backend/tests/
docker-compose.yml
Backend/.env.example
```

Confirmar que existen dependencias:

```powershell
cd F:\Code\Finance-Ready\Backend
uv run python -c "import sqlmodel, alembic; print('ok')"
```

## Paso 2 - Validar configuracion SQLModel

Revisar:

```text
Backend/app/database/session.py
```

Debe existir:

- `engine = create_engine(settings.database_url, pool_pre_ping=True)`
- `get_session()`
- `create_db_and_tables()` solo si se usa para desarrollo o tests.

Regla importante:

- En runtime con PostgreSQL real, el esquema debe gestionarse por Alembic, no por `SQLModel.metadata.create_all()` como mecanismo principal.

## Paso 3 - Crear un modelo inicial minimo

Para que Alembic pueda generar una primera migracion real, crear un modelo minimo y no financiero si no hay dominio persistente definido todavia.

Opcion recomendada:

```text
Backend/app/database/models.py
```

Modelo sugerido:

```py
from datetime import datetime, timezone

from sqlmodel import Field, SQLModel


class MigrationCheck(SQLModel, table=True):
    __tablename__ = "migration_checks"

    id: int | None = Field(default=None, primary_key=True)
    created_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc), nullable=False)
```

Motivo:

- Permite validar ORM y migraciones sin inventar reglas financieras.
- No introduce montos, monedas ni estados financieros prematuros.

Si el equipo prefiere una tabla de dominio real, debe estar respaldada por una HU funcional especifica y respetar reglas de dinero, fechas y ownership.

## Paso 4 - Registrar metadata para Alembic

Revisar:

```text
Backend/migrations/env.py
```

Debe importar los modelos antes de definir o usar `target_metadata`, por ejemplo:

```py
from app.database import models  # noqa: F401
from sqlmodel import SQLModel

target_metadata = SQLModel.metadata
```

La importacion es necesaria para que SQLModel registre tablas en metadata.

No dejar imports muertos sin justificacion; si Ruff marca el import, usar `# noqa: F401` con comentario breve si hace falta.

## Paso 5 - Validar configuracion Alembic

Revisar:

```text
Backend/alembic.ini
Backend/migrations/env.py
```

Debe cumplir:

- `script_location = migrations`
- `prepend_sys_path = .`
- `env.py` debe leer `settings.database_url`
- `config.set_main_option("sqlalchemy.url", settings.database_url)`
- `target_metadata = SQLModel.metadata`

No hardcodear credenciales productivas.

## Paso 6 - Crear primera migracion

Con PostgreSQL disponible, ejecutar:

```powershell
cd F:\Code\Finance-Ready\Backend
uv run alembic revision --autogenerate -m "create migration checks table"
```

Esto debe crear un archivo en:

```text
Backend/migrations/versions/
```

Validar que la migracion incluya:

- `op.create_table("migration_checks", ...)`
- `primary_key`
- columna `created_at`
- tipos compatibles con PostgreSQL

No aceptar una migracion vacia como cierre de HU.

## Paso 7 - Ejecutar migraciones

Levantar PostgreSQL si no esta activo:

```powershell
cd F:\Code\Finance-Ready
docker compose up -d postgres
```

Si hay conflicto de puerto local:

```powershell
$env:POSTGRES_PORT="55432"
docker compose up -d postgres
```

Ejecutar migracion:

```powershell
cd F:\Code\Finance-Ready\Backend
uv run alembic upgrade head
```

Verificar estado:

```powershell
uv run alembic current
```

Validar tabla en PostgreSQL:

```powershell
docker exec finance_ready_postgres psql -U finance -d finance_ready -c "\dt"
```

Debe aparecer:

```text
migration_checks
alembic_version
```

## Paso 8 - Agregar tests minimos

Crear o actualizar tests backend para validar configuracion sin depender de datos financieros.

Archivo sugerido:

```text
Backend/tests/test_database_config.py
```

Validaciones sugeridas:

- `settings.database_url` no esta vacio.
- `engine` existe.
- `SQLModel.metadata.tables` contiene `migration_checks` despues de importar modelos.

Evitar tests que dependan de PostgreSQL real si la suite local actual no lo requiere.

## Paso 9 - Validaciones tecnicas

Ejecutar:

```powershell
cd F:\Code\Finance-Ready\Backend
uv run ruff check .
uv run pytest
uv run alembic upgrade head
uv run alembic current
```

Si se modifico Docker Compose o variables:

```powershell
cd F:\Code\Finance-Ready
docker compose config
```

## Paso 10 - Validacion manual

Con PostgreSQL levantado:

```powershell
docker compose ps
docker exec finance_ready_postgres psql -U finance -d finance_ready -c "\dt"
```

Resultado esperado:

- PostgreSQL `healthy`.
- Migracion aplicada.
- Tabla inicial creada.
- `alembic_version` contiene la revision actual.

## Cierre de HU

Marcar la HU como completa solo si:

- SQLModel esta configurado y registra metadata.
- Alembic lee la URL desde settings.
- Existe una migracion real en `Backend/migrations/versions/`.
- `uv run alembic upgrade head` ejecuta correctamente.
- `uv run alembic current` muestra la revision aplicada.
- `uv run ruff check .` pasa.
- `uv run pytest` pasa.

## Riesgos y reglas financieras

- No crear modelos financieros reales sin una HU de dominio.
- No usar `float` para montos.
- No introducir campos monetarios sin `Decimal`, precision explicita y moneda.
- No usar migraciones vacias para cerrar la HU.
- No usar `create_all()` como sustituto de migraciones en PostgreSQL.
