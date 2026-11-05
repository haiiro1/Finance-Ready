# HU-0112 — Implementar el modelo visual del microfrontend Prestamos y deudas

## Objetivo

Adaptar el contenido principal de `preview (3).html` al apartado `/prestamos-deudas`, reutilizando el shell autenticado definido en HU-0109 y los colores establecidos en `docs/DesignSystem-V1.md`.

Esta HU debe incorporar solamente el contenido del dominio Prestamos y deudas. No debe copiar ni volver a implementar:

- Sidebar.
- Header o topbar.
- Busqueda global.
- Notificaciones.
- Perfil del usuario.
- Cambio de tema global.
- Cierre de sesion.

Esos elementos pertenecen al shell y deben envolver el microfrontend mediante el `Outlet` o mecanismo de composicion vigente.

## Historia de usuario

Como usuario autenticado
quiero visualizar mis obligaciones, cuotas, vencimientos y prestamos entre personas en una estructura clara
para comprender el alcance del modulo antes de implementar sus operaciones y calculos financieros reales.

## Fuente visual

Mockup proporcionado:

```text
C:\Users\alepi\Downloads\preview (3).html
```

La referencia se limita al contenido dentro de `<div class="wrap">` y al modal asociado con ese contenido.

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

- [ ] `/prestamos-deudas` se renderiza dentro del shell autenticado sin duplicar sidebar ni header.
- [ ] La pagina incluye badge, titulo, descripcion y acciones previstas para registrar pagos y obligaciones.
- [ ] Existen tabs accesibles para `Resumen`, `Mis deudas`, `Me deben`, `Historial de pagos` y `Estado inicial`.
- [ ] Resumen contiene deuda total, monto por vencer, monto vencido y proxima cuota.
- [ ] Resumen incluye distribucion por estado y por tipo sin depender solo del color.
- [ ] Existe una estructura responsive para listar obligaciones y sus estados.
- [ ] `Mis deudas` diferencia obligaciones propias de prestamos otorgados.
- [ ] `Me deben` identifica claramente al deudor, monto pendiente, cuotas y fechas acordadas.
- [ ] `Historial de pagos` diferencia pagos, abonos y sus fechas.
- [ ] El estado inicial comunica que aun no existen obligaciones registradas.
- [ ] Los datos demo quedan identificados como demostrativos y no se presentan como informacion real.
- [ ] Todos los montos tienen moneda explicita y no se mezclan monedas silenciosamente.
- [ ] Monto total, monto pagado y saldo pendiente se muestran como magnitudes diferentes.
- [ ] `Pendiente`, `Por vencer`, `Vencida`, `Pagada` y `Al dia` no pueden representarse como estados equivalentes o contradictorios.
- [ ] Una obligacion futura no usa danger solo por ser deuda.
- [ ] La fecha de proxima cuota no se confunde con la fecha de creacion ni con el vencimiento total.
- [ ] El modal no confirma persistencia mientras no exista integracion real.
- [ ] La vista funciona en claro y oscuro con tokens ya configurados por el shell.
- [ ] Inputs, selects, options, date picker, tabs, tablas, cards y modales mantienen contraste suficiente en ambos temas.
- [ ] El contenido funciona en desktop, tablet y mobile sin scroll horizontal global.
- [ ] No se copia `<style>`, `<script>`, handlers inline ni manipulacion directa del DOM.
- [ ] No se agregan dependencias externas para tabs, graficos, tablas, iconos o modales.
- [ ] `pnpm.cmd lint` y `pnpm.cmd build` pasan.

## Decision de arquitectura

El repositorio contiene `frontend/apps/prestamos-deudas/package.json`, pero el paquete puede continuar sin scaffold o composicion real con el shell.

