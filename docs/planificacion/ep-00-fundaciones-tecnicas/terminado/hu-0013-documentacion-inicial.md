# HU-0013 — Crear documentacion inicial del proyecto

## Objetivo

Crear y ordenar la documentacion tecnica inicial de Finance Ready para facilitar onboarding, ejecucion local, mantenimiento y comprension de la arquitectura actual.

Esta HU es de documentacion. No debe modificar comportamiento de backend, frontend, Docker, dependencias ni flujos funcionales salvo que se detecte un error documental evidente que impida seguir el setup.

## Criterios de aceptacion

- [ ] `README.md` actualizado con informacion tecnica vigente.
- [ ] Setup local documentado para Docker, backend y frontend.
- [ ] Comandos principales documentados.
- [ ] Arquitectura documentada con estructura real del repositorio.

## Paso 1 - Inspeccion inicial

La IA ejecutora debe revisar estos archivos antes de editar documentacion:

```text
README.md
Makefile
docker-compose.yml
.env.example
Backend/.env.example
Backend/pyproject.toml
Backend/app/main.py
Backend/app/api/router.py
Backend/app/core/config.py
Backend/app/modules/
Backend/tests/
frontend/package.json
frontend/pnpm-workspace.yaml
frontend/apps/shell/package.json
frontend/apps/shell/.env.example
frontend/apps/
frontend/packages/
.agents/finance-ready-ai-context/01-project-overview.md
.agents/finance-ready-ai-context/02-architecture.md
.agents/finance-ready-ai-context/04-engineering-rules.md
```

Confirmar estado del repositorio:

```powershell
cd F:\Code\Finance-Ready
git status --short
```

Si existen cambios locales no relacionados, no revertirlos. Trabajar solo sobre los archivos de documentacion necesarios.

## Paso 2 - Definir alcance documental

El documento principal a actualizar es:

```text
README.md
```

Si el `README.md` ya contiene una seccion valida, actualizarla en vez de duplicarla.

Se permite crear documentos adicionales bajo `docs/` solo si el `README.md` queda demasiado extenso o si mejora la mantenibilidad. Opcion recomendada para esta HU:

```text
docs/architecture.md
docs/local-setup.md
```

Si se crean documentos adicionales, el `README.md` debe enlazarlos claramente.

No crear documentacion de funcionalidades futuras como si ya existieran. Roadmap y dominios preparados deben quedar marcados como estado actual o planificado segun corresponda.

## Paso 3 - Actualizar README principal

Revisar y actualizar:

```text
README.md
```

Debe incluir, como minimo:

- Nombre del proyecto: `Finance Ready`.
- Descripcion breve del producto.
- Aclaracion de que no es un expense tracker generico.
- Stack tecnico vigente.
- Estructura principal del repositorio.
- Setup local resumido.
- Comandos principales.
- URLs locales.
- Referencias a documentacion adicional si existe.

La descripcion debe mantener el foco del producto:

- debts,
- installments,
- cards,
- billing cycles,
- loans between people,
- shared subscriptions,
- financial costs,
- future projections.

No declarar como implementadas funcionalidades que solo son prioridad MVP o carpetas preparadas.

## Paso 4 - Documentar setup local

El setup local debe cubrir tres caminos:

1. Entorno completo con Docker Compose.
2. Backend local.
3. Frontend local.

Para Docker Compose, documentar:

```powershell
cd F:\Code\Finance-Ready
copy .env.example .env
docker compose up -d --build
docker compose ps
```

URLs esperadas:

```text
Frontend:      http://localhost:5173
Backend docs:  http://localhost:8000/docs
Backend API:   http://localhost:8000/api/v1
Healthcheck:   http://localhost:8000/api/v1/health
PostgreSQL:    localhost:5432
```

Para backend local, documentar:

```powershell
cd F:\Code\Finance-Ready\Backend
copy .env.example .env.dev
uv sync --dev
uv run uvicorn app.main:app --reload
```

Validaciones backend:

```powershell
cd F:\Code\Finance-Ready\Backend
uv run ruff check .
uv run pytest
```

Para frontend local, documentar:

```powershell
cd F:\Code\Finance-Ready\frontend\apps\shell
copy .env.example .env
```

