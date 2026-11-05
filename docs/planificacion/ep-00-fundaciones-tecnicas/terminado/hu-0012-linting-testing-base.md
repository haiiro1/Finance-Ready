# HU-0012 — Configurar linting y testing base

## Objetivo

Configurar validaciones automaticas de linting, formato y testing base para mantener calidad tecnica consistente en backend y frontend.

## Criterios de aceptacion

- [ ] Ruff configurado
- [ ] ESLint configurado
- [ ] Prettier configurado
- [ ] Pytest configurado
- [ ] Existe test inicial funcional
- [ ] Makefile configurado con menu de comandos

## Paso 1 - Inspeccion inicial

La IA ejecutora debe revisar:

```text
Backend/pyproject.toml
Backend/tests/
Backend/tests/test_health.py
Backend/tests/test_database_config.py
Makefile
frontend/package.json
frontend/pnpm-workspace.yaml
frontend/apps/shell/package.json
frontend/apps/shell/eslint.config.js
frontend/apps/shell/tsconfig.app.json
frontend/apps/shell/tsconfig.node.json
frontend/packages/ui-kit/package.json
frontend/packages/shared-types/package.json
```

Confirmar el estado actual de herramientas:

```powershell
cd F:\Code\Finance-Ready\Backend
uv run ruff --version
uv run pytest --version
```

```powershell
cd F:\Code\Finance-Ready\frontend
pnpm.cmd list eslint
pnpm.cmd list prettier
pnpm.cmd --filter shell exec eslint --version
```

Confirmar si Make esta disponible en el entorno local:

```powershell
make --version
```

Si alguna dependencia ya existe y funciona, no reinstalarla. Ajustar solo scripts o configuracion faltante.

## Paso 2 - Validar Ruff en backend

Revisar:

```text
Backend/pyproject.toml
```

Debe existir una configuracion equivalente a:

```toml
[tool.ruff]
line-length = 100
target-version = "py312"

[tool.ruff.lint]
select = ["E", "F", "W", "I"]
```

Requisitos:

- `ruff` debe estar disponible como dependencia de desarrollo.
- La configuracion debe vivir en `Backend/pyproject.toml`.
- No agregar reglas excesivamente amplias que obliguen a refactorizar codigo fuera del alcance de esta HU.
- Si ya existe configuracion funcional, conservarla.

## Paso 3 - Validar Pytest en backend

Revisar:

```text
Backend/pyproject.toml
Backend/tests/
```

Debe cumplirse:

- `pytest` existe como dependencia de desarrollo.
- La carpeta `Backend/tests/` existe.
- Hay al menos un test funcional.

Si no existe configuracion explicita de Pytest y la suite corre correctamente, no es obligatorio agregar configuracion extra.

Si hace falta configurar Pytest, usar `Backend/pyproject.toml`:

```toml
[tool.pytest.ini_options]
testpaths = ["tests"]
pythonpath = ["."]
```

No agregar dependencias externas innecesarias para tests basicos.

## Paso 4 - Validar test inicial funcional

Revisar tests existentes:

```text
Backend/tests/test_health.py
Backend/tests/test_database_config.py
```

Debe existir al menos un test que pueda ejecutarse con:

```powershell
cd F:\Code\Finance-Ready\Backend
uv run pytest
```

Opcion recomendada:

- Mantener `Backend/tests/test_health.py` como test inicial funcional si ya valida `GET /api/v1/health`.
- Mantener `Backend/tests/test_database_config.py` si ya valida configuracion de base de datos sin depender de PostgreSQL real.

Si no existe ningun test funcional, crear uno minimo:

```text
Backend/tests/test_health.py
```

Con una validacion equivalente a:

```py
from fastapi.testclient import TestClient

from app.main import app


client = TestClient(app)


def test_health_check() -> None:
    response = client.get("/api/v1/health")

    assert response.status_code == 200
    assert response.json()["status"] == "ok"
```

No crear tests que dependan de datos financieros o servicios externos para cerrar esta HU.

## Paso 5 - Validar ESLint en frontend

Revisar:

```text
frontend/package.json
frontend/apps/shell/package.json
frontend/apps/shell/eslint.config.js
```

Debe cumplirse:

- `eslint` instalado en el workspace que lo ejecuta.
- `frontend/apps/shell/package.json` tiene script:

