# HU-0305 — Integrar registro e historial de Finanzas

## Resumen ejecutivo

Reemplazar la maqueta de `/finanzas` por el historial central de eventos financieros. La
pantalla permite registrar ingresos y gastos manuales, consultar operaciones originadas por
otros dominios, conciliar y corregir sin perder trazabilidad.

## Dependencias

- `HU-0206` — libro, API, agregados básicos y reglas de corrección.
- `HU-0301` — categorías persistentes.
- `HU-0303` — productos financieros seleccionables.
- `HU-0304` — pagos especializados visibles en el historial.

## Objetivo

- Persistir el formulario `Nuevo movimiento` para ingreso/gasto manual.
- Mostrar historial paginado y filtrable.
- Diferenciar resultado, caja, obligación, ajuste y reverso.
- Implementar conciliación manual y correcciones autorizadas.
- Retirar avisos y controles preview de `HU-0110`.

## Alcance

### Incluye

- Ingreso y gasto manual confirmados.
- Cuenta/instrumento obligatorio.
- Categoría compatible o `Sin categoría`.
- Fecha efectiva visible, descripción y nota opcional.
- Moneda derivada/validada contra el instrumento.
- Historial con cursor y filtros.
- Detalle de componentes y origen.
- Editar evento manual no conciliado.
- Conciliar, revertir, devolver o ajustar según capacidades del backend.
- Advertencia de posible duplicado.
- Estados completos de red y mutación.

### No incluye

- Transferencia genérica iniciada desde este formulario en la primera entrega.
- Crear pagos de préstamo desde un formulario genérico.
- Crear pagos de tarjeta sin seleccionar ciclo.
- Próximos vencimientos en `/finanzas`.
- Importación, adjuntos o recomendaciones.
- Conversión monetaria automática.

## Decisión de UX

`Finanzas` es historial central, no un formulario universal:

- ingreso/gasto manual se crea aquí;
- compra con tarjeta se crea desde la tarjeta o acción especializada;
- pago de tarjeta se crea desde el estado de cuenta;
- desembolso/pago de préstamo se crea desde el préstamo;
- todos aparecen después en este historial.

La opción genérica `Movimiento` del preview actual se elimina.

## Formulario manual

Campos mínimos:

- tipo `income | expense`;
- cuenta o instrumento permitido;
- importe como string decimal;
- moneda explícita y coherente;
- `occurred_on`;
- descripción;
- categoría compatible;
- nota opcional.

No aceptar `user_id`, estados derivados ni IDs de recursos ajenos.

## Historial

- Orden `occurred_on DESC, id DESC`.
- Filtros por período, tipo, moneda, categoría, producto y conciliación.
- Cambiar filtros reinicia cursor.
- Load more no duplica IDs.
- Una mutación refresca historial y resúmenes relacionados.
- Cada fila muestra fecha, descripción, clase de evento, categoría cuando aplica, instrumento,
  importe/moneda y estado de conciliación.
- El detalle explica componentes: resultado, caja y obligación.

## Correcciones

- Editar solo manual no conciliado.
- Conciliar solicita confirmación y referencia opcional.
- Reverso/devolución/ajuste muestra vínculo al evento original.
- Éxito aparece solo tras respuesta backend.
- `401` cierra sesión; `404` refresca y explica indisponibilidad; conflictos muestran acción
  concreta.

## Criterios de aceptación

- [x] El modal preview se reemplaza por un formulario persistente accesible.
- [x] Solo permite ingreso/gasto manual, no un tipo ambiguo.
- [x] Instrumento es obligatorio y pertenece al usuario.
- [x] Categoría coincide con tipo o usa `Sin categoría` correcto.
- [x] Importe viaja como string y no se calcula con `number`.
- [x] La lista usa cursor y mantiene filtros estables.
- [x] Operaciones de tarjetas/préstamos aparecen con su semántica real.
- [x] Pago de tarjeta/principal no aparece como gasto.
- [x] Editar conciliado está bloqueado; ajuste/reverso permanece disponible según contrato.
- [x] Duplicado es advertencia confirmable.
- [x] Recargar conserva todos los resultados.
- [x] No se muestra `Próximos vencimientos` con datos falsos.
- [x] Loading, empty, error, success y retry son accesibles.

## Archivos probables

- `frontend/packages/shared-types/src/index.ts`
- `frontend/apps/shell/src/transactions/transactionsApi.ts`
- `frontend/apps/shell/src/transactions/money.ts`
- `frontend/apps/shell/src/finanzas/FinanzasPage.tsx`
- `frontend/apps/shell/src/finanzas/components/`
- cliente/error parser compartido extraído de `categoriesApi.ts` si existe segundo consumidor.

## Pruebas frontend recomendadas

Introducir Vitest y Testing Library si todavía no existen, cubriendo:

- serialización y formateo decimal sin pérdida;
- validación por moneda;
- mapping de errores;
- filtros/cursor y reset;
- éxito solo tras respuesta;
- bloqueo durante submit;
- foco del diálogo y anuncios accesibles;
- actualización después de mutaciones;
- semántica de compras/pagos/préstamos.

## Validación manual

- Dos usuarios y recursos aislados.
- Crear ingreso/gasto y recargar.
- Intentar categoría/instrumento ajeno.
- Conciliar y verificar bloqueo de edición.
- Crear reverso/devolución y seguir vínculo.
- Más de una página y filtros combinados.
- CLP, USD y EUR.
- Red offline, 401, 404, 409, 422 y 500.
- Mobile 375 px, desktop, claro/oscuro y teclado.

## Riesgos

- Un formulario universal puede saltarse invariantes de tarjetas/préstamos.
- Cálculo o filtrado local sobre una página da falsa completitud.
- Optimistic success puede mostrar datos no confirmados.
- Reutilizar tipos demo contamina el contrato API.

## Estado

Implementada el 2026-10-09 sobre los contratos de `HU-0206`. `/finanzas` consume el historial
paginado real, carga referencias de cuentas, categorías, tarjetas y préstamos, registra y edita
ingresos/gastos manuales, y expone conciliación y correcciones trazables. Los importes se
mantienen como strings decimales hasta la presentación.

La validación automatizada y la validación manual recomendada no se ejecutaron durante esta
implementación por la política del executor.