```powershell
cd F:\Code\Finance-Ready\frontend
pnpm.cmd install
pnpm.cmd dev:shell
```

Validaciones frontend:

```powershell
cd F:\Code\Finance-Ready\frontend
pnpm.cmd lint
pnpm.cmd format:check
pnpm.cmd build
```

Si algun archivo `.env.example` esperado no existe, no inventar su contenido sin inspeccionar la configuracion real. Documentar el estado real y corregir solo si el setup existente lo requiere dentro del alcance.

## Paso 5 - Documentar comandos principales

Revisar:

```text
Makefile
frontend/package.json
Backend/pyproject.toml
```

Documentar comandos directos y comandos Make.

Comandos directos minimos:

```powershell
docker compose up -d --build
docker compose down
docker compose ps
docker compose logs -f backend
docker compose logs -f frontend
docker compose logs -f postgres
```

```powershell
cd F:\Code\Finance-Ready\Backend
uv run ruff check .
uv run pytest
uv run uvicorn app.main:app --reload
```

```powershell
cd F:\Code\Finance-Ready\frontend
pnpm.cmd dev:shell
pnpm.cmd lint
pnpm.cmd format:check
pnpm.cmd build
```

Comandos Make a documentar si existen en el `Makefile`:

```powershell
make help
make check-env
make build
make up
make down
make ps
make logs
make backend-lint
make backend-test
make frontend-lint
make frontend-format-check
make frontend-build
make validate
```

Tambien documentar comandos con variable `S` si el `Makefile` los mantiene:

```powershell
make up-service S=backend
make logs-service S=backend
make shell S=backend
```

No documentar `make nuke` como comando recomendado de onboarding. Si se menciona, debe quedar bajo una advertencia clara porque elimina volumenes e imagenes.

## Paso 6 - Documentar arquitectura

La documentacion de arquitectura debe reflejar el estado real:

Backend:

- Vive en `Backend/`.
- Stack: Python 3.12, FastAPI, SQLModel, PostgreSQL, Alembic, Pydantic Settings, Ruff, Pytest, uv.
- `Backend/app/main.py` crea la app FastAPI, aplica CORS y registra router.
- `Backend/app/api/router.py` centraliza rutas bajo `/api/v1`.
- `Backend/app/modules/` contiene dominios.
- `Backend/migrations/` contiene migraciones Alembic.
- `Backend/tests/` contiene tests.

Dominios registrados esperados:

```text
health
auth
banks
cards
transactions
loans
subscriptions
reports
notifications
```

Frontend:

- Vive en `frontend/`.
- Stack: Vite, React, TypeScript, Tailwind CSS, pnpm workspaces.
- `frontend/apps/shell` es la app funcional actual.
- `frontend/apps/` contiene shells o carpetas de dominio.
- `frontend/packages/shared-types` contiene contratos TypeScript compartidos.
- `frontend/packages/ui-kit` contiene UI compartida.

Apps frontend esperadas:

```text
shell
dashboard
finanzas
bancos-tarjetas
prestamos-deudas
suscripciones
reportes
configuracion
```

Infraestructura:

- Docker Compose levanta `postgres`, `backend` y `frontend`.
- PostgreSQL usa imagen `postgres:16-alpine`.
- Backend depende de PostgreSQL saludable.
- Frontend depende del backend saludable.

Reglas arquitectonicas que deben quedar visibles:

- Las rutas backend deben mantenerse bajo `/api/v1`.
- La logica de dominio debe vivir en `Backend/app/modules/`.
- Los contratos frontend compartidos pertenecen a `frontend/packages/shared-types`.
- La UI compartida pertenece a `frontend/packages/ui-kit`.
- No mezclar logica financiera entre dominios sin una razon arquitectonica explicita.

## Paso 7 - Documentar variables de entorno

Revisar:

```text
.env.example
Backend/.env.example
frontend/apps/shell/.env.example
docker-compose.yml
```

Documentar solo variables reales y necesarias para desarrollo local.

Separar por contexto:

- Raiz: variables usadas por Docker Compose.
- Backend: variables usadas por Pydantic Settings o runtime local.
- Frontend shell: variables `VITE_*`.

Reglas:

