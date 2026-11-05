# HU-0113 — Implementar el modelo visual del microfrontend Suscripciones

## Objetivo

Adaptar el contenido principal de `finance-ready-suscripciones-mockup-interactivo.html` a `/suscripciones`, reutilizando el shell autenticado, Tailwind 4 y los tokens establecidos en Finance Ready.

La vista debe preparar el dominio para recurrencias, renovaciones, participantes y pagos compartidos sin simular persistencia, cobros o confirmaciones reales.

## Historia de usuario

Como usuario autenticado
quiero visualizar mis suscripciones, proximas renovaciones y gastos compartidos
para comprender mis compromisos recurrentes, quien paga y cuanto corresponde a cada participante.

## Fuente visual

```text
C:\Users\alepi\Downloads\finance-ready-suscripciones-mockup-interactivo.html
```

Tomar solamente el contenido dentro de `<div class="wrap">` y el modal de nueva suscripcion.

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

## Criterios de aceptacion

- [ ] `/suscripciones` se renderiza dentro del shell sin duplicar sidebar, header, busqueda, tema, perfil ni sesion.
- [ ] La pagina contiene badge, titulo, descripcion y acciones previstas para generar cobros y crear suscripciones.
- [ ] Existen tabs accesibles para `Resumen`, `Recurrencias`, `Renovaciones`, `Participantes`, `Pagos compartidos` y `Estado inicial`.
- [ ] Resumen contiene metricas de costo mensual, proxima renovacion, pagos compartidos y ahorro potencial.
- [ ] Resumen incluye suscripciones activas, timeline de renovaciones y saldos por participante.
- [ ] Recurrencias contiene servicio, frecuencia, monto, moneda, pagador, participantes y estado.
- [ ] Renovaciones diferencia renovacion del servicio, cobro a participantes y confirmacion de pago.
- [ ] Participantes identifica servicios asociados, rol de pagador y saldo compartido.
- [ ] Pagos compartidos contiene participante, servicio, monto, moneda, fecha limite y estado.
- [ ] Estado inicial comunica que aun no existen suscripciones.
- [ ] Los datos demo se identifican como demostrativos y no usan datos personales del mockup.
- [ ] Todos los montos incluyen moneda explicita.
- [ ] No se agregan importes de monedas diferentes sin conversion definida.
- [ ] `Activa`, `Pausada`, `Cancelada`, `Pendiente`, `Pagada` y `Vencida` no se representan como estados equivalentes.
- [ ] Ninguna accion confirma cobros, recordatorios, pagos, pausas, exportaciones o guardados inexistentes.
- [ ] El modal preview no persiste informacion.
- [ ] La vista funciona en claro, oscuro, desktop, tablet y mobile.
- [ ] `pnpm.cmd lint` y `pnpm.cmd build` pasan.

## Decision de arquitectura

- Usar `frontend/apps/suscripciones/` si ya existe composicion real.
- En caso contrario, usar temporalmente `frontend/apps/shell/src/suscripciones/` y documentar la deuda.
- Conectar solamente a `/suscripciones`.
- No crear otro router, `ThemeProvider`, sidebar o header.
- No importar componentes internos de otros dominios.
- Promover al `ui-kit` solo componentes realmente genericos.

## Nota obligatoria sobre Tailwind y temas

Reutilizar la configuracion existente:

```css
@import 'tailwindcss';
@config '../tailwind.config.js';
@source '../../../packages/ui-kit/src';
@variant dark (&:where(.dark, .dark *));
```

- No duplicar estas directivas ni las variables `:root` y `.dark`.
- No copiar la paleta hardcoded del mockup.
- Usar tokens `background`, `card`, `popover`, `foreground`, `muted`, `primary`, `warning` y `destructive`.
- Los modales deben usar superficies opacas `bg-popover` o `bg-card`.
- Validar `<select>`, `<option>` y `input[type="date"]` en ambos temas.
- Si una utilidad semantica no genera CSS, revisar primero la carga de `tailwind.config.js`.
- Si se modifica `index.css`, validar autenticacion y todos los dominios implementados.

## Decision de alcance

### Incluye

