# Deploy del backend en Render con Neon

El frontend vive en Vercel. El backend (FastAPI, imagen Docker de `Backend/`) corre en Render y la base de datos Postgres en Neon. La configuración de Render está en [`render.yaml`](../render.yaml).

## 1. Crear la base de datos en Neon

1. En [console.neon.tech](https://console.neon.tech) crea un proyecto con **Postgres 16** y región **AWS US East 1 (N. Virginia)**, para que quede cerca del servicio de Render (`region: virginia`).
2. En **Connect**, copia la connection string. Usa la conexión **directa** (sin `-pooler` en el host): las migraciones de Alembic corren al arrancar y el tráfico es bajo, así que no hace falta el pooler.

   ```
   postgresql://neondb_owner:XXXX@ep-algo-123456.us-east-1.aws.neon.tech/neondb?sslmode=require&channel_binding=require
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

## 3. Configurar el envío de correos (necesario para iniciar sesión)

Con `APP_ENV=production` el backend ya no devuelve el código de verificación en la respuesta, y el login exige el correo verificado. Sin Gmail configurado, nadie podrá entrar. En Render, **Environment**, agrega:

- `GMAIL_SENDER_EMAIL`, `GMAIL_CLIENT_ID`, `GMAIL_CLIENT_SECRET`.
- `GMAIL_REDIRECT_URI=https://<servicio>.onrender.com/api/v1/gmail/callback`, y la misma URL como "Authorized redirect URI" del cliente OAuth en Google Cloud.
- Luego, una de dos: `GMAIL_REFRESH_TOKEN` si ya tienes uno, o conecta la cuenta con OAuth: pide la URL de autorización y ábrela en el navegador. El token queda guardado en Neon.

  ```sh
  curl -H "X-Admin-Setup-Token: <valor de ADMIN_SETUP_TOKEN en Render>" \
    https://<servicio>.onrender.com/api/v1/gmail/auth
  ```

## 4. Conectar el frontend

En Vercel, **Project Settings → Environment Variables**:

- `VITE_API_URL=https://<servicio>.onrender.com/api/v1`
- `VITE_SITE_URL=https://<tu-dominio-vercel>`

Luego haz **Redeploy**: las `VITE_*` se incrustan en el build.

## Notas del plan gratuito

- **Render free** apaga el servicio tras ~15 minutos sin tráfico; la primera petición después tarda unos 30–60 s en responder.
- **Neon free** suspende el cómputo tras 5 minutos sin uso y despierta en la primera consulta (unos cientos de ms). El engine usa `pool_pre_ping`, así que las conexiones caídas se reabren solas.
- `FORCE_HTTPS` no hace falta: Render ya redirige HTTP a HTTPS en su borde.
- El rate limiting vive en memoria; con una sola instancia funciona bien.
