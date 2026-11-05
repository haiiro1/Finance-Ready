# HU-0115 — Implementar el modelo visual del microfrontend Configuracion

## Objetivo

Adaptar los elementos útiles de `finance-ready-configuracion-mockup-interactivo (2).html` a `/configuracion`, reutilizando el shell y evitando controles que aparenten guardar preferencias, cambiar seguridad o ejecutar acciones sobre datos sin soporte real.

La vista debe organizar claramente:

- Cuenta.
- Preferencias financieras.
- Categorías.
- Seguridad.
- Umbrales financieros.
- Zona de riesgo.

## Historia de usuario

Como usuario autenticado
quiero revisar las áreas de configuración de mi cuenta y preferencias financieras
para comprender qué información podré administrar y qué acciones requerirán validación estricta.

## Fuente visual

```text
C:\Users\alepi\Downloads\finance-ready-configuracion-mockup-interactivo (2).html
```

Tomar únicamente el contenido dentro de `<div class="wrap">`.

No trasladar:

```text
.app
aside
.topbar
.search
.profile
.account
scripts globales de navegacion o tema
```

## Criterios de aceptación

- [ ] `/configuracion` se renderiza dentro del shell sin duplicar sidebar, header, búsqueda, perfil, sesión o tema.
- [ ] La página contiene encabezado y navegación local accesible.
- [ ] Existen secciones para `Cuenta`, `Preferencias financieras`, `Categorías`, `Seguridad`, `Umbrales financieros` y `Zona de riesgo`.
- [ ] Cuenta obtiene nombre, email y verificación desde datos reales disponibles en `useAuth`.
- [ ] No se muestra `Verificado` si el estado real no lo confirma.
- [ ] Preferencias financieras presenta moneda base, zona horaria, formato numérico, año fiscal y recordatorios como controles no persistentes.
- [ ] Categorías diferencia categorías de ingreso y gasto.
- [ ] Seguridad no inventa MFA, sesiones, actividad o fechas de cambio de contraseña.
- [ ] Umbrales financieros se presentan como preferencias futuras y no como acciones destructivas.
- [ ] Exportar datos se separa de Eliminar cuenta.
- [ ] Eliminar cuenta permanece deshabilitado mientras no exista backend, reautenticación y política de eliminación.
- [ ] No existe un botón global `Guardar cambios` que confirme persistencia inexistente.
- [ ] Los switches no cambian visualmente a un estado que parezca persistido.
- [ ] La vista funciona en claro, oscuro, desktop, tablet y mobile.
- [ ] Inputs, selects, options, switches, cards y modales mantienen contraste suficiente.
- [ ] `pnpm.cmd lint` y `pnpm.cmd build` pasan.

## Decisión de arquitectura

- Usar `frontend/apps/configuracion/` si existe composición real.
- Si no existe, usar temporalmente `frontend/apps/shell/src/configuracion/` y documentar la deuda.
- Conectar únicamente a `/configuracion`.
- No crear otro router, shell, `ThemeProvider` o almacenamiento de sesión.
- Reutilizar `useAuth` para datos de cuenta disponibles.
- No persistir preferencias en `localStorage` como sustituto del backend, salvo el tema ya definido por arquitectura.
- Los controles específicos permanecen en el dominio hasta demostrar reutilización real.

## Nota obligatoria sobre Tailwind y temas

Reutilizar la configuración del shell:

```css
@import 'tailwindcss';
@config '../tailwind.config.js';
@source '../../../packages/ui-kit/src';
@variant dark (&:where(.dark, .dark *));
```

- No duplicar estas directivas ni variables `:root` o `.dark`.
- No copiar colores, gradientes o switches CSS del mockup.
- Usar `background`, `card`, `popover`, `foreground`, `muted`, `primary` y `destructive`.
- El selector global de tema no debe duplicarse dentro de Configuración sin una decisión funcional.
- Validar selects, options, checkboxes, switches y date pickers en ambos temas.
- Modales y dropdowns deben tener superficies opacas.
- Si se modifica CSS global, validar autenticación y todos los dominios implementados.

## Decisión de alcance

### Incluye

- Encabezado.
- Navegación local responsive.
- Cuenta en modo lectura.
- Preferencias financieras en preview.
- Lista demo o estado vacío de categorías.
- Estado informativo de capacidades de seguridad.
- Umbrales financieros en preview.
- Zona de riesgo no funcional.
- Estados disabled y mensajes de disponibilidad.

### No incluye

- Persistencia.
- Botones globales Guardar o Descartar.
- Cambio real de nombre o email.
- Cambio de contraseña.
- MFA.
- Gestión de sesiones.
- Historial de actividad.
- CRUD de categorías.
- Recordatorios o reportes por email.
- Exportación de datos.
- Eliminación de cuenta.
- Endpoints nuevos.

