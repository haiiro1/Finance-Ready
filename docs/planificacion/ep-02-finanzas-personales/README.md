# EP-02 — Finanzas personales

## Objetivo de la épica

Convertir las pantallas financieras actuales en una experiencia persistente y explicable
para registrar productos, compras, ingresos, gastos, obligaciones y pagos sin mezclar flujo
de caja, resultado financiero ni monedas.

La épica debe terminar con `/finanzas` como historial central de hechos monetarios. Las
operaciones especializadas se originan en su dominio: compras y estados de cuenta en
`cards`, calendarios y pagos en `loans`, y movimientos manuales en `transactions`.

## Evidencia del estado actual

- `HU-0110` implementó únicamente el modelo visual de `/finanzas`.
- `HU-0201` implementó categorías financieras persistentes.
- `HU-0202` implementó preferencias financieras, categorías iniciales protegidas y auditoría.
- `HU-0203` implementó instituciones, cuentas, archivado y `Efectivo — CLP` idempotente.
- `HU-0204` implementó tarjetas seguras, libros por moneda y ciclos de facturación.
- `HU-0205` implementó préstamos, deudas, calendarios y simulaciones de prepago.
- `HU-0301` integró categorías en `/configuracion`.
- `HU-0304` integró préstamos, calendarios, pagos y prepagos en `/prestamos-deudas`.
- `HU-0305` integró el registro manual, historial, filtros, conciliación y correcciones en
  `/finanzas`.
- `transactions` persiste movimientos y conciliaciones desde `HU-0206`.
- `cards`, `banks` y `loans` ya exponen productos persistentes.
- Los importes de contratos financieros se tipan como strings decimales en `shared-types`.

## HUs históricas terminadas

| HU | Relación |
|---|---|
| [HU-0109](terminado/hu-0109-modelo-visual-dashboard.md) | Modelo visual del dashboard consumidor de dominios financieros |
| [HU-0110](terminado/hu-0110-modelo-visual-finanzas.md) | Maqueta visual honesta de `/finanzas` |
| `HU-0111` | Referencia histórica para Bancos y tarjetas; el documento fuente no está disponible |
| [HU-0112](terminado/hu-0112-modelo-visual-prestamos-deudas.md) | Modelo visual de préstamos y deudas |
| [HU-0113](terminado/hu-0113-modelo-visual-suscripciones.md) | Modelo visual de suscripciones |
| [HU-0114](terminado/hu-0114-modelo-visual-reportes.md) | Modelo visual de reportes |
| [HU-0115](terminado/hu-0115-modelo-visual-configuracion.md) | Modelo visual de Configuración |
| [HU-0201](terminado/hu-0201-categorias-financieras.md) | CRUD backend de categorías |
| [HU-0202](terminado/hu-0202-fundamentos-financieros-auditoria.md) | Preferencias, aprovisionamiento y auditoría financiera |
| [HU-0204](terminado/hu-0204-tarjetas-ciclos-facturacion.md) | Tarjetas, libros por moneda y ciclos de facturación |
| [HU-0205](terminado/hu-0205-prestamos-deudas-amortizacion.md) | Préstamos, deudas y calendarios de amortización |
| [HU-0301](terminado/hu-0301-integrar-categorias-configuracion.md) | Integración de categorías en Configuración |

## HUs terminadas

| HU | Capacidad | Dependencias principales |
|---|---|---|
| [HU-0203](terminado/hu-0203-instituciones-cuentas-efectivo.md) | Instituciones, cuentas y efectivo | HU-0202 |
| [HU-0206](terminado/hu-0206-libro-movimientos-conciliacion.md) | Libro de movimientos, pagos, ajustes y conciliación | HU-0203, HU-0204, HU-0205 |
| [HU-0303](terminado/hu-0303-integrar-productos-financieros.md) | Integrar instituciones, cuentas y tarjetas | HU-0203, HU-0204, HU-0206 |
| [HU-0304](terminado/hu-0304-integrar-prestamos-deudas.md) | Integrar préstamos y pagos | HU-0205, HU-0206 |
| [HU-0305](terminado/hu-0305-integrar-movimientos-finanzas.md) | Integrar registro e historial de Finanzas | HU-0206, HU-0301 |
| [HU-0306](terminado/hu-0306-integrar-resumen-analitica-finanzas.md) | Métricas y visualizaciones reales | HU-0206, HU-0305 |
| [HU-0308](terminado/hu-0308-redisenar-prestamos-deudas.md) | Rediseñar e integrar el resumen operativo de préstamos y deudas | HU-0205, HU-0206, HU-0304 |

## HUs no terminadas

No hay HUs sin terminar registradas en esta épica.

## Fixes terminados

- [FIX-001 — Verificación de `hmac.new`](../ep-00-fundaciones-tecnicas/terminado/fix-001-hmac-new-attributeerror.md)
  es transversal y confirmó que los cursores firmados no requieren cambios.
- [FIX-002 — Alias del import `timezone`](terminado/fix-002-timezone-shadowing.md)
- [FIX-003 — Contrato frontend de transferencias](terminado/fix-003-frontend-transfer-type-gap.md)
- [FIX-004 — Autenticación de routers placeholder](terminado/fix-004-placeholder-routers-no-auth.md)
- [FIX-005 — Verificación de timezone en auditoría](terminado/fix-005-audit-timezone-verification.md)