- Si existe un mecanismo de composicion, el contenido debe vivir en `frontend/apps/prestamos-deudas/` y exportarse mediante ese contrato.
- Si no existe, debe vivir temporalmente en `frontend/apps/shell/src/prestamos-deudas/` y conectarse a `/prestamos-deudas`.
- No inventar Module Federation, iframes, un segundo router o un segundo `ThemeProvider`.
- Documentar la ubicacion temporal como deuda arquitectonica.
- No importar componentes internos de Dashboard, Finanzas o Bancos y tarjetas.
- Los componentes genericos deben provenir de `@finance-ready/ui-kit`; las reglas de deuda deben permanecer dentro del dominio.

## Nota obligatoria sobre Tailwind y temas

No repetir el problema detectado durante HU-0110.

La configuracion Tailwind 4 y los tokens globales pertenecen al shell:

```text
frontend/apps/shell/src/index.css
frontend/apps/shell/tailwind.config.js
```

Confirmar que `index.css` conserve:

```css
@import 'tailwindcss';
@config '../tailwind.config.js';
@source '../../../packages/ui-kit/src';
@variant dark (&:where(.dark, .dark *));
```

Reglas:

- No duplicar `@config`, `@source`, `@variant`, variables `:root` o `.dark` dentro del dominio.
- No crear una segunda paleta ni copiar variables hardcoded del mockup.
- Usar `bg-background`, `bg-card`, `bg-popover`, `text-foreground`, `text-muted-foreground`, `border-border`, `border-input` y `bg-primary`.
- Si una utilidad semantica no genera estilos, revisar primero la carga de `tailwind.config.js`.
- No añadir otro `ThemeProvider` ni modificar `data-theme` manualmente.
- Validar `<select>`, `<option>` y `input[type="date"]` abiertos o activos en claro y oscuro.
- Modales y popovers deben tener superficie opaca; el overlay no debe alterar la opacidad del dialogo.
- Cualquier cambio en `index.css` requiere regresion visual en autenticacion, dashboard, finanzas y bancos-tarjetas.

## Decision de alcance

### Incluye

- Contenido visual del modulo Prestamos y deudas.
- Tabs y paneles locales.
- Metricas y distribuciones demostrativas o vacias.
- Tabla o lista responsive de obligaciones.
- Vistas `Mis deudas`, `Me deben`, `Historial de pagos` y `Estado inicial`.
- Preview no persistente del formulario de deuda o prestamo, si cumple accesibilidad y claridad.
- Componentes presentacionales y tipos locales del dominio.
- Fixtures tipados cuando sean necesarios para validar la composicion.

### No incluye

- Sidebar o header propios.
- Registro real de obligaciones, prestamos o pagos.
- Calculo de cuotas, intereses, amortizacion o mora.
- Persistencia o integracion backend.
- Recordatorios, cobros o notificaciones reales.
- Planes de pago.
- Filtros productivos.
- Modificacion de contratos compartidos sin una HU funcional.
- Librerias externas de charts, tablas, iconos o formularios.

## Modelo visual esperado

### Encabezado del dominio

```text
Proximo modulo
Prestamos y deudas
Seguimiento de deudas, cuotas y prestamos entre personas.
```

Acciones previstas:

```text
Registrar pago
Nueva deuda o prestamo
```

Mientras no exista persistencia:

- No confirmar pagos ni obligaciones guardadas.
- No mostrar toasts de exito falsos.
- Usar acciones disabled, marcadas como `Proximamente` o previews no persistentes.

### Tabs

```text
Resumen
Mis deudas
Me deben
Historial de pagos
Estado inicial
```

Reglas:

- Implementar con estado React, no con selectores DOM.
- Usar semantica accesible con `aria-selected` y paneles asociados.
- Preservar foco visible y navegacion por teclado.
- Permitir desplazamiento horizontal local en mobile si las tabs no caben.
- La tab activa usa teal suave mediante tokens existentes.

### Metricas

```text
Deuda total
Por vencer
Vencidas
Proxima cuota
```

Reglas:

