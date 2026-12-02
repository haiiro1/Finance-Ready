# Exportación de datos personales

## Contrato

`POST /api/v1/auth/data-export` requiere sesión autenticada y una confirmación que coincida con el
correo de la cuenta. Responde un archivo JSON con `Cache-Control: no-store`.

El formato `finance-ready.personal-data-export` versión `1.0` incluye:

- `generated_at` y `cutoff_at` en UTC;
- modo de entrega y confirmación de que no se almacena un artefacto servidor;
- dominios incluidos, colecciones exportadas y dominios aún no disponibles;
- importes como strings decimales y monedas en campos separados.

La generación es síncrona y completa en memoria. Si alguna lectura o serialización falla, no se
entrega un archivo parcial. Al no persistir el artefacto, no existe URL reutilizable, retención ni
caducidad servidor.

## Inventario incluido

| Dominio | Colecciones |
|---|---|
| `auth` | perfil del usuario, sin credenciales |
| `settings` | preferencias financieras |
| `banks` | instituciones y cuentas |
| `cards` | tarjetas, libros por moneda y ciclos de facturación |
| `transactions` | categorías, eventos y postings de cuentas, resultados, tarjetas y préstamos |
| `loans` | contrapartes, obligaciones, cuotas y revisiones de calendario |

Todas las colecciones financieras se consultan con `user_id` derivado de la sesión autenticada.
`subscriptions`, `reports` y `notifications` aparecen como `not_available` mientras no tengan datos
persistidos de usuario.

## Exclusiones

La exportación usa allowlists de campos. Excluye explícitamente:

- hashes de contraseña, refresh y CSRF;
- sesiones, códigos de verificación y recuperación;
- claves de idempotencia, hashes de payload, claves semilla y nombres normalizados internos;
- eventos de auditoría financiera y contenido de logs;
- fixtures, demos y datos derivados no persistidos.

La auditoría operativa registra únicamente usuario, resultado, versión y cantidad de registros; no
copia el contenido exportado.