## Plan transversal

- [Modelo financiero y trazabilidad](plan-modelo-financiero-trazabilidad.md)

Este plan es una puerta de diseño: sus invariantes deben reflejarse en contratos y pruebas
antes de implementar persistencia de dinero.

## Decisiones de producto aprobadas

- V1 comienza con registro manual; importaciones y conexiones bancarias quedan para V2.
- Se admiten CLP, USD y EUR sin conversiones implícitas.
- CLP es el valor predeterminado, nunca una moneda implícita.
- Todo movimiento monetario afecta una cuenta, efectivo, tarjeta u obligación identificada.
- Se crea de forma idempotente `Efectivo — CLP` con saldo inicial cero.
- El saldo inicial es una posición de apertura y no un ingreso.
- Categorías clasifican resultado financiero; no representan instrumentos ni obligaciones.
- Existen categorías iniciales editables y una categoría técnica protegida `Sin categoría`
  para cada tipo.
- Una compra con tarjeta es gasto en la fecha de compra; pagar la tarjeta reduce deuda y no
  vuelve a contabilizar el gasto.
- Gastos adquiridos y salidas de dinero se muestran por separado.
- Tarjetas guardan solo alias, banco, tipo, red, últimos cuatro dígitos y vencimiento
  opcional; nunca PAN completo, CVV, PIN ni credenciales.
- Una tarjeta puede mantener libros de facturación separados por moneda.
- Las compras en cuotas conservan precio, intereses, costos y un ciclo inicial ajustable.
- Ciclos abiertos admiten correcciones; ciclos cerrados o pagados requieren ajustes o
  reversos trazables.
- Un préstamo recibido y su capital no son ingreso; pagar capital no es gasto. Intereses,
  seguros y comisiones sí afectan gastos.
- Préstamos cubren `yo debo` y `me deben`, pagos parciales y anticipados.
- V1 calcula calendarios sin interés y de cuota fija, con tasa y periodicidad explícitas.
- CAE es informativa y no se usa directamente para calcular cuotas.
- Penalidades por atraso solo se registran cuando son conocidas; no se estiman.
- Contrapartes personales guardan solo alias, sin RUT ni datos de contacto.
- Antes de conciliar se puede editar; después se corrige mediante ajuste o reverso.
- La conciliación es manual en V1.
- Los posibles duplicados generan advertencia, no bloqueo.
- Recursos financieros con historial se archivan y nunca se borran físicamente.
- Ownership es individual en V1; no existen productos compartidos ni acceso familiar.
- Meses de Finanzas son calendario en `America/Santiago`; ciclos de tarjeta son períodos
  independientes.
- No se adjuntan comprobantes en V1.

## No-objetivos de V1

- Procesar pagos o permitir compras desde Finance Ready.
- Guardar datos completos de tarjeta o credenciales bancarias.
- Importar cartolas, CSV, correos o datos desde bancos.
- Convertir monedas o calcular un total multimoneda.
- Compartir productos entre usuarios.
- Presupuestos, jerarquías de categorías o recomendaciones personalizadas.
- Adjuntar boletas o documentos.
- Calcular penalidades contractuales no informadas.

## Secuencia de implementación

1. Aprobar el modelo transversal y `HU-0202`.
2. Implementar cuentas e instituciones (`HU-0203`).
3. Implementar productos de tarjeta y ciclos (`HU-0204`).
4. Implementar obligaciones y calendarios (`HU-0205`).
5. Implementar el libro y la orquestación atómica (`HU-0206`).
6. Integrar productos y obligaciones en frontend (`HU-0303`, `HU-0304`).
7. Reemplazar la maqueta de Finanzas por datos reales (`HU-0305`).
8. Activar métricas y visualizaciones (`HU-0306`).
9. Rediseñar Préstamos y deudas sobre contratos persistentes (`HU-0308`).

No implementar una HU de integración contra endpoints placeholder.

## Riesgos transversales

- Contabilizar compra y pago de tarjeta como gastos duplica resultados.
- Tratar desembolsos o capital de préstamos como ingresos/gastos distorsiona métricas.
- Usar `float`, JSON number o `Number(amount)` pierde precisión.
- Mezclar monedas sin conversión crea saldos falsos.
- Un modelo genérico `associated_thing_id` produciría referencias sin integridad.
- Editar hechos conciliados rompe estados de cuenta y saldos históricos.
- Calcular agregados desde una página del historial devuelve totales incompletos.
- Validar constraints monetarios solo con SQLite genera falsa confianza.
- Implementar frontend antes del contrato puede consolidar semántica demo incorrecta.

## Definición de cierre de la épica

- Todas las HUs planificadas están cerradas o explícitamente reprogramadas.
- Los importes usan `Decimal`, `NUMERIC(19,4)` y decimal strings.
- Ownership y no revelación cross-user están probados en todos los recursos.
- Migraciones convergen desde una base nueva y una actualizada.
- Pagos especializados actualizan obligación y movimiento de forma atómica e idempotente.
- `/finanzas` no muestra fixtures ni acciones de guardado falsas.
- Saldos, gastos, flujo y deuda son reconciliables y explicables.
- Backend Ruff/Pytest y frontend lint/format/build pasan.
- Flujos críticos fueron validados en PostgreSQL, desktop/mobile y claro/oscuro.