- Cuatro columnas en desktop, dos en tablet y una en mobile.
- Sin fuente real, mostrar `Sin datos` o marcar toda la seccion como demo.
- Cada importe incluye moneda, por ejemplo `CLP`.
- `Por vencer` requiere una ventana temporal definida; no asumir arbitrariamente 30 dias en produccion.
- `Vencidas` solo incluye obligaciones con fecha vencida y saldo pendiente.
- `Proxima cuota` debe incluir obligacion, fecha, monto y moneda.
- Un aumento de deuda no se clasifica automaticamente como error sin contexto.

### Deuda por estado

Estados previstos:

```text
Al dia
Por vencer
Vencida
Pagada
```

Reglas:

- El grafico debe tener leyenda textual con monto, moneda y porcentaje.
- El total de segmentos debe coincidir con la deuda total bajo la misma moneda y fecha de corte.
- No dibujar donut con proporciones inventadas fuera de una vista demo identificada.
- Success, warning y danger deben acompañarse con texto, no ser la unica señal.

### Deuda por tipo

Tipos previstos:

```text
Tarjetas de credito
Prestamos personales
Prestamos entre personas
Prestamos otorgados
```

Reglas:

- Las barras deben incluir valor textual y porcentaje.
- El porcentaje requiere denominador comun y moneda compatible.
- No mezclar `Me deben` con deuda propia al calcular carga financiera personal.
- Los prestamos otorgados son cuentas por cobrar, no deuda del usuario.

### Mis obligaciones

Cada registro debe reservar espacio para:

- Nombre de obligacion.
- Tipo.
- Acreedor o deudor, con rol explicito.
- Moneda.
- Monto original.
- Monto pagado.
- Saldo pendiente.
- Proxima cuota.
- Fecha de vencimiento cuando aplique.
- Estado.
- Acciones futuras.

En mobile, priorizar cards o tabla con overflow local y encabezados accesibles. No forzar una tabla ilegible en el viewport completo.

### Mis deudas

- Mostrar solo obligaciones donde el usuario es deudor.
- Diferenciar entidad financiera, tarjeta y persona.
- Mostrar saldo pendiente, proxima fecha y estado.
- `Agregar deuda` no debe persistir durante esta HU.

### Me deben

- Mostrar solo prestamos otorgados donde el usuario es acreedor.
- Identificar deudor, monto original, abonos, saldo y proxima fecha acordada.
- No sumar este saldo como dinero disponible.
- No marcar automaticamente como ingreso hasta que exista un pago confirmado.
- Recordatorios o cobros quedan fuera de alcance.

### Historial de pagos

Cada movimiento futuro debe incluir:

- Obligacion relacionada.
- Tipo: pago o abono.
- Fecha efectiva.
- Monto y moneda.
- Actor que realizo el pago cuando aplique.
- Estado de confirmacion.

No usar verde para todos los pagos sin distinguir si reducen deuda propia o representan cobros recibidos.

### Estado inicial

```text
Empieza registrando tu primera obligacion
Cuando agregues una deuda o prestamo, podras revisar cuotas, fechas, pagos y saldos pendientes.
```

- `Ir al Dashboard` puede navegar a `/dashboard`.
- `Nueva deuda o prestamo` debe respetar la condicion no persistente.

### Modal de deuda o prestamo

Campos visuales previstos:

```text
Tipo
Nombre
Moneda
Monto total
Proxima fecha de pago
```

Condiciones:

- Debe anunciar que no guarda informacion.
- No ejecutar `saveModal`, mostrar exito ni alterar metricas o listas.
- Cierre por boton, backdrop y tecla `Escape`.
- Gestionar foco inicial y devolverlo al trigger.
- Labels visibles y controles asociados.
- Superficie opaca `bg-popover` o `bg-card`.
- Inputs, options y date picker legibles en ambos temas.
- No convertir dinero a `float`.
- No inferir cuotas, intereses o vencimientos desde campos incompletos.
- Si el preview no cumple estas condiciones, mantener las acciones como `Proximamente`.

## Invariantes financieras obligatorias