## Elementos del mockup que deben adaptarse o excluirse

- Reemplazar datos personales hardcodeados por `useAuth` o valores demo neutrales.
- No mostrar fecha de membresía sin fuente real.
- No mostrar email verificado sin evidencia.
- Eliminar confirmaciones falsas `Cambios guardados` y `Cambios descartados`.
- No permitir que switches cambien y muestren `Opción activada`.
- No simular cambio de contraseña.
- No afirmar que existen dos sesiones activas o actividad reciente.
- No mostrar `Exportación iniciada`.
- No abrir un modal de eliminación si la operación no existe.
- Mover niveles de endeudamiento, fondo de emergencia y tolerancia de atraso a `Umbrales financieros`.
- Mantener `Zona de riesgo` exclusivamente para acciones irreversibles o sensibles.

## Modelo visual esperado

### Encabezado

```text
Configuración
Cuenta, preferencias financieras, categorías, seguridad y administración de datos.
```

No incluir `Guardar cambios` ni `Descartar` mientras no exista estado persistente.

### Navegación local

```text
Cuenta
Preferencias financieras
Categorías
Seguridad
Umbrales financieros
Zona de riesgo
```

- Desktop: menú lateral sticky dentro del contenido.
- Mobile: tabs horizontales o selector accesible con overflow local.
- Implementar con estado React y paneles asociados.
- Preservar foco y navegación por teclado.

## Cuenta

Contenido previsto:

- Avatar derivado de iniciales.
- Nombre.
- Email.
- Estado de verificación real.
- Zona horaria.
- Idioma.

Reglas:

- Nombre y email permanecen en modo lectura si no existe endpoint.
- No mostrar identificadores internos, tokens o claims sensibles.
- No permitir upload de avatar en esta HU.
- `Verificado` solo se muestra si el contrato real lo confirma.
- Zona horaria e idioma deben estar disabled si no persisten.

## Preferencias financieras

Campos previstos:

```text
Moneda base
Año fiscal
Formato numérico
Zona horaria
Inicio del mes financiero
Recordatorios de vencimiento
Reportes por email
```

Reglas:

- Controles disabled o marcados como `Próximamente`.
- Moneda base afecta agregaciones y reportes; no cambiarla solo en frontend.
- Cambiar moneda base requiere estrategia de conversión y tratamiento de datos existentes.
- Año fiscal define rangos de reportes, no modifica fechas originales.
- Zona horaria afecta vencimientos y comparaciones de fecha.
- Recordatorios y emails requieren consentimiento, canal y configuración backend.

## Categorías

- Separar categorías de ingreso y gasto.
- Mostrar estado vacío o fixtures demo identificados.
- Cada categoría futura incluye nombre, tipo, color y estado activo.
- Los colores de categoría no deben confundirse con success, warning o danger.
- No copiar categorías o conteos personales del mockup.
- `Nueva categoría` y `Editar` permanecen disabled o en preview no persistente.
- No confirmar creación o edición.

## Seguridad

Secciones previstas:

```text
Contraseña
Verificación de email
Autenticación de dos factores
Sesiones activas
Actividad reciente
```

Reglas:

- Mostrar únicamente capacidades verificadas contra el repositorio.
- No afirmar que MFA existe si no está implementado.
- No mostrar fechas de cambio de contraseña sin fuente real.
- No mostrar cantidad de sesiones o actividad inventada.
- No exponer contraseñas, hashes, JWT, refresh tokens o códigos.
- Acciones sin endpoint permanecen disabled.
- Cambios de identidad o seguridad futuros deben requerir reautenticación.

## Umbrales financieros

Separar del área destructiva:

```text
Nivel máximo de endeudamiento
Meses objetivo de fondo de emergencia
Anticipación de vencimientos
Tolerancia de atraso
```

- Son preferencias para alertas, no resultados financieros reales.
- Deben mostrar unidad y rango.
- No usar barras sin valor textual equivalente.
- Un umbral no cambia automáticamente el estado de una obligación sin reglas de dominio.
- Los valores permanecen disabled hasta disponer de persistencia.

## Administración de datos

`Exportar todos mis datos` debe aparecer en una sección neutral de cuenta o datos, no en danger.

- Mantener disabled o marcado como `Próximamente`.
- Una futura exportación debe definir formato, alcance, autorización y protección de información sensible.
- No mostrar toasts de exportación iniciada sin generar un archivo real.

## Zona de riesgo

Reservar exclusivamente para acciones sensibles o irreversibles:

```text
Cerrar todas las sesiones
Eliminar cuenta
```

Condiciones futuras:

- Reautenticación.
- Confirmación explícita.
- Explicación de consecuencias.
- Manejo de datos relacionados y retención.
- Auditoría y manejo de errores.

