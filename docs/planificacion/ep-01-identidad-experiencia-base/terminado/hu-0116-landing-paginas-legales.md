# HU-0116 — Implementar Landing pública y páginas legales

## Objetivo

Incorporar una Landing pública en `/` y páginas públicas de privacidad y términos dentro de
la aplicación `frontend/apps/shell`, reutilizando identidad visual, tema y rutas existentes
sin duplicar el shell autenticado.

La Landing debe explicar con honestidad el propósito de Finance Ready y conducir a login,
registro o dashboard según el estado de sesión. Los textos legales deben tratarse como
borradores pendientes de validación legal y no afirmar políticas, derechos, contactos o
capacidades operativas que no estén respaldadas por el producto.

## Historia de usuario

Como visitante
quiero comprender qué busca resolver Finance Ready y acceder a información legal básica
para decidir si crear una cuenta o iniciar sesión.

Como usuario autenticado
quiero poder consultar la Landing y las páginas legales sin perder acceso claro al dashboard.

## Criterios de aceptación

- [ ] `/` renderiza una Landing pública dentro del `ThemeProvider`, sin sidebar ni header del
  shell autenticado.
- [ ] `/privacy` y `/terms` son rutas públicas y no requieren autenticación.
- [ ] La Landing usa identidad visual y assets existentes de Finance Ready.
- [ ] El contenido describe movimientos, productos y obligaciones como propósito del
  producto, sin presentar capacidades pendientes como terminadas.
- [ ] Un visitante puede navegar a `/login` y `/register`.
- [ ] Un usuario autenticado ve una acción clara hacia `/dashboard`.
- [ ] Mientras se valida una sesión almacenada, la Landing no muestra brevemente acciones
  incorrectas para visitantes.
- [ ] Header, navegación, `main` y footer usan estructura semántica y enlaces accesibles.
- [ ] La Landing enlaza a Privacidad y Términos.
- [ ] Las páginas legales permiten volver a la Landing y navegar entre sí.
- [ ] Privacidad y Términos se identifican como borradores pendientes de revisión legal hasta
  que exista aprobación formal.
- [ ] Los textos legales no afirman cifrado de contraseñas, exportación, eliminación,
  notificaciones, venta de datos, infraestructura o contacto sin evidencia verificable.
- [ ] No se inventa una fecha de última actualización.
- [ ] Cada ruta pública define un título de documento descriptivo.
- [ ] Existe una descripción general apropiada en `index.html` sin agregar dependencias SEO.
- [ ] Las páginas funcionan en claro, oscuro, desktop, tablet y mobile.
- [ ] No existe scroll horizontal accidental ni contenido legal cortado.
- [ ] `pnpm.cmd lint` y `pnpm.cmd build` pasan.

## Decisión de arquitectura

- Mantener Landing y páginas legales en:

```text
frontend/apps/shell/src/landing/
```

- Registrar rutas públicas en `frontend/apps/shell/src/App.tsx`, fuera de `ProtectedRoute` y
  `ShellLayout`.
- La ruta `/` debe renderizar `LandingPage`; no redirigir automáticamente al visitante a
  `/login`.
- Un usuario autenticado puede permanecer en la Landing y usar `Ir al dashboard`.
- No crear otra aplicación Vite, router, `ThemeProvider`, layout global ni microfrontend.
- No agregar React Helmet, librerías SEO, analytics, cookies, marketing automation o
  dependencias externas.
- Extraer un layout público compartido solo si reduce duplicación real entre las tres páginas
  sin volverlo una abstracción genérica.

## Decisión de alcance

### Incluye

- Landing pública compacta.
- Navegación pública.
- Hero con propuesta de valor honesta.
- Acciones de login, registro y dashboard.
- Footer con enlaces legales.
- Páginas de Privacidad y Términos como borradores.
- Títulos de documento y meta descripción general.
- Responsive, temas y accesibilidad.

### No incluye

- Cambios backend.
- Recuperación, login o registro nuevos.
- Pricing, planes, pagos o promesa de gratuidad.
- Captura de leads, newsletter o formulario de contacto.
- Analytics, píxeles, cookies o consentimiento.
- Blog, documentación pública o centro de ayuda.
- Testimonios, métricas, logos de clientes o claims comparativos.
- Asesoría legal ni aprobación jurídica del contenido.
- SEO avanzado, sitemap, SSR, prerender o Open Graph dinámico.
- Integración de categorías de `HU-0301`.

## Contenido de la Landing

### Header

Debe incluir:

