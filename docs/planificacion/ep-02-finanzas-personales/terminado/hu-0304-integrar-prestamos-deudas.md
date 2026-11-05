# HU-0304 — Integrar préstamos, deudas y pagos

## Resumen ejecutivo

Reemplazar la demostración de `/prestamos-deudas` por obligaciones persistentes en ambos
sentidos, calendarios automáticos revisables y pagos enlazados al libro financiero.

## Dependencias

- `HU-0203` — cuentas desde/hacia las que se mueve dinero.
- `HU-0205` — obligaciones y amortización.
- `HU-0206` — desembolsos, pagos, anticipos, auditoría e idempotencia.

## Objetivo

- Crear y administrar `yo debo` y `me deben`.
- Previsualizar calendario antes de activar.
- Registrar pagos parciales y anticipados con desglose explícito.
- Mantener sincronizados obligación, cuenta y movimiento.

## Alcance

### Incluye

- Alias de contraparte sin datos personales adicionales.
- Formularios para principal, moneda, método, tasa/período, plazo y primera fecha.
- Métodos sin interés y cuota fija.
- CAE opcional e informativa.
- Vista de calendario por cuota y componente.
- Pago parcial y total.
- Simulación de anticipo reduciendo plazo o cuota.
- Estados activo, pagado, atrasado y archivado derivados del backend.
- Errores, confirmaciones y accesibilidad.

### No incluye

- Cobranza o envío de dinero.
- Tasas variables o indexadas.
- Cálculo automático de penalidades.
- Datos sensibles de contraparte.
- Edición destructiva de pagos confirmados.

## Flujo de creación

1. Elegir `yo debo` o `me deben`.
2. Seleccionar institución o alias de contraparte.
3. Ingresar principal, moneda, método, tasa y fechas.
4. Solicitar preview backend.
5. Mostrar capital, interés, costos y total de cada cuota.
6. Permitir corregir inputs y regenerar.
7. Seleccionar la cuenta donde se recibe o entrega el monto inicial.
8. Activar únicamente con confirmación explícita y registrar el desembolso.

La UI no debe reproducir la fórmula de amortización.

## Flujo de pago

1. Abrir obligación y cuota.
2. Seleccionar cuenta pagadora/receptora.
3. Mostrar desglose propuesto.
4. Permitir corregir capital, interés y costos antes de confirmar.
5. Enviar idempotency key.
6. Mostrar éxito después del commit conjunto.
7. Refrescar obligación, calendario, cuenta e historial.

Si una parte falla, no debe quedar movimiento sin pago ni pago sin movimiento.

## Criterios de aceptación

- [x] Los dos sentidos de obligación producen copies y flujos correctos.
- [x] El calendario viene del backend y usa decimal strings.
- [x] Tasa exige periodicidad y CAE no se presenta como tasa de cálculo.
- [x] La obligación no se activa sin revisar preview.
- [x] La activación registra el desembolso inicial en una cuenta de la misma moneda.
- [x] Pagos parciales no marcan cuota completa.
- [x] Anticipo muestra nuevo calendario antes de confirmar.
- [x] Interés/costos afectan resultado; capital solo obligación/caja.
- [x] Pago y movimiento son atómicos e idempotentes.
- [x] Reintentar no duplica pago.
- [x] Un pago conciliado se corrige mediante ajuste/reverso.
- [x] Revertir un prepago restaura el calendario anterior si no existen pagos posteriores.
- [x] El saldo pendiente y el atraso se derivan del backend.
- [x] Recursos ajenos responden como no encontrados.
- [x] La demo desaparece de la vista funcional.

## Archivos probables

- `frontend/packages/shared-types/src/index.ts`
- `frontend/apps/shell/src/loans/`
- `frontend/apps/shell/src/prestamos-deudas/PrestamosDeudasPage.tsx`
- utilidades compartidas de dinero/fecha aprobadas en la épica.

## Validación

- Lint, format check y build.
- Backend completo de loans/transactions.
- Caso sin interés y cuota fija con números conocidos.
- Pago parcial, pago completo y anticipo en ambos sentidos.
- Falla simulada antes del commit y reintento idempotente.
- Revisión de foco, teclado, mobile y temas.
- Verificación directa en DB de evento, postings, cuota, auditoría y saldos.

## Riesgos

- Calcular cuotas en frontend causa diferencias con backend.
- Copy ambiguo puede invertir `yo debo` y `me deben`.
- Permitir editar desglose después del commit rompe saldos.
- Refrescar solo una vista deja estado visual inconsistente.

## Estado

Implementada el 2026-10-01. `/prestamos-deudas` consume los contratos persistentes de
`HU-0205` y `HU-0206`, mantiene una clave idempotente durante cada reintento y ya no usa
fixtures. Se validó build, formato y lint del frontend, además de 26 pruebas de préstamos y
libro financiero y Ruff en Docker.

Corrección integral aplicada el 2026-10-09: se conectó el desembolso a la activación, se
habilitó la recuperación de obligaciones activas sin desembolso, se endureció el cierre por
componentes, se restauran calendarios al revertir prepagos y la UI muestra saldo pendiente y
mora derivados. La validación automatizada de esta corrección queda pendiente de ejecución
explícita, según la política del proyecto de probar solo a solicitud del usuario.
