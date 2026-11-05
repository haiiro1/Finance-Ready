# EP-00 — Fundaciones técnicas

## Objetivo

Agrupar las historias históricas que establecieron configuración, estilos, componentes,
persistencia, healthchecks, tooling y documentación inicial del proyecto.

Esta carpeta preserva los documentos originales; moverlos no cambia sus identificadores ni
afirma que todos sus checklists hayan sido revalidados contra el estado actual.

## HUs terminadas

- [HU-0007 — Configurar variables de entorno](terminado/hu-0007-variables-entorno.md)
- [HU-0008 — Configurar TailwindCSS](terminado/hu-0008-tailwindcss.md)
- [HU-0009 — Crear UI Kit compartido](terminado/hu-0009-ui-kit-compartido.md)
- [HU-0010 — Configurar SQLModel y Alembic](terminado/hu-0010-sqlmodel-alembic.md)
- [HU-0011 — Configurar healthcheck API](terminado/hu-0011-healthcheck-api.md)
- [HU-0012 — Configurar linting y testing base](terminado/hu-0012-linting-testing-base.md)
- [HU-0013 — Crear documentación inicial](terminado/hu-0013-documentacion-inicial.md)

## HUs no terminadas

No hay HUs sin terminar registradas en esta épica.

## Fixes terminados

- [FIX-001 — Verificación de `hmac.new`](terminado/fix-001-hmac-new-attributeerror.md)
- [FIX-006 — Rutas documentales del workspace](terminado/fix-006-docs-path-drift.md)
- [FIX-007 — Mojibake del Makefile](terminado/fix-007-makefile-mojibake.md)
- [FIX-008 — Módulo Gmail sin consumidores](terminado/fix-008-gmail-module-dead-code.md)

## Alcance histórico

- Entorno local y variables.
- Tailwind y UI Kit.
- SQLModel, PostgreSQL y Alembic.
- Healthcheck del backend.
- Ruff, Pytest y scripts base.
- Documentación inicial del repositorio.

## Regla de mantenimiento

Estas HUs describen decisiones históricas. Si una instrucción operativa diverge del código,
prevalecen `README.md`, `docs/local-setup.md`, el `Makefile` y la implementación actual. La
HU debe registrar el drift en vez de reescribir historia silenciosamente.
