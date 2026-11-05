# HU-0303 — Integrar instituciones, cuentas y tarjetas

## Resumen ejecutivo

Reemplazar los datos demo de `/bancos-tarjetas` por instituciones, cuentas y tarjetas del
usuario autenticado. La pantalla administra productos reales y muestra saldos derivados del
libro solo cuando `HU-0206` esté disponible.

## Dependencias

- `HU-0202` — preferencias y auditoría.
- `HU-0203` — instituciones y cuentas.
- `HU-0204` — tarjetas y ciclos.
- `HU-0206` — saldos derivados, si se muestran valores corrientes.
- Migraciones aplicadas y validadas en PostgreSQL.

## Objetivo

- Integrar CRUD/archivado de instituciones, cuentas y tarjetas.
- Mostrar diferencias reales entre débito, crédito y prepago.
- Configurar libros por moneda y reglas de ciclo.
- Eliminar fixtures y formularios preview que aparenten persistencia.

## Alcance

### Incluye

- Contratos TypeScript equivalentes a schemas backend.
- Cliente HTTP autenticado y errores de dominio.
- Listados, detalle, creación, edición, archivado y restauración.
- Posición inicial de cuenta y fecha.
- Configuración segura de tarjeta con últimos cuatro.
- Libros por moneda, límites y fechas de ciclo.
- Estados loading, empty, error, success y submitting.
- Desktop/mobile, claro/oscuro y accesibilidad.

### No incluye

- PAN completo, CVV, PIN, credenciales o conexión bancaria.
- Importación de cartolas.
- Compra o pago desde la plataforma.
- Formulario de compra con tarjeta; se integra junto al libro en `HU-0305`.
- Conversión o totales multimoneda.

## Reglas frontend

- Corregir `Money.amount` de `number` a `string` antes de consumir importes reales.
- Separar tipos API de tipos de demo y eliminar fixtures de la vista activa.
- No usar `Number(amount)` para cálculos o totales.
- Los formularios aceptan strings canónicos sin separadores de miles para la API y muestran
  formato localizado solo en presentación.
- Reutilizar `ui-kit`; extraer componentes compartidos solo con más de un consumidor real.
- `401` limpia sesión; `404` no revela recursos; `409/422` se mapean a mensajes accionables.
- Éxito se anuncia únicamente después de confirmación backend.

## Experiencia esperada

### Instituciones y cuentas

- Crear institución con nombre y alias opcional.
- Crear cuenta con tipo, moneda, posición inicial y fecha.
- Explicar en lenguaje simple para qué sirve cada tipo de cuenta al crearla y en su tarjeta.
- Presentar la posición inicial como punto de partida, aclarando que no es un ingreso.
- Mostrar `Efectivo — CLP` aprovisionado.
- Distinguir posición inicial de ingresos del período.
- Archivar explicando que el historial permanece.

### Tarjetas

- Elegir débito, crédito o prepago.
- Débito exige cuenta vinculada.
- Crédito configura uno o más libros por moneda.
- Prepago muestra saldo propio derivado.
- Ingresar solo red, últimos cuatro y vencimiento opcional.
- Configurar cierre, vencimiento y límite por moneda.
- Cupo, monto facturado, cierre, vencimiento y pago mínimo exponen ayuda contextual `?`
  disponible por hover, foco de teclado y toque, sin ocupar espacio permanente en cada tarjeta.
- Nunca renderizar campos para CVV o número completo.

## Criterios de aceptación

- [x] `/bancos-tarjetas` no usa datos demo como si fueran reales.
- [x] La vista carga solo productos del usuario autenticado.
- [x] Crear/editar/archivar/restaurar persiste tras recargar.
- [x] Monedas permanecen separadas visualmente.
- [x] Débito, crédito y prepago muestran formularios y reglas diferentes.
- [x] Los conceptos financieros de tarjetas tienen ayuda contextual accesible por mouse, teclado
  y toque.
- [x] Los tipos de cuenta y su punto de partida se explican con textos breves y accesibles.
- [x] Campos sensibles no existen en UI, requests, errores ni logs.
- [x] Una institución/cuenta archivada no aparece como opción para nuevas operaciones.
- [x] Los saldos visibles provienen de backend; no se calculan desde una página local.
- [x] Loading, empty, error, success y reintento están cubiertos.
- [x] Funciona con teclado, foco, mobile y ambos temas.

## Archivos probables

- `frontend/packages/shared-types/src/index.ts`
- `frontend/apps/shell/src/banks/`
- `frontend/apps/shell/src/cards/`
- `frontend/apps/shell/src/bancos-tarjetas/BancosTarjetasPage.tsx`
- `frontend/packages/ui-kit/src/`
- `frontend/apps/shell/package.json` si se incorpora infraestructura de tests.

## Validación

Backend:

- Ruff, Pytest, Alembic heads y suite ownership relacionada.

Frontend:

- Lint, format check y build.
- Tests de serialización monetaria y formularios si se incorpora Vitest/Testing Library.
- Flujo manual con dos usuarios, tres tipos de tarjeta y varias monedas.
- Recarga después de cada mutación.
- Mobile 375 px, desktop, claro y oscuro.

## Riesgos

- Mantener fixtures junto a respuestas reales puede mezclar saldos.
- Formatear con `number` reintroduce pérdida de precisión.
- Un formulario genérico para todos los tipos crea estados inválidos.
- Mostrar saldo antes de `HU-0206` obligaría a persistir un valor derivable.

## Estado

Implementada el 2026-09-30. Instituciones, cuentas y tarjetas usan datos persistidos del usuario:
CRUD, archivado, restauración, libros por moneda y ajuste del ciclo abierto. Débito, crédito y
prepago exponen reglas distintas y la ayuda financiera está disponible por mouse, teclado y
toque. Los montos facturados, pagos mínimos y saldos de prepago no se inventan en la vista: se
mostrarán cuando exista una lectura backend específica para esos agregados.
