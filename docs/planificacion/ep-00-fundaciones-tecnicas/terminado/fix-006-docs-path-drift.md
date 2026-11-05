# FIX-006 — Drift documentado: rutas con `F:\` en documentación

## Severidad: 🟢 Baja (documental)

## Épica / HU

| Épica | HU afectadas |
|---|---|
| EP-00 Fundaciones técnicas | HU-0013 (documentación inicial) |

## Evidencia

Documentado en `00-overview.md` § Drift conocido:

> Varios ejemplos en `README.md`, `Backend/README.md` y `docs/local-setup.md` usan
> `F:\Code\Finance-Ready`; el workspace actual está en `D:\Code\Finance-Ready`.

## Causa raíz

El proyecto migró de drive sin actualizar toda la documentación.

## Plan de solución

Buscar y reemplazar `F:\Code\Finance-Ready` → `D:\Code\Finance-Ready` o convertir a
rutas relativas en:

1. `README.md`
2. `Backend/README.md`
3. `docs/local-setup.md`

### Validación

- `grep -r "F:\\\\Code" docs/ README.md Backend/README.md` no devuelve resultados.

## Riesgos

- Solo afecta documentación; los targets del `Makefile` usan rutas relativas.

## Estado: ✅ Implementado y comprobado

### Evidencia de cierre

- [x] `README.md`, `Backend/README.md` y `docs/local-setup.md` usan el workspace `D:\Code\Finance-Ready`.
- [x] La búsqueda literal de `F:\Code\Finance-Ready` no devuelve resultados en esos archivos.
