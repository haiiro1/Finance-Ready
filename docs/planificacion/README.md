# Planificación

Este directorio agrupa trabajo futuro e historias existentes por épica, siguiendo una
estructura similar a la de `mvp-valetra`. Las HUs históricas fueron reorganizadas sin
renumerarlas ni cambiar su identidad.

## Convención

```text
ep-XX-<slug>/
  README.md                  # objetivo, mapa de HUs, dependencias y riesgos
  terminado/                 # HUs implementadas o históricas ya completadas
    hu-XXXX-<slug>.md
    fix-NNN-<slug>.md         # correcciones cerradas de la épica
  no-terminado/              # HUs planificadas que todavía no están completas
    hu-XXXX-<slug>.md
  plan-<tema>.md             # decisión o plan transversal compartido
```

La numeración canónica está en [`docs/hu-numbering.md`](../hu-numbering.md).

## Épicas

- [EP-00 — Fundaciones técnicas](ep-00-fundaciones-tecnicas/README.md)
- [EP-01 — Identidad y experiencia base](ep-01-identidad-experiencia-base/README.md)
- [EP-02 — Finanzas personales](ep-02-finanzas-personales/README.md)

## Regla de mantenimiento

- El código y los contratos canónicos mandan sobre planes antiguos.
- Una HU debe actualizar su estado cuando se implemente o descarte.
- Al completar una HU, mover su documento de `no-terminado/` a `terminado/` y actualizar los
  enlaces del `README.md` de la épica.
- Al cerrar un FIX, moverlo a `terminado/` de la épica dueña, registrar su evidencia y enlazarlo
  desde otras épicas afectadas sin duplicar el documento.
- Las notas técnicas de procesos implementados viven en `docs/Procesos/`, no en esta
  carpeta.
- No presentar una capacidad planificada como comportamiento existente.
