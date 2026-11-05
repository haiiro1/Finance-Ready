# FIX-004 — Placeholder routers sin autenticación ni ownership

## Severidad: 🟢 Baja (diseño incompleto, no bug productivo)

## Épica / HU

| Épica | HU afectadas |
|---|---|
| EP-02 Finanzas personales | Previo a cualquier HU que implemente `subscriptions`, `reports`, `notifications` |

## Evidencia

Los módulos `subscriptions`, `reports` y `notifications` exponen endpoints GET sin
autenticación:

| Archivo | Endpoint expuesto |
|---|---|
| `Backend/app/modules/subscriptions/router.py` | `GET /api/v1/subscriptions` |
| `Backend/app/modules/reports/router.py` | `GET /api/v1/reports` |
| `Backend/app/modules/notifications/router.py` | `GET /api/v1/notifications` |

Todos retornan `[]` como lista vacía. No tienen `Depends(get_current_user)` ni
`Depends(get_financial_user)`.

## Causa raíz

Son placeholders creados durante el scaffolding inicial. El overview (`00-overview.md`)
los documenta como "endpoints placeholder de estado/mensaje".

## Plan de solución

Dos opciones:

### Opción A: Agregar dependencia de autenticación (preferida)

Agregar `Depends(get_financial_user)` a cada endpoint placeholder para que sean
consistentes con la seguridad del resto de la API.

### Opción B: Eliminar los placeholders

Si no se necesitan en la etapa actual, eliminar los módulos y sus registros en
`api/router.py`.

### Archivos a modificar

1. `Backend/app/modules/subscriptions/router.py`
2. `Backend/app/modules/reports/router.py`
3. `Backend/app/modules/notifications/router.py`
4. (Opción B) `Backend/app/api/router.py` — remover imports e `include_router`

### Validación

- Si Opción A: verificar que `GET /api/v1/subscriptions` sin Bearer devuelve 401.
- Si Opción B: verificar que la app inicia sin errores de importación.

## Riesgos

- No hay datos sensibles expuestos actualmente (retornan `[]`).
- Sin este fix, las rutas están accesibles sin autenticación en entornos desplegados.

## Estado: ✅ Implementado

### Evidencia de cierre

- [x] `subscriptions`, `reports` y `notifications` declaran `Depends(get_financial_user)` a nivel
  de router.
- [ ] Confirmar `401` sin Bearer en los tres endpoints.
- [ ] Confirmar `200` con una sesión válida.
