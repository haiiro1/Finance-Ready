# Deploy del backend en Render con Neon

El frontend vive en Vercel. El backend (FastAPI, imagen Docker de `Backend/`) corre en Render y la base de datos Postgres en Neon. La configuración de Render está en [`render.yaml`](../render.yaml).

## 1. Crear la base de datos en Neon

1. En [console.neon.tech](https://console.neon.tech) crea un proyecto con **Postgres 16** y región **AWS US East 2 (Ohio)**, para que quede cerca del servicio de Render (`region: ohio`).
2. En **Connect**, copia la connection string. Usa la conexión **directa** (sin `-pooler` en el host): las migraciones de Alembic corren al arrancar y el tráfico es bajo, así que no hace falta el pooler.

   ```
   postgresql://neondb_owner:XXXX@ep-algo-123456.us-east-2.aws.neon.tech/neondb?sslmode=require&channel_binding=require
   ```

   Se puede pegar tal cual: el backend convierte `postgresql://` y `postgres://` a `postgresql+psycopg://` automáticamente.

No hace falta crear tablas: el contenedor ejecuta `alembic upgrade head` en cada arranque.

## 2. Crear el servicio en Render

1. En [dashboard.render.com](https://dashboard.render.com) entra a **New → Blueprint** y conecta el repo `haiiro1/Finance-Ready` (rama `main`).
2. Render lee `render.yaml` y pide los valores marcados como `sync: false`:
   - `DATABASE_URL`: la connection string de Neon.
   - `CORS_ORIGINS`: el dominio de Vercel, p. ej. `https://finance-ready.vercel.app`. Si hay varios (dominio propio + `vercel.app`), sepáralos con comas y sin `/` final.
   - `FRONTEND_URL`: el dominio principal del frontend, sin `/` final.
3. `SECRET_KEY` se genera solo y `APP_ENV` queda en `production`.
4. Aplica el Blueprint. Cuando termine el deploy, prueba `https://<servicio>.onrender.com/api/v1/health`: debe responder `{"status":"ok","environment":"production"}`.

Si el arranque falla con "Configuración insegura para producción", revisa que `CORS_ORIGINS` y `FRONTEND_URL` no tengan `localhost`.

## 3. Dominio de la API y cookies de sesión

La sesión usa cookies (refresh + CSRF). Para que el navegador las envíe, la API tiene que estar en el mismo sitio que el frontend: `api.finance-ready.cl` junto a `www.finance-ready.cl`. Desde `*.onrender.com` el navegador trata las cookies como de terceros y no las envía, así que la sesión no se mantiene.

1. `render.yaml` ya declara el dominio `api.finance-ready.cl`. En Render, **Settings → Custom Domains** muestra el registro DNS a crear.
2. En el DNS de `finance-ready.cl`, crea un `CNAME` `api` → `finance-ready-api.onrender.com`. Espera a que Render marque el dominio como verificado y emita el certificado.
3. En Render, **Environment**: `CSRF_COOKIE_DOMAIN=.finance-ready.cl` (permite que el frontend lea la cookie CSRF). `AUTH_COOKIE_SECURE=true` ya viene del Blueprint.

## Correos con Resend (necesario para iniciar sesión)

Con `APP_ENV=production` el backend ya no devuelve el código de verificación en la respuesta, y el login exige el correo verificado. En Render, **Environment**:

- `RESEND_API_KEY`: la API key de [resend.com](https://resend.com).
- `EMAIL_FROM`: un remitente de un dominio verificado en Resend, p. ej. `no-reply@finance-ready.cl`.

## Fotos de perfil (opcional)

Sin S3 configurado, las fotos de perfil se guardan en la base de datos (tabla `stored_objects`). Para usar un bucket agrega `S3_ENDPOINT_URL` (vacío para AWS, o el de Cloudflare R2), `S3_REGION`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` y `S3_BUCKET`.

## Suspender y eliminar cuentas

Las dos opciones vienen apagadas en `render.yaml`. La API puede borrar por su cuenta, una vez al día y en cada arranque, las cuentas cerradas cuyo plazo venció. No necesita un cron job aparte.

Se encienden en dos cambios separados de `render.yaml`, en este orden:

1. Antes de encender nada, cuenta en el editor SQL de Neon las cuentas que se borrarían. Debe dar 0; si no, revísalas primero.

   ```sql
   SELECT count(*) FROM users WHERE deletion_scheduled_for <= now() AND NOT is_active;
   ```

2. `ACCOUNT_PURGE_ENABLED` en `"true"`. Tras el deploy, los logs de Render deben mostrar `auth.account_purge_finished purged=0 failed=0`.
3. `ACCOUNT_DELETION_ENABLED` en `"true"`. La app empieza a mostrar las opciones de suspender y eliminar.

Para detener el borrado de urgencia, pon `ACCOUNT_PURGE_ENABLED=false` en **Environment** y despliega. Cámbialo también en `render.yaml`, porque la siguiente sincronización del Blueprint pisa lo que se editó en el dashboard.

Una cuenta borrada solo se recupera con la restauración de Neon, dentro del plazo que permita el plan.

## 4. Conectar el frontend

En Vercel, **Project Settings → Environment Variables**:

- `VITE_API_URL=https://api.finance-ready.cl/api/v1`
- `VITE_SITE_URL=https://<tu-dominio-vercel>`

Luego haz **Redeploy**: las `VITE_*` se incrustan en el build.

## Notas de los planes

- La API usa el plan de 7 USD al mes de Render (`0.5c-512mb`, antes "starter"), fijado en `render.yaml`. No se apaga por falta de visitas, así que no necesita un monitor que la mantenga despierta.
- **Neon free** suspende el cómputo tras 5 minutos sin uso y despierta en la primera consulta (unos cientos de ms). El engine usa `pool_pre_ping`, así que las conexiones caídas se reabren solas.
- `FORCE_HTTPS` no hace falta: Render ya redirige HTTP a HTTPS en su borde.
- El rate limiting vive en memoria; con una sola instancia funciona bien.
