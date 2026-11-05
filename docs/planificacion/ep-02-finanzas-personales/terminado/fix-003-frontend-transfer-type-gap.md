# FIX-003 — Frontend `ManualFinancialEventCreateRequest` no incluye `account_transfer`

## Severidad: 🟡 Media (contrato cross-layer incompleto)

## Épica / HU

| Épica | HU afectadas |
|---|---|
| EP-02 Finanzas personales | HU-0206 (libro de movimientos), HU-0305 (integración movimientos) |

## Evidencia

### Backend (`Backend/app/modules/transactions/schemas.py`, L145–204)

`ManualEventCreate.kind` acepta `manual_income`, `manual_expense` y `account_transfer`.
La transferencia requiere `source_account_id` y `target_account_id` en lugar de
`account_id` y `category_id`.

### Frontend (`frontend/packages/shared-types/src/index.ts`, L518–527)

```typescript
export type ManualFinancialEventCreateRequest = {
  kind: 'manual_income' | 'manual_expense';  // ← falta account_transfer
  account_id: number;                        // ← no tiene source/target
  category_id: number;
  ...
};
```

### FinanzasPage.tsx (líneas 83, 1796)

La UI sí tiene labels para `account_transfer` en el tipo `FinancialEventKind` y en
funciones de presentación, pero el tipo de creación no lo permite.

## Causa raíz

El tipo `ManualFinancialEventCreateRequest` fue diseñado solo para los 2 kinds iniciales
del MVP (income/expense) y no se actualizó cuando el backend incorporó
`account_transfer` en el ledger.

## Plan de solución

Actualizar `ManualFinancialEventCreateRequest` en `shared-types` para soportar la
variante de transferencia, o crear un tipo `AccountTransferCreateRequest` separado:

```typescript
export type AccountTransferCreateRequest = {
  kind: 'account_transfer';
  source_account_id: number;
  target_account_id: number;
  amount: string;
  currency: CurrencyCode;
  occurred_on: string;
  description: string;
  note?: string | null;
};
```

Y crear un tipo unión:

```typescript
export type CreateFinancialEventRequest =
  | ManualFinancialEventCreateRequest
  | AccountTransferCreateRequest;
```

### Archivos a modificar

1. `frontend/packages/shared-types/src/index.ts` — añadir el tipo de transferencia.
2. `frontend/apps/shell/src/finanzas/FinanzasPage.tsx` — evaluar si el formulario
   necesita una variante de UI para transferencias.

### Validación

- TypeScript compila sin errores en el workspace.
- El envío de una transferencia desde el frontend produce 201 en el backend.

## Riesgos

- No bloquea la funcionalidad actual (income/expense). La transferencia solo no se puede
  invocar desde el tipo estricto del frontend.

## Estado: ✅ Implementado

### Evidencia de cierre

- [x] `AccountTransferCreateRequest` representa origen y destino sin cuenta o categoría manual.
- [x] `CreateFinancialEventRequest` discrimina movimientos manuales y transferencias.
- [x] El cliente de transactions acepta la unión en el endpoint de creación.
- [ ] Compilar TypeScript en el workspace.
- [ ] Confirmar un `201` contra el backend con dos cuentas propias de igual moneda.

La UI de Finanzas continúa creando solo ingresos y gastos; una experiencia de transferencia
completa requiere un alcance de producto separado.