- No exponer secretos reales.
- No copiar valores de `.env` si existe localmente.
- Usar ejemplos desde `.env.example`.
- Aclarar que `.env` no debe versionarse.

## Paso 8 - Revisar consistencia y evitar duplicacion

Antes de cerrar, comprobar:

- El `README.md` no contradice `docker-compose.yml`.
- Los comandos documentados existen en `Makefile` o `package.json`.
- Las rutas mencionadas existen.
- Las URLs usan los puertos configurados por defecto.
- El estado de apps frontend diferencia app funcional de carpetas preparadas.
- Los dominios backend documentados coinciden con `Backend/app/modules/` y el router real.
- No hay referencias a Gemini como agente implementador del proyecto.
- No hay instrucciones de setup incompatibles con PowerShell en Windows.

Si se agregan documentos en `docs/`, enlazarlos desde `README.md` y evitar repetir grandes bloques completos en ambos lugares.

## Paso 9 - Validaciones tecnicas

Como esta HU modifica documentacion, la validacion principal es documental.

Ejecutar inspecciones de consistencia:

```powershell
cd F:\Code\Finance-Ready
git status --short
```

```powershell
cd F:\Code\Finance-Ready
make help
```

Si `make` no esta disponible en el entorno local, documentar esa limitacion en el cierre de la HU y validar comandos directos por inspeccion.

Si la IA ejecutora modifica solo archivos Markdown, no es obligatorio ejecutar suites completas. Sin embargo, si actualiza comandos o detecta riesgo de desalineacion, ejecutar:

```powershell
cd F:\Code\Finance-Ready\Backend
uv run ruff check .
uv run pytest
```

```powershell
cd F:\Code\Finance-Ready\frontend
pnpm.cmd lint
pnpm.cmd format:check
pnpm.cmd build
```

No afirmar que estas validaciones pasaron si no fueron ejecutadas.

## Paso 10 - Validacion manual

Revisar manualmente el Markdown generado:

- Abrir `README.md`.
- Confirmar que un desarrollador nuevo puede identificar requisitos, setup y comandos.
- Confirmar que los bloques de PowerShell son copiables.
- Confirmar que rutas y nombres de servicios coinciden con el repo.
- Confirmar que la arquitectura se entiende sin leer el codigo completo.
- Confirmar que los documentos adicionales en `docs/`, si existen, estan enlazados desde `README.md`.

Validar que la documentacion no prometa:

- autenticacion completa si solo hay estado inicial,
- microfrontends funcionales si solo existen carpetas base,
- modulos financieros productivos si solo hay endpoints iniciales,
- integraciones externas no presentes en el repositorio.

## Cierre de HU

Marcar la HU como completa solo si:

- `README.md` fue revisado y actualizado.
- El setup con Docker Compose esta documentado.
- El setup backend local esta documentado.
- El setup frontend local esta documentado.
- Los comandos principales directos estan documentados.
- Los comandos principales del `Makefile` estan documentados o justificados si se omiten.
- La arquitectura backend, frontend e infraestructura esta documentada.
- Las variables de entorno estan explicadas sin exponer secretos.
- La documentacion diferencia estado actual, carpetas preparadas y roadmap.
- Los documentos nuevos bajo `docs/`, si existen, estan enlazados desde `README.md`.
- `git status --short` fue revisado antes del cierre.
- Cualquier validacion no ejecutada queda declarada explicitamente.

## Riesgo residual

Esta HU crea la base documental inicial. No debe convertirse en redisenio de arquitectura, reorganizacion de carpetas, cambio de scripts, instalacion de dependencias ni implementacion funcional.

Riesgos que pueden quedar fuera de alcance:

- La documentacion puede quedar desactualizada si futuras HUs modifican comandos o servicios.
- Puede faltar documentacion profunda por dominio financiero.
- Puede faltar documentacion de despliegue productivo.
- Puede faltar documentacion de decisiones tecnicas formales tipo ADR.

Si durante la ejecucion se detecta deuda documental mayor, crear HUs separadas para:

- documentacion de dominios financieros,
- documentacion de API,
- documentacion de base de datos y migraciones,
- documentacion de despliegue,
- documentacion de decisiones arquitectonicas.
