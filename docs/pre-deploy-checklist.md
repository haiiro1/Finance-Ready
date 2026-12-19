# Checklist pre-deploy

Estado de los 20 puntos revisados antes del primer despliegue. ✅ = resuelto en el repo,
⚠️ = resuelto en código pero requiere una acción o decisión al desplegar.

| # | Punto | Estado | Qué hay / qué se hizo |
|---|-------|--------|------------------------|
| 1 | Página de privacidad | ⚠️ | `/privacy` existe. Se añadió la sección "Cookies y almacenamiento local". Sigue marcada como **borrador pendiente de revisión legal**. |
| 2 | Términos y condiciones | ⚠️ | `/terms` existe, también como **borrador pendiente de revisión legal**. |
| 3 | Secretos fuera del front | ✅ | El bundle solo usa variables `VITE_*` públicas (API, URL del sitio, analítica). No hay claves en el código ni en `dist/`. El backend rechaza arrancar con `APP_ENV=production` si `SECRET_KEY` es la de ejemplo o tiene menos de 32 caracteres. |
| 4 | Forzar HTTPS | ⚠️ | En Vercel el HTTPS y la redirección son automáticos; `frontend/vercel.json` añade HSTS y cabeceras de seguridad. En Docker, nginx redirige a HTTPS cuando el proxy envía `X-Forwarded-Proto: http` y manda HSTS. El backend corre con `--proxy-headers`, envía HSTS bajo HTTPS y tiene `FORCE_HTTPS=true` opcional. El certificado lo pone la plataforma de hosting. |
| 5 | Aviso de cookies | ✅ | Banner `CookieNotice`: informa del almacenamiento necesario (sesión, tema). Si se configura analítica, pide aceptar o rechazar antes de cargarla. |
| 6 | Títulos para Google | ✅ | Título propio en cada ruta (`usePageTitle`), meta description y canonical. Rutas privadas, flujos de cuenta y 404 llevan `noindex`. |
| 7 | Imagen al compartir | ✅ | `og-image.jpg` 1200×630 + etiquetas Open Graph y Twitter Card. |
| 8 | Favicon | ✅ | `favicon.ico` (16/32/48), `apple-touch-icon.png`, iconos 192/512 y `site.webmanifest`. |
| 9 | Sitemap y robots.txt | ✅ | Se generan en el build desde `VITE_SITE_URL`. `robots.txt` bloquea las rutas privadas. |
| 10 | Texto alternativo | ✅ | Los logos junto al nombre de la marca son decorativos (`alt=""`). axe-core: 0 errores de `image-alt`. |
| 11 | Comprimir imágenes | ✅ | Los 3 SVG del logo pesaban 104 KB cada uno (PNG incrustado). Reemplazados por `logo.webp` de 7 KB. Eliminados `hero.png`, `react.svg` y `vite.svg` sin uso. |
| 12 | Velocidad de carga | ✅ | Rutas con carga diferida (`React.lazy`): la landing ya no descarga el código del dashboard. nginx con gzip, caché inmutable para `/assets/` y `no-cache` para `index.html`. |
| 13 | Contraste de color | ✅ | `--primary` pasa de teal-600 a teal-700 (blanco sobre primario: 3,65 → 5,5:1). `--muted-foreground` oscurecido. axe-core WCAG AA: 0 errores en páginas públicas, tema claro y oscuro, desktop y móvil. |
| 14 | Versión móvil | ✅ | Sin scroll horizontal a 360 y 390 px en páginas públicas y privadas. El header de la landing se ajustó para no apretarse en móvil. |
| 15 | Página 404 propia | ✅ | `NotFoundPage` para cualquier ruta desconocida (antes redirigía a login/dashboard). Assets inexistentes devuelven 404 real. `frontend/vercel.json` reescribe las rutas a `index.html` para que los enlaces directos (`/privacy`, `/terms`…) funcionen en Vercel. |
| 16 | Enlaces rotos | ✅ | Todos los enlaces internos de las páginas públicas apuntan a rutas existentes. |
| 17 | Validar formularios | ✅ | El backend ya valida con Pydantic. En el front se añadieron `minLength`, `maxLength` y patrón de contraseña (letra + número) en registro y reseteo. |
| 18 | Antispam | ✅ | Rate limiting por IP en login, registro, recuperación y verificación (429 + `Retry-After`). Honeypot en el registro. |
| 19 | Analítica | ⚠️ | Integración lista pero **desactivada**: se activa con `VITE_ANALYTICS_SCRIPT_URL` (+ `VITE_ANALYTICS_DOMAIN`) y solo carga tras aceptar el aviso. Falta elegir proveedor (Plausible, Umami…). |
| 20 | Un botón claro | ✅ | La landing tiene un CTA principal ("Crear cuenta") arriba y en el hero, ahora con contraste AA. |

## Variables a definir en el deploy

Backend:

- `APP_ENV=production`: activa las validaciones, oculta `/docs` y deja de devolver códigos de verificación en las respuestas. **Si se omite, el backend asume `local` y expone los códigos.**
- `SECRET_KEY`: valor aleatorio de 32+ caracteres (`python -c "import secrets; print(secrets.token_urlsafe(48))"`).
- `CORS_ORIGINS` y `FRONTEND_URL`: dominio público del frontend, sin `localhost`.
- `FORCE_HTTPS=true` si el backend queda expuesto detrás de un proxy con TLS.
- `FORWARDED_ALLOW_IPS`: por defecto `*`. Si el backend es accesible sin proxy, limitarlo a la IP del proxy para que no se pueda falsear la IP del rate limiting.

Frontend (se incrustan en el build, cambiar requiere rebuild; en Vercel van en Project Settings → Environment Variables):

- `VITE_API_URL`: URL pública del backend + `/api/v1`.
- `VITE_SITE_URL`: URL pública del frontend, sin `/` final.
- `VITE_ANALYTICS_SCRIPT_URL` / `VITE_ANALYTICS_DOMAIN`: opcionales.

## Limitaciones conocidas

- El rate limiting vive en memoria del proceso: con varias réplicas cada una cuenta por separado. Para escalar, moverlo a Redis.
- La SPA devuelve HTTP 200 en rutas inexistentes (se muestra la 404 propia con `noindex`). Un 404 HTTP real requeriría SSR o listar rutas en nginx.
- No hay Content-Security-Policy todavía; conviene definirla cuando estén fijos el dominio de la API y el proveedor de analítica.