```json
"lint": "eslint ."
```

- `frontend/package.json` tiene script de workspace:

```json
"lint": "pnpm -r lint"
```

Si hay paquetes del workspace sin script `lint`, decidir una de estas opciones:

### Opcion recomendada

Agregar scripts `lint` minimos a cada paquete que participa en `pnpm -r lint`, sin forzar reglas nuevas complejas.

### Opcion alternativa

Ajustar el script raiz para ejecutar lint solo donde existe configuracion real, por ejemplo:

```json
"lint": "pnpm --filter shell lint"
```

Preferir la opcion que preserve el comportamiento actual del monorepo con menor impacto.

## Paso 6 - Configurar Prettier

Revisar si existen:

```text
frontend/.prettierrc
frontend/.prettierignore
frontend/package.json
```

Si Prettier no esta instalado, instalarlo en el workspace frontend:

```powershell
cd F:\Code\Finance-Ready\frontend
pnpm.cmd add -D prettier
```

Agregar configuracion base:

```text
frontend/.prettierrc
```

Contenido sugerido:

```json
{
  "singleQuote": true,
  "semi": true,
  "trailingComma": "all",
  "printWidth": 100
}
```

Agregar ignore:

```text
frontend/.prettierignore
```

Contenido sugerido:

```text
node_modules
dist
.vite
.pnpm-store
pnpm-lock.yaml
```

Agregar scripts en `frontend/package.json`:

```json
"format": "prettier . --write",
"format:check": "prettier . --check"
```

No ejecutar formateo masivo si cambia demasiados archivos no relacionados. En ese caso, limitar el alcance o documentar la necesidad de una HU separada de formateo.

## Paso 7 - Validar integracion de scripts

Revisar que los comandos principales sean claros:

Backend:

```powershell
cd F:\Code\Finance-Ready\Backend
uv run ruff check .
uv run pytest
```

Frontend:

```powershell
cd F:\Code\Finance-Ready\frontend
pnpm.cmd lint
pnpm.cmd format:check
pnpm.cmd build
```

Si `pnpm.cmd lint` falla porque paquetes sin configuracion no tienen script, ajustar scripts del workspace segun el Paso 5.

## Paso 8 - Configurar Makefile

Revisar si existe:

```text
Makefile
```

Si no existe, crear un `Makefile` en la raiz del proyecto para centralizar comandos frecuentes.

El comando por defecto debe desplegar un menu de opciones:

```powershell
cd F:\Code\Finance-Ready
make
```

Debe ser equivalente a:

```powershell
make help
```

Formato esperado del menu:

```text
╔══════════════════════════════════════════════════════════╗
║              Finance Ready - Developer CLI              ║
╚══════════════════════════════════════════════════════════╝

  help                    Lista todos los comandos disponibles
  backend-lint            Ejecuta Ruff en Backend/
  backend-test            Ejecuta Pytest en Backend/
  frontend-lint           Ejecuta ESLint en frontend/
  frontend-format         Aplica Prettier en frontend/
  frontend-format-check   Verifica formato con Prettier en frontend/
  frontend-build          Compila el workspace frontend
  lint                    Ejecuta lint backend + frontend
  test                    Ejecuta tests backend
  format                  Aplica formato frontend
  validate                Ejecuta lint, tests, formato check y build

  Opciones:
    Sin opciones requeridas para esta HU.
```

Puede usar colores ANSI como mejora visual, pero el menu debe seguir siendo legible si la terminal no interpreta colores.

Targets minimos requeridos:

