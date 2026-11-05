# FIX-007 — Makefile con caracteres mojibake en texto de ayuda

## Severidad: 🟢 Baja (cosmético)

## Épica / HU

| Épica | HU afectadas |
|---|---|
| EP-00 Fundaciones técnicas | HU-0013 (documentación inicial) |

## Evidencia

Documentado en `00-overview.md` § Drift conocido:

> El `Makefile` contiene caracteres mojibake visibles en parte de la ayuda. Los targets
> siguen siendo la fuente operativa, pero el texto de ayuda puede renderizarse mal.

## Causa raíz

Probable edición con encoding incorrecto o conversión de charset.

## Plan de solución

Abrir `Makefile` con UTF-8 y corregir los caracteres mojibake en las líneas de ayuda.

### Archivos a modificar

1. `Makefile` (raíz del proyecto)

### Validación

- `make help` muestra texto legible sin artefactos de codificación.

## Riesgos

- Solo cosmético. Los targets operativos funcionan correctamente.

## Estado: ✅ Implementado

### Evidencia de cierre

- [x] El bloque de ayuda usa caracteres ASCII estables.
- [x] No quedan las secuencias mojibake conocidas en `Makefile`.
- [ ] Ejecutar `make help` en un entorno con Make disponible y revisar su salida.