- Encabezado y acciones visuales.
- Seis tabs locales.
- Metricas.
- Lista de suscripciones activas.
- Timeline de renovaciones.
- Participantes y saldos compartidos.
- Tabla o cards de recurrencias y pagos compartidos.
- Estado inicial.
- Modal preview no persistente.
- Fixtures tipados si son necesarios para validar la composicion.

### No incluye

- Sidebar o header propios.
- Persistencia.
- Generacion real de cobros.
- Recordatorios o notificaciones.
- Confirmacion de pagos.
- Pausa o cancelacion real.
- Exportacion.
- Division real de costos.
- Integracion bancaria o endpoints.
- Conversion de monedas.

## Modelo visual esperado

### Encabezado

```text
Proximo modulo
Suscripciones
Recurrencias, proximas renovaciones, participantes y pagos compartidos.

[Generar cobros] [Nueva suscripcion]
```

- `Generar cobros` debe permanecer disabled o marcado como `Proximamente`.
- `Nueva suscripcion` puede abrir un preview que indique que no guarda.
- No mostrar toasts de exito falsos.

### Tabs

```text
Resumen
Recurrencias
Renovaciones
Participantes
Pagos compartidos
Estado inicial
```

Implementar con estado React, `role="tablist"`, `aria-selected`, paneles asociados, teclado y overflow local en mobile.

### Metricas

```text
Costo mensual
Proxima renovacion
Pagos compartidos
Ahorro potencial
```

- Cuatro columnas en desktop, dos en tablet y una en mobile.
- `Sin datos` cuando no exista fuente real.
- Toda cifra indica periodo y moneda.
- No convertir anual a mensual sin una regla explicita de prorrateo.
- `Ahorro potencial` es una estimacion, no saldo disponible ni ingreso confirmado.

### Suscripciones activas

Cada item debe reservar espacio para:

- Servicio demo.
- Frecuencia.
- Proxima renovacion.
- Pagador.
- Cantidad de participantes.
- Monto total y moneda.
- Monto por participante cuando corresponda.
- Estado.

No copiar marcas, nombres o montos personales del mockup. Los fixtures deben usar nombres neutrales y banner demo.

### Proximas renovaciones

- Timeline con fecha, servicio, monto, moneda y contexto.
- Diferenciar renovacion, cobro a participantes y confirmacion del pago al proveedor.
- Warning para proximidad; danger solo para vencida o fallida.
- No depender solo del color.
- Ordenar por valores de fecha, no strings formateados.

### Recurrencias

Preparar tabla o cards con:

- Servicio.
- Frecuencia.
- Monto y moneda.
- Pagador.
- Participantes.
- Proxima fecha.
- Estado.

`Editar` debe estar disabled o marcado como proximo. En mobile usar cards o overflow local, sin scroll horizontal global.

### Participantes

- Mostrar nombre demo, servicios asociados, rol de pagador y saldo.
- Diferenciar `Debe`, `Por cobrar`, `Pagado` y `Al dia`.
- Un pagador puede tener saldos por cobrar a otros participantes.
- No usar contactos reales ni datos personales del mockup.

### Pagos compartidos

Cada registro contiene:

- Participante.
- Servicio.
- Monto y moneda.
- Fecha limite.
- Estado.
- Accion futura.

- Filtro `Todos`, `Pendientes` y `Pagados` con estado React solo si opera sobre fixtures locales.
- `Recordar`, `Ver comprobante` y `Exportar` no deben confirmar acciones inexistentes.
- Un pago cambia a `Pagado` solo mediante evidencia o confirmacion definida funcionalmente.

### Estado inicial

```text
Empieza registrando tu primera suscripcion
Agrega recurrencias para revisar fechas, costos, participantes y pagos compartidos.
```

`Ir al Dashboard` puede navegar a `/dashboard`. `Nueva suscripcion` respeta la condicion no persistente.

### Modal preview

Campos previstos:

```text
Servicio
Frecuencia
Monto
Moneda
Proxima renovacion
Participantes
```