```makefile
.DEFAULT_GOAL := help

.PHONY: help backend-lint backend-test frontend-lint frontend-format frontend-format-check frontend-build lint test format validate

help:
	@printf "\033[0;36m╔══════════════════════════════════════════════════════════╗\033[0m\n"
	@printf "\033[0;36m║              Finance Ready - Developer CLI              ║\033[0m\n"
	@printf "\033[0;36m╚══════════════════════════════════════════════════════════╝\033[0m\n\n"
	@printf "  help                    Lista todos los comandos disponibles\n"
	@printf "  backend-lint            Ejecuta Ruff en Backend/\n"
	@printf "  backend-test            Ejecuta Pytest en Backend/\n"
	@printf "  frontend-lint           Ejecuta ESLint en frontend/\n"
	@printf "  frontend-format         Aplica Prettier en frontend/\n"
	@printf "  frontend-format-check   Verifica formato con Prettier en frontend/\n"
	@printf "  frontend-build          Compila el workspace frontend\n"
	@printf "  lint                    Ejecuta lint backend + frontend\n"
	@printf "  test                    Ejecuta tests backend\n"
	@printf "  format                  Aplica formato frontend\n"
	@printf "  validate                Ejecuta lint, tests, formato check y build\n\n"
	@printf "\033[0;33mOpciones:\033[0m\n"
	@printf "    Sin opciones requeridas para esta HU.\n"

backend-lint:
	cd Backend && uv run ruff check .

backend-test:
	cd Backend && uv run pytest

frontend-lint:
	cd frontend && pnpm.cmd lint

frontend-format:
	cd frontend && pnpm.cmd format

frontend-format-check:
	cd frontend && pnpm.cmd format:check

frontend-build:
	cd frontend && pnpm.cmd build

lint: backend-lint frontend-lint

test: backend-test

format: frontend-format

validate: backend-lint backend-test frontend-lint frontend-format-check frontend-build
```

Requisitos:

- Mantener comandos compatibles con Windows y PowerShell.
- No reemplazar los scripts propios de `package.json`; Make debe ser una capa de conveniencia.
- No agregar targets destructivos como limpieza de volumenes o borrado de dependencias.
- El target `help` debe listar todos los comandos disponibles.
- El target por defecto debe ser `help`.
- El menu debe usar el nombre `Finance Ready - Developer CLI`.
- Si `make` no esta disponible localmente, dejar el `Makefile` igualmente configurado y documentar que no se pudo validar por falta de herramienta.
- No usar Make como unica forma de validar; los comandos directos deben seguir funcionando.

Validar, si `make` esta disponible:

```powershell
cd F:\Code\Finance-Ready
make
make help
make backend-lint
make backend-test
make frontend-lint
make frontend-format-check
make frontend-build
make validate
```

## Paso 9 - Validaciones tecnicas

Ejecutar:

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

Si `Makefile` fue creado o modificado y `make` esta disponible, ejecutar:

```powershell
cd F:\Code\Finance-Ready
make validate
```

Si se instalan dependencias frontend, validar que `frontend/pnpm-lock.yaml` quede actualizado.

Si alguna validacion falla por errores preexistentes fuera del alcance, documentar el fallo exacto y crear una HU separada solo si no corresponde corregirlo aqui.

## Paso 10 - Validacion manual

Esta HU no requiere flujo manual funcional de UI si no se modifican pantallas.

Validar manualmente:

- Los comandos de backend se ejecutan desde `Backend/`.
- Los comandos de frontend se ejecutan desde `frontend/`.
- Los targets de `Makefile` reflejan los comandos directos.
- `make` y `make help` muestran el menu de comandos.
- Los scripts documentados en `package.json` coinciden con los comandos usados.
- No se introdujo formateo masivo no relacionado.

## Cierre de HU

Marcar la HU como completa solo si:

- `ruff` esta configurado en `Backend/pyproject.toml`.
- `uv run ruff check .` pasa en `Backend/`.
- `pytest` esta disponible y configurado para descubrir tests.
- `uv run pytest` pasa en `Backend/`.
- Existe al menos un test inicial funcional.
- `eslint` esta configurado para el frontend shell.
- `pnpm.cmd lint` pasa en `frontend/`.
- `prettier` esta instalado y configurado en `frontend/`.
- `pnpm.cmd format:check` pasa en `frontend/`.
- `pnpm.cmd build` pasa en `frontend/`.
- `Makefile` existe en la raiz del proyecto.
- `make` muestra el menu de comandos.
- `make help` muestra el menu de comandos.
- `make validate` pasa si Make esta disponible en el entorno.
- Si Make no esta disponible, el motivo queda documentado y los comandos directos pasan.

## Riesgo residual

Esta HU establece la base de linting, formato, testing y comandos Make. No debe convertirse en una refactorizacion general del codigo ni en una correccion masiva de estilo. Si aparecen errores grandes o deuda tecnica amplia, crear HUs separadas para limpieza, cobertura de tests, endurecimiento de reglas o automatizacion avanzada.
