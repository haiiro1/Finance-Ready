# FIX-005 — `FinancialPreferences.timezone` colisiona con `FinancialAuditEvent.occurred_at`

## Severidad: 🟡 Media (error latente en `FinancialAuditEvent`)

## Épica / HU

| Épica | HU afectadas |
|---|---|
| EP-02 Finanzas personales | HU-0202 (fundamentos y auditoría) |

## Evidencia

En `Backend/app/modules/settings/models.py`, línea 71:

```python
class FinancialAuditEvent(SQLModel, table=True):
    ...
    occurred_at: datetime = Field(
        default_factory=lambda: datetime.now(timezone.utc), nullable=False
    )
```

Este modelo está en el mismo archivo donde `timezone` se importa de `datetime` (línea 1).
A nivel de módulo, `timezone` **no** está sombreado por el campo de
`FinancialPreferences` — el campo solo sombrearía dentro de métodos de esa clase. Así que
`FinancialAuditEvent.occurred_at` funciona correctamente.

**Este es un false-positive del FIX-002** a nivel de auditoría, pero se documenta como
confirmación de que `FinancialAuditEvent` no tiene el problema.

## Estado: ✅ Sin acción requerida

El campo `timezone` de `FinancialPreferences` no afecta a `FinancialAuditEvent` porque
son clases independientes. El import `timezone` del módulo sigue accesible para ambas.

### Evidencia de cierre

- [x] Se confirmó que el supuesto conflicto entre clases era un falso positivo.
- [x] FIX-002 usa ahora `dt_timezone`, eliminando también la ambigüedad nominal del archivo.