- Todo importe debe conservar moneda explicita.
- Dinero futuro debe usar `Decimal` o tipos numericos de precision explicita en backend; nunca `float`.
- `saldo_pendiente = monto_original + costos_financieros_confirmados - pagos_confirmados`, bajo reglas de negocio definidas.
- Un saldo no puede ser negativo sin una regla explicita de sobrepago o saldo a favor.
- Una obligacion `paid` no puede mantener saldo pendiente mayor que cero.
- Una obligacion `overdue` requiere fecha vencida, saldo pendiente y ausencia de pago suficiente.
- `pending` y `overdue` no deben coexistir como estado principal sin una jerarquia definida.
- Una cuota pagada no puede seguir marcada como pendiente.
- Fechas deben usar zona horaria y semantica acordadas; no comparar fechas mediante strings formateados.
- Prestamos otorgados y deudas propias deben permanecer separados en calculos y visualizacion.

## Datos demo y contratos visuales

Si se necesitan fixtures:

- Centralizarlos en un archivo como `debtDemoData.ts`.
- Usar tipos explicitos; no usar `any`.
- Marcar datos demo en codigo e interfaz.
- No copiar nombres, emails, instituciones o montos personales del mockup.
- Mantener importes y moneda como campos separados.
- Mantener monto original, pagado y pendiente como campos distintos.
- Mantener fecha de proxima cuota y vencimiento como campos distintos.
- Mantener rol `debtor` o `creditor` explicito.
- Mantener estados coherentes y mutuamente validables.

## Reglas de color y estilo

- Fondo: `background`.
- Cards: `card`.
- Modal y dropdown: `popover`.
- Texto principal: `foreground`.
- Texto secundario: `muted-foreground`.
- Accion primaria y tab activa: teal.
- Al dia o pagada: success/emerald.
- Por vencer: warning/amber.
- Vencida o error: danger/rose.
- Estados informativos: info/sky existente.
- Deshabilitado: muted/slate.
- Sin glassmorphism, gradientes decorativos o colores neon.
- Sombras minimas y radios consistentes con el shell.

Los colores del mockup deben traducirse a tokens del sistema, no copiarse literalmente.

## Paso 1 - Inspeccion inicial

```text
C:\Users\alepi\Downloads\preview (3).html
docs/planificacion/ep-02-finanzas-personales/hu-0109-modelo-visual-dashboard.md
docs/planificacion/ep-02-finanzas-personales/hu-0110-modelo-visual-finanzas.md
HU-0111 — documento histórico no disponible en el repositorio
docs/DesignSystem-V1.md
frontend/apps/shell/src/App.tsx
frontend/apps/shell/src/index.css
frontend/apps/shell/tailwind.config.js
frontend/apps/shell/src/shell/ShellLayout.tsx
frontend/apps/prestamos-deudas/package.json
frontend/packages/ui-kit/src/
frontend/packages/shared-types/src/index.ts
```

```powershell
cd F:\Code\Finance-Ready
rg -n "prestamos-deudas|DomainPlaceholder|Outlet|ShellLayout" frontend/apps
rg -n "@config|@source|@variant|background|card|popover|foreground|primary|warning|destructive" frontend/apps/shell/src/index.css frontend/apps/shell/tailwind.config.js
```

## Paso 2 - Separar el contenido del shell

1. Identificar el contenedor proporcionado por HU-0109.
2. Implementar solo el equivalente de `.wrap` del mockup.
3. No añadir `min-h-screen`, sidebar, topbar, busqueda o `ThemeProvider`.
4. Evitar padding duplicado entre shell y pagina.
5. Conectar a `/prestamos-deudas` sin crear rutas alternativas.

## Paso 3 - Implementar encabezado y tabs

1. Crear badge, titulo, descripcion y acciones.
2. Implementar tabs con estado React y semantica accesible.
3. No simular pagos ni persistencia.
4. Aplicar tokens semanticos existentes.

## Paso 4 - Implementar Resumen

1. Crear metricas responsive.
2. Crear distribucion por estado y tipo.
3. Crear tabla o lista de obligaciones.
4. Usar demo o estado vacio honesto.
5. No calcular totales financieros dentro de componentes presentacionales.

