# FIX-001 — Verificación de `hmac.new`

## Severidad: Sin defecto

## Épica / HU

| Épica | HU revisadas |
|---|---|
| EP-01 Identidad / Experiencia | HU-0101, HU-0102, HU-0103, HU-0104, HU-0302 |
| EP-02 Finanzas personales | HU-0201, HU-0203 |

## Evidencia corregida

Python sí expone `hmac.new(key, msg=None, digestmod='')`. Es el constructor público habitual
para crear objetos HMAC y acepta las firmas utilizadas actualmente por Finance Ready.

Se verificaron los usos en:

- `Backend/app/modules/auth/security.py`;
- `Backend/app/modules/transactions/service.py`;
- `Backend/app/modules/banks/cursor.py`.

Las llamadas entregan clave, mensaje y `digestmod` válidos. El runtime local confirmó que
`hmac.new(b"key", b"msg", "sha256")` existe y produce un digest.

## Estado: ✅ Sin acción de código requerida

Reemplazar `hmac.new` por `hmac.HMAC` no corrige un fallo y solo genera churn. Los flujos de auth y
los cursores deben investigarse por separado si presentan un error real.

## Riesgos

- La conclusión anterior era un falso positivo documental.
- No se ejecutaron suites de auth ni paginación como parte de esta verificación.
