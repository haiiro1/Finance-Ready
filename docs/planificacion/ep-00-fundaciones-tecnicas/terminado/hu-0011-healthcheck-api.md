# HU-0011 — Configurar healthcheck API

## Objetivo

Configurar y validar un healthcheck del backend para monitorear disponibilidad del servicio API.

## Criterios de aceptacion

- [ ] Existe endpoint `/health`
- [ ] Endpoint retorna status OK
- [ ] Docker healthcheck funciona

## Paso 1 - Inspeccion inicial

La IA ejecutora debe revisar:

```text
Backend/app/main.py
Backend/app/api/router.py
Backend/app/modules/health/router.py
Backend/tests/test_health.py
docker-compose.yml
Backend/Dockerfile
README.md
```

Confirmar cual es la ruta publica real del healthcheck:

- Si el backend monta router bajo `/api/v1`, la ruta real probablemente es `/api/v1/health`.
- El criterio dice `/health`, pero se debe respetar la arquitectura del proyecto: endpoints backend bajo `/api/v1`.

No crear rutas fuera de `/api/v1` salvo que el equipo decida explicitamente exponer un healthcheck global.

## Paso 2 - Validar endpoint backend

Revisar:

```text
Backend/app/modules/health/router.py
```

Debe existir un endpoint equivalente a:

```py
@router.get("/health")
def health_check() -> dict[str, str]:
    return {"status": "ok", "environment": settings.app_env}
```

Requisitos:

- Debe retornar HTTP `200`.
- Debe retornar `status` con valor `"ok"`.
- Puede incluir `environment`.
- No debe depender de una consulta lenta o de servicios externos para un healthcheck basico.

## Paso 3 - Validar registro de router

Revisar:

```text
Backend/app/api/router.py
Backend/app/main.py
```

Debe cumplirse:

- `health_router` registrado en el router central.
- `api_router` incluido con `settings.api_prefix`.
- Ruta final esperada:

```text
GET /api/v1/health
```

Si se decide cumplir literalmente `/health`, debe hacerse como decision explicita y documentada. Recomendacion: mantener `/api/v1/health`.

## Paso 4 - Validar test backend

Revisar o crear:

```text
Backend/tests/test_health.py
```

Debe probar:

```py
def test_health_check() -> None:
    response = client.get("/api/v1/health")

    assert response.status_code == 200
    assert response.json()["status"] == "ok"
```

Si el response incluye `environment`, validar que exista sin acoplar el test a un entorno especifico salvo que sea necesario.

## Paso 5 - Validar Docker healthcheck

Revisar:

```text
docker-compose.yml
```

El servicio `backend` debe tener healthcheck contra la ruta real:

```yaml
healthcheck:
  test:
    [
      "CMD",
      "python",
      "-c",
      "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/api/v1/health', timeout=2)",
    ]
  interval: 5s
  timeout: 5s
  retries: 10
```

Requisitos:

- Debe consultar dentro del contenedor usando `127.0.0.1:8000`.
- Debe apuntar a `/api/v1/health`.
- Debe fallar si el backend no responde.
- `frontend` puede depender de `backend` con `condition: service_healthy`.

## Paso 6 - Validaciones tecnicas

Ejecutar backend:

```powershell
cd F:\Code\Finance-Ready\Backend
uv run ruff check .
uv run pytest
```

Ejecutar Docker:

```powershell
cd F:\Code\Finance-Ready
docker compose up -d --build backend
docker compose ps
```

Si hay conflictos de puertos:

```powershell
$env:POSTGRES_PORT="55432"
$env:BACKEND_PORT="18000"
docker compose up -d --build backend
docker compose ps
```

## Paso 7 - Validacion manual

Con backend levantado, probar:

```powershell
Invoke-WebRequest -UseBasicParsing http://localhost:8000/api/v1/health
```

Si se uso puerto alternativo:

```powershell
Invoke-WebRequest -UseBasicParsing http://localhost:18000/api/v1/health
```

Respuesta esperada:

```json
{
  "status": "ok",
  "environment": "docker"
}
```

El valor exacto de `environment` puede variar segun entorno. El criterio central es `status: ok`.

## Paso 8 - Validar estado Docker

Ejecutar:

```powershell
docker compose ps
```

Esperado:

```text
finance_ready_backend   Up ... (healthy)
```

Si el backend aparece `unhealthy`, revisar:

- Ruta usada por el healthcheck.
- Puerto interno del contenedor.
- Logs del backend.
- Variables `APP_ENV`, `API_PREFIX`.

Comandos utiles:

```powershell
docker compose logs backend
docker inspect finance_ready_backend
```

## Cierre de HU

Marcar la HU como completa solo si:

- Existe endpoint real de healthcheck.
- La ruta final documentada es clara.
- `GET /api/v1/health` retorna HTTP `200`.
- El JSON incluye `status: "ok"`.
- `Backend/tests/test_health.py` pasa.
- `docker compose ps` muestra backend `healthy`.
- `uv run ruff check .` pasa.
- `uv run pytest` pasa.

## Riesgo residual

Este healthcheck valida disponibilidad basica del proceso API. No valida profundidad de dependencias como PostgreSQL, migraciones o servicios externos. Si se necesita monitoreo profundo, crear una HU separada para readiness checks.