## Paso 5 - Implementar vistas secundarias

1. Crear `Mis deudas`.
2. Crear `Me deben` sin mezclar cuentas por cobrar con deuda propia.
3. Crear `Historial de pagos`.
4. Crear `Estado inicial`.
5. Mantener acciones no disponibles claramente identificadas.

## Paso 6 - Evaluar el modal preview

1. Implementar solo si comunica que no guarda.
2. Reutilizar el patron de modal corregido desde HU-0110.
3. Validar select, options, date picker, overlay y superficie en ambos temas.
4. No mutar fixtures ni mostrar confirmacion.
5. Si no aporta valor verificable, dejar acciones como `Proximamente`.

## Paso 7 - Responsive y accesibilidad

1. Validar metricas en cuatro, dos y una columna.
2. Colapsar distribuciones a una columna.
3. Usar overflow local o cards para obligaciones en mobile.
4. Validar tabs con teclado.
5. Verificar foco, contraste y nombres accesibles.
6. Evitar que el modal quede cortado con teclado movil o viewport bajo.

## Validaciones tecnicas

```powershell
cd F:\Code\Finance-Ready\frontend
pnpm.cmd lint
pnpm.cmd build
```

Si se crea un scaffold real en `frontend/apps/prestamos-deudas/`, sus scripts deben dejar de ser placeholders y participar en las validaciones.

## Validacion manual

Abrir autenticado:

```text
http://localhost:5173/prestamos-deudas
```

Validar:

- Una sola sidebar y un solo header.
- Desktop `1440px`, tablet `900px` y mobile `375px`.
- Tema claro y oscuro.
- Tabs por mouse y teclado.
- Metricas en cuatro, dos y una columna.
- Distribucion por estado y tipo con equivalentes textuales.
- Tabla o cards legibles en mobile.
- Moneda explicita en todos los importes demo.
- Diferencia entre monto original, pagado y pendiente.
- Diferencia entre deuda propia y prestamo otorgado.
- Diferencia entre proxima cuota y vencimiento.
- Coherencia de estados `Al dia`, `Por vencer`, `Vencida` y `Pagada`.
- Acciones no disponibles sin mensajes falsos de exito.
- Modal, foco, backdrop y `Escape` si se implementa.
- Select, options y date picker en ambos temas.
- Superficies `card` y `popover` opacas.
- Sin scroll horizontal global, contenido cortado ni padding duplicado.
- Regresion visual en `/dashboard`, `/finanzas` y `/bancos-tarjetas` si cambia `index.css`.

## Cierre de HU

- [ ] El contenido refleja el mockup sin duplicar el shell.
- [ ] La paleta usa el Design System real.
- [ ] La configuracion Tailwind existente fue reutilizada y no duplicada.
- [ ] La vista funciona en claro, oscuro y mobile.
- [ ] Los estados demo o vacios son honestos.
- [ ] Dinero, monedas, cuotas, fechas y estados no son ambiguos.
- [ ] Deudas propias y prestamos otorgados permanecen separados.
- [ ] No se simula persistencia, pagos, cobros ni calculos.
- [ ] La ubicacion temporal o composicion real queda documentada.
- [ ] `pnpm.cmd lint` pasa o el fallo queda documentado.
- [ ] `pnpm.cmd build` pasa o el fallo queda documentado.
- [ ] La validacion manual fue completada o sus brechas quedaron documentadas.

## Riesgo residual

- `frontend/apps/prestamos-deudas/` puede continuar sin scaffold ni composicion real.
- Los fixtures validan estructura visual, no calculos de deuda o amortizacion.
- Cuotas, intereses, mora, pagos parciales y saldos requieren reglas backend y contratos compartidos.
- Sin moneda base no deben agregarse obligaciones de monedas distintas.
- Prestamos entre personas requieren definicion de roles, confirmacion de pagos y tratamiento de disputas en HUs posteriores.
