# FIX-008 — `gmail` module vacío registrado pero sin ruta

## Severidad: 🟢 Baja (código muerto)

## Épica / HU

| Épica | HU afectadas |
|---|---|
| EP-00 Fundaciones técnicas | Mantenimiento técnico sin HU propia |

## Evidencia

El directorio `Backend/app/modules/gmail/` existe con solo un `__init__.py` vacío. No
tiene `router.py` ni ningún otro archivo. **No está registrado** en `api/router.py`.

## Causa raíz

Restos de un scaffolding o exploración que no fue completado ni limpiado.

## Plan de solución

Eliminar `Backend/app/modules/gmail/` completamente (incluido `__init__.py`).

### Validación

- La aplicación inicia sin errores de importación.
- No hay importaciones de `app.modules.gmail` en el codebase.

## Riesgos

- Ninguno. No hay dependencias sobre este módulo.

## Estado: ✅ Implementado

### Evidencia de cierre

- [x] `Backend/app/modules/gmail/` ya no existe.
- [x] No existen imports de `app.modules.gmail`.
- [ ] Iniciar la aplicación para confirmar el registro completo de routers.