- Anunciar claramente que no guarda.
- No ejecutar `saveModal` ni alterar listas o metricas.
- Gestionar foco, `Escape`, backdrop y retorno al trigger.
- Usar labels visibles y controles asociados.
- No usar `float` para dinero.
- Participantes deben anticipar una coleccion tipada; no persistir un string separado por comas.
- Si el preview no cumple estas condiciones, dejar la accion como `Proximamente`.

## Invariantes financieras

- Dinero usa moneda explicita y precision decimal.
- No mezclar monedas silenciosamente.
- Frecuencia y proxima fecha son necesarias para calcular recurrencias.
- Una suscripcion cancelada no genera obligaciones futuras.
- Una suscripcion pausada no equivale a cancelada.
- Participaciones deben cerrar contra el total o declarar un remanente.
- Pago al proveedor y reembolso entre participantes son eventos diferentes.
- Una renovacion no puede crear obligaciones duplicadas al recargar la vista.
- `ahorro_potencial` no es dinero disponible ni ingreso confirmado.

## Datos demo

- Centralizar en un archivo como `subscriptionDemoData.ts`.
- Usar tipos explicitos y no `any`.
- Mantener monto y moneda separados.
- Mantener pagador y participantes como roles distintos.
- Mantener renovacion, cobro y pago como eventos diferentes.
- No copiar datos personales o marcas del mockup.

## Paso 1 - Inspeccion inicial

```text
C:\Users\alepi\Downloads\finance-ready-suscripciones-mockup-interactivo.html
docs/planificacion/ep-02-finanzas-personales/hu-0109-modelo-visual-dashboard.md
docs/planificacion/ep-02-finanzas-personales/hu-0110-modelo-visual-finanzas.md
HU-0111 — documento histórico no disponible en el repositorio
docs/planificacion/ep-02-finanzas-personales/hu-0112-modelo-visual-prestamos-deudas.md
docs/DesignSystem-V1.md
frontend/apps/shell/src/App.tsx
frontend/apps/shell/src/index.css
frontend/apps/shell/tailwind.config.js
frontend/apps/suscripciones/package.json
frontend/packages/ui-kit/src/
frontend/packages/shared-types/src/index.ts
```

```powershell
cd F:\Code\Finance-Ready
rg -n "suscripciones|DomainPlaceholder|Outlet|ShellLayout" frontend/apps
```

## Paso 2 - Implementacion

1. Separar el contenido del shell y conectar `/suscripciones`.
2. Crear encabezado y seis tabs accesibles.
3. Crear metricas, lista activa y timeline.
4. Crear recurrencias, participantes y pagos compartidos.
5. Crear estado inicial.
6. Evaluar modal preview sin persistencia.
7. Aplicar tokens existentes y validar temas.

## Validaciones tecnicas

```powershell
cd F:\Code\Finance-Ready\frontend
pnpm.cmd lint
pnpm.cmd build
```

Si se crea scaffold real en `frontend/apps/suscripciones/`, sus scripts deben dejar de ser placeholders.

## Validacion manual

Validar `/suscripciones` autenticado en `1440px`, `900px` y `375px`, claro y oscuro.

Revisar:

- Una sola sidebar y header.
- Seis tabs por mouse y teclado.
- Metricas en cuatro, dos y una columna.
- Lista activa y timeline.
- Recurrencias, participantes y pagos compartidos.
- Moneda, frecuencia, fecha, pagador y participantes explicitos.
- Estados coherentes y no dependientes solo del color.
- Filtros y tabla responsive.
- Modal, foco, `Escape`, select abierto y date picker.
- Ninguna confirmacion falsa de cobro, recordatorio, pago, pausa, exportacion o guardado.
- Ausencia de scroll horizontal global.

## Cierre de HU

- [ ] El contenido refleja el mockup sin duplicar el shell.
- [ ] Se reutilizo Tailwind y el tema existente.
- [ ] Las seis tabs y sus estados son accesibles.
- [ ] Dinero, recurrencias y participaciones son inequivocos.
- [ ] No se simula persistencia, cobro o pago.
- [ ] Validaciones completadas o documentadas.

## Riesgo residual

Recurrencias, prorrateo, cobros compartidos, recordatorios, confirmacion de pagos y conversion de moneda requieren contratos y reglas funcionales posteriores.