Durante esta HU:

- Acciones disabled.
- No abrir modal de confirmación.
- No ejecutar cambios de sesión o datos.
- Danger se usa solo para Eliminar cuenta.

## Reglas de seguridad y datos

- No persistir preferencias sin contrato backend.
- No exponer secretos o credenciales.
- No permitir cambios de email o contraseña sin reautenticación cuando se implementen.
- Eliminación de cuenta debe definir cascadas, retención, préstamos compartidos y auditoría.
- Moneda base, zona horaria y año fiscal son datos de negocio.
- Categorías utilizadas por movimientos requieren estrategia de eliminación o reasignación.
- El cierre de sesiones no debe invalidar accidentalmente la sesión actual sin confirmación clara.

## Paso 1 - Inspección inicial

```text
C:\Users\alepi\Downloads\finance-ready-configuracion-mockup-interactivo (2).html
docs/planificacion/ep-02-finanzas-personales/hu-0109-modelo-visual-dashboard.md
docs/planificacion/ep-02-finanzas-personales/hu-0110-modelo-visual-finanzas.md
HU-0111 — documento histórico no disponible en el repositorio
docs/planificacion/ep-02-finanzas-personales/hu-0112-modelo-visual-prestamos-deudas.md
docs/planificacion/ep-02-finanzas-personales/hu-0113-modelo-visual-suscripciones.md
docs/planificacion/ep-02-finanzas-personales/hu-0114-modelo-visual-reportes.md
docs/DesignSystem-V1.md
frontend/apps/shell/src/App.tsx
frontend/apps/shell/src/index.css
frontend/apps/shell/src/ThemeSwitcher.tsx
frontend/apps/shell/src/auth/useAuth.ts
frontend/apps/configuracion/package.json
frontend/packages/ui-kit/src/
frontend/packages/shared-types/src/index.ts
```

```powershell
cd F:\Code\Finance-Ready
rg -n "configuracion|ThemeSwitcher|useAuth|DomainPlaceholder|Outlet" frontend/apps/shell/src
rg -n "@config|@source|@variant|popover|destructive" frontend/apps/shell/src/index.css frontend/apps/shell/tailwind.config.js
```

## Paso 2 - Implementación

1. Separar contenido del shell y conectar `/configuracion`.
2. Crear encabezado y navegación local accesible.
3. Crear Cuenta en modo lectura usando datos reales disponibles.
4. Crear Preferencias financieras disabled.
5. Crear Categorías demo o vacías.
6. Crear Seguridad basada en capacidades reales.
7. Separar Umbrales financieros, Administración de datos y Zona de riesgo.
8. Aplicar tokens existentes y validar responsive.

## Validaciones técnicas

```powershell
cd F:\Code\Finance-Ready\frontend
pnpm.cmd lint
pnpm.cmd build
```

Si se crea scaffold real en `frontend/apps/configuracion/`, sus scripts deben dejar de ser placeholders.

## Validación manual

Validar `/configuracion` autenticado en `1440px`, `900px` y `375px`, claro y oscuro.

Revisar:

- Una sola sidebar, header y control de tema.
- Navegación local por mouse y teclado.
- Datos de cuenta reales y en modo lectura.
- Estado de verificación coherente.
- Preferencias y switches claramente disabled.
- Selects y options en ambos temas.
- Categorías demo o vacías sin datos personales.
- Seguridad sin capacidades inventadas.
- Umbrales separados de acciones destructivas.
- Exportación fuera de Zona de riesgo.
- Eliminación de cuenta disabled y sin modal falso.
- Sin confirmaciones falsas de guardado, seguridad o exportación.
- Ausencia de scroll horizontal global.

## Cierre de HU

- [ ] El contenido útil del mockup fue adaptado sin duplicar el shell.
- [ ] Cuenta usa datos reales disponibles y no inventa verificación.
- [ ] Preferencias no aparentan persistencia.
- [ ] Categorías y seguridad no muestran capacidades falsas.
- [ ] Umbrales financieros están separados de Zona de riesgo.
- [ ] Exportar datos no se presenta como acción destructiva.
- [ ] Eliminar cuenta permanece deshabilitado.
- [ ] Se reutilizó Tailwind y el tema existente.
- [ ] Validaciones completadas o documentadas.

## Riesgo residual

- Persistencia de preferencias y categorías requiere contratos backend.
- Seguridad, sesiones y MFA requieren autorización, reautenticación y auditoría.
- Exportación necesita definir formato, alcance y protección de datos.
- Eliminación de cuenta requiere estrategia de retención, cascadas y obligaciones compartidas.
- Cambiar moneda base o zona horaria puede alterar reportes y vencimientos si no existe una migración controlada.
