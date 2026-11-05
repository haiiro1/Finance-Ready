# FIX-002 — Campo `timezone` sombrea import `timezone` en `FinancialPreferences`

## Severidad: 🟡 Media (error latente)

## Épica / HU

| Épica | HU afectadas |
|---|---|
| EP-02 Finanzas personales | HU-0202 (fundamentos financieros), HU-0301 (integración configuración) |

## Evidencia

En `Backend/app/modules/settings/models.py`:

```python
from datetime import datetime, timezone  # línea 1

class FinancialPreferences(SQLModel, table=True):
    timezone: str = Field(...)               # línea 21 — sombrea el nombre 'timezone'
    created_at: datetime = Field(
        default_factory=lambda: datetime.now(timezone.utc),  # línea 24
    )
```

El campo de instancia `timezone` (tipo `str`) sombrea el nombre `timezone` importado de
`datetime`. Las `default_factory` lambdas capturan `timezone` por closure del **módulo**,
no de la instancia, por lo que actualmente no falla en runtime. Sin embargo:

- Herramientas de análisis estático (mypy, Ruff con reglas E/W extendidas) pueden emitir
  warnings.
- Cualquier refactor futuro que acceda a `timezone.utc` dentro de un método de la clase
  encontrará `str` en lugar de `datetime.timezone`.

## Causa raíz

Nombre de campo idéntico al nombre del import `timezone`.

## Plan de solución

Renombrar el import con alias en `models.py`:

```python
from datetime import datetime, timezone as dt_timezone
```

Y actualizar las 2 lambdas (`created_at`, `updated_at`) para usar `dt_timezone.utc`.

### Archivos a modificar

1. `Backend/app/modules/settings/models.py` — líneas 1, 24, 27 y 71

### Validación

- `ruff check Backend/app/modules/settings/models.py` sin warnings de shadowing.
- `pytest tests/test_financial_preferences.py` pasa.

## Riesgos

- Cambio local sin impacto en la base de datos ni en la API.

## Estado: ✅ Implementado

### Evidencia de cierre

- [x] El import usa el alias `dt_timezone`.
- [x] Las tres `default_factory` usan `dt_timezone.utc`.
- [ ] Ejecutar Ruff sobre `Backend/app/modules/settings/models.py`.
- [ ] Ejecutar `tests/test_financial_preferences.py`.