- asset o identidad existente de Finance Ready;
- enlace a `/`;
- para visitante: `Iniciar sesión` y `Crear cuenta`;
- para usuario autenticado: `Ir al dashboard`.

No incluir navegación hacia módulos protegidos para visitantes.

### Hero

Copy orientativo permitido:

```text
Entiende tus movimientos y compromisos financieros

Finance Ready busca reunir ingresos, gastos, productos y obligaciones para ayudarte a
comprender qué ocurrió, qué debes y qué viene después.
```

Reglas:

- Diferenciar visión del producto y capacidades disponibles.
- No afirmar que reportes, préstamos, tarjetas o suscripciones ya persisten si continúan como
  vistas demo.
- No usar `Comenzar gratis` mientras no exista una decisión comercial; usar `Crear cuenta`.
- No presentar recomendaciones como asesoría financiera.
- Mantener un hero sobrio, sin gradientes agresivos, glassmorphism o estética crypto.

### Capacidades

Si se agregan bloques explicativos, deben usar lenguaje de propósito:

```text
Movimientos observados
Productos financieros
Obligaciones y vencimientos
Proyecciones explicables
```

No agregar cifras, tendencias, capturas o resultados inventados.

### Footer

Debe incluir:

- año actual calculado;
- enlace a `/privacy`;
- enlace a `/terms`.

No incluir redes sociales, dirección, empresa legal o contacto inexistente.

## Estado de autenticación

`LandingPage` puede usar `useAuth()` porque permanece dentro del proveedor existente.

Reglas:

- Considerar `isLoading` además de `isAuthenticated`.
- Durante `isLoading`, mostrar navegación neutral o placeholder estable; no mostrar primero
  `Crear cuenta` y reemplazarlo después por `Ir al dashboard`.
- No leer token directamente desde `localStorage`.
- No ejecutar logout ni modificar la sesión desde la Landing.
- Las páginas legales pueden mostrar una acción neutral a Landing; no necesitan duplicar
  lógica de sesión salvo que exista beneficio claro.

## Páginas legales

Crear o ajustar:

```text
frontend/apps/shell/src/landing/PrivacyPage.tsx
frontend/apps/shell/src/landing/TermsPage.tsx
```

Ambas páginas deben mostrar de forma visible:

```text
Borrador informativo — pendiente de revisión legal.
```

### Privacidad

El borrador puede organizar temas previstos:

- datos de cuenta actualmente implementados;
- datos financieros que el usuario registre cuando las funciones existan;
- finalidad general del servicio;
- seguridad y control de acceso descritos sin garantías absolutas;
- derechos y canales pendientes de definición;
- futuros cambios de política.

No afirmar:

- que las contraseñas están cifradas; el término técnico actual es hash;
- que existe exportación o eliminación operativa;
- que existe un canal de contacto si no se publica uno real;
- que se envían notificaciones legales por email;
- que no se comparten datos con ningún tercero sin inventariar proveedores e infraestructura;
- ubicación o protección de servidores sin evidencia operacional.

### Términos

El borrador puede organizar:

- naturaleza de herramienta personal;
- responsabilidad sobre credenciales;
- uso aceptable;
- ausencia de asesoría financiera;
- limitaciones sujetas a revisión legal;
- cambios futuros del servicio.

No convertir el borrador en aceptación contractual obligatoria dentro de esta HU. La relación
entre registro y aceptación de términos requiere una HU posterior con versión, timestamp y
evidencia de consentimiento.

## Metadatos

- Ajustar `frontend/apps/shell/index.html` con un título y meta description generales.
- Cada página puede establecer `document.title` con una utilidad local pequeña o efecto
  controlado.
- Restaurar o reemplazar el título al cambiar de ruta para evitar títulos obsoletos.
- No agregar canonical dinámico, JSON-LD o etiquetas sociales sin definir URL pública y
  estrategia de despliegue.

## Paso 1 - Inspección inicial

Revisar:

```text
docs/DesignSystem-V1.md
docs/architecture.md
docs/product-domains.md
frontend/apps/shell/index.html
frontend/apps/shell/src/main.tsx
frontend/apps/shell/src/App.tsx
frontend/apps/shell/src/index.css
frontend/apps/shell/src/ThemeProvider.tsx
frontend/apps/shell/src/auth/AuthProvider.tsx
frontend/apps/shell/src/auth/useAuth.ts
frontend/apps/shell/src/landing/LandingPage.tsx
frontend/apps/shell/src/landing/PrivacyPage.tsx
frontend/apps/shell/src/landing/TermsPage.tsx
frontend/apps/shell/public/fr-icon.svg
frontend/apps/shell/public/Logo.svg
frontend/packages/ui-kit/src/
```

Confirmar cambios fuera de alcance:

```powershell
cd F:\Code\Finance-Ready
git status --short
git diff -- frontend/apps/shell/src/App.tsx frontend/apps/shell/src/landing
```

Ejecutar línea base:

```powershell
cd F:\Code\Finance-Ready\frontend
pnpm.cmd lint
pnpm.cmd build
```

## Paso 2 - Conectar rutas públicas

1. Importar `LandingPage`, `PrivacyPage` y `TermsPage` desde `App.tsx`.
2. Renderizar `LandingPage` en `/` fuera de `ProtectedRoute`.
3. Mantener `/privacy` y `/terms` fuera de `ProtectedRoute`.
4. Preservar `/login`, `/register`, recuperación y verificación.
5. Preservar todas las rutas autenticadas bajo `ShellLayout`.
6. Mantener fallback autenticado hacia `/dashboard` sin convertir rutas públicas en privadas.

## Paso 3 - Ajustar Landing

1. Usar identidad visual existente.
2. Considerar `isLoading`, `isAuthenticated` y acciones correspondientes.
3. Reescribir claims para diferenciar propósito y disponibilidad real.
4. Eliminar promesas comerciales no definidas.
5. Mantener footer y enlaces legales.
6. Evitar duplicar componentes globales del shell.

## Paso 4 - Ajustar borradores legales

1. Marcar ambos documentos como borradores pendientes de revisión legal.
2. Eliminar o reformular afirmaciones no demostrables.
3. No inventar fecha de actualización.
4. Mantener estructura semántica de títulos y secciones.
5. Permitir navegación entre Landing, Privacidad y Términos.
6. No registrar consentimiento ni bloquear el uso del producto.

## Paso 5 - Metadatos y accesibilidad

1. Agregar título y descripción general en `index.html`.
2. Definir título por ruta sin nueva dependencia.
3. Usar un único `h1` por página y jerarquía coherente de `h2`.
4. Garantizar foco visible y targets utilizables en mobile.
5. Respetar preferencias de tema existentes.
6. Verificar contraste y lectura de contenido legal.

## Validaciones técnicas

```powershell
cd F:\Code\Finance-Ready\frontend
pnpm.cmd lint
pnpm.cmd build
```

No requiere ejecutar tests backend si no se modifica `Backend/`.

## Validación manual

Validar sin sesión y con sesión válida:

```text
http://localhost:5173/
http://localhost:5173/privacy
http://localhost:5173/terms
```

Revisar:

- `/` muestra Landing y no redirige automáticamente a login.
- Visitante ve login y crear cuenta.
- Usuario autenticado ve acción hacia dashboard sin flash incorrecto durante carga.
- Login, registro y recuperación conservan sus rutas.
- Dashboard y demás dominios siguen protegidos.
- Privacidad y Términos abren sin sesión.
- Ambos documentos muestran estado de borrador legal.
- Navegación entre las tres páginas funciona con teclado.
- Título de pestaña corresponde a cada ruta.
- Tema claro y oscuro.
- Desktop `1440px`, tablet `900px` y mobile `375px`.
- Sin scroll horizontal, texto cortado ni CTAs superpuestos.
- No aparecen claims funcionales, legales o comerciales no respaldados.

## Cierre de HU

- [ ] Landing conectada a `/` como ruta pública.
- [ ] Privacidad y Términos conectados como rutas públicas.
- [ ] Sesión loading, visitante y autenticado tienen navegación coherente.
- [ ] Claims de producto reflejan estado y propósito reales.
- [ ] Textos legales están marcados como borradores y no inventan garantías.
- [ ] Rutas autenticadas y auth no presentan regresiones.
- [ ] Metadatos básicos y títulos por página están presentes.
- [ ] Lint y build pasan o sus fallos están documentados.
- [ ] Validación manual completada o brechas documentadas.

## Riesgo residual

- Privacidad y Términos no son documentos jurídicos aprobados; requieren revisión legal antes
  de producción.
- No existe todavía versionado ni registro de consentimiento de términos.
- SEO avanzado depende de definir dominio público, despliegue y estrategia de renderizado.
- Analytics y cookies permanecen fuera de alcance y requerirán consentimiento y política
  propia si se incorporan.
- El estado funcional de los módulos financieros seguirá evolucionando; los claims de la
  Landing deberán revisarse cuando cambie disponibilidad real.
