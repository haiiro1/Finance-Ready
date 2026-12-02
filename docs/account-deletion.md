# Eliminación de cuentas personales

## Política vigente

Finance Ready cierra la cuenta de inmediato y conserva sus datos durante un período de gracia de
14 días completos. Durante ese período:

- la cuenta queda inactiva;
- todas sus sesiones se revocan en la misma transacción;
- login, refresh y endpoints autenticados rechazan el acceso;
- los datos permanecen sin cambios para permitir una reactivación completa;
- la persona puede reactivar explícitamente desde login usando sus credenciales.

Al vencer el plazo, la cuenta deja de ser recuperable. La tarea de purga elimina físicamente la
fila de usuario y todas las filas que le pertenecen. La ventana se inspira en la reapertura de hasta
14 días documentada por [LinkedIn Help](https://www.linkedin.com/help/linkedin/answer/a1379064).
LinkedIn también separa esa ventana del plazo general de eliminación descrito en su
[política de privacidad](https://www.linkedin.com/legal/privacy-policy); Finance Ready usa un único
plazo de 14 días porque actualmente no tiene datos sociales compartidos ni obligaciones de
retención aprobadas.

## Confirmación y reactivación

El cierre requiere una sesión válida, la contraseña actual y la frase exacta
`ELIMINAR <correo de la cuenta>`. Las cuentas heredadas sin contraseña local deben establecer una
mediante recuperación antes de iniciar el cierre.

La recuperación de contraseña también está disponible durante la gracia. Cambiar la contraseña
no reactiva la cuenta ni modifica su vencimiento; la reactivación sigue siendo una acción explícita
desde login. Las cuentas suspendidas sin solicitud de cierre y las cuentas con gracia vencida no
obtienen códigos de recuperación útiles.

Un login con credenciales correctas informa que la cuenta está pendiente de eliminación, pero no
la reactiva automáticamente. La segunda confirmación explícita envía `reactivate_account: true`,
restaura la cuenta y crea una sesión nueva. Después del vencimiento se responde que el período de
gracia terminó y la tarea de purga mantiene la cuenta como candidata hasta completar el borrado.

## Inventario y tratamiento

No existen datos compartidos entre usuarios en el modelo actual. Cada colección persistente de
`settings`, `banks`, `cards`, `transactions` y `loans` tiene `user_id`; auth también relaciona
sesiones y códigos con el usuario. La purga elimina, en orden explícito de dependencias:

1. revisiones de cronograma y postings;
2. cuotas, ciclos, libros y eventos financieros;
3. tarjetas, préstamos, cuentas, categorías, contrapartes e instituciones;
4. preferencias y auditoría financiera;
5. sesiones y códigos de auth;
6. usuario.

No se usan cascadas implícitas. Si aparece una referencia inesperada, la base de datos rechaza la
transacción completa y no se elimina parcialmente la cuenta ni información de otra persona.

## Ejecución, reintentos y observabilidad

La purga se puede ejecutar una vez desde `Backend`:

```text
python -m app.modules.auth.purge_accounts --limit 100
```

`--limit` es el tamaño de cada lote de consulta, no un máximo de cuentas por ejecución. La tarea
recorre todas las cuentas vencidas por ID, intenta cada una una vez y vuelve a intentar las fallidas
en la siguiente ejecución. Así, un lote con errores no bloquea las cuentas posteriores.

Cada cuenta se bloquea y elimina en su propia transacción. Un fallo revierte esa cuenta, registra
un `account_ref` seudónimo y continúa con las demás; la siguiente ejecución vuelve a intentarla sin
duplicar efectos. El proceso termina con código distinto de cero si alguna cuenta falló.

Docker Compose incluye el servicio `account-purge` bajo el perfil opcional `account-deletion`.
Ejecuta la purga al arrancar y cada hora, espera a que el backend esté saludable (sus migraciones se
aplican en el arranque) y se reinicia si el proceso termina. No ejecuta migraciones por su cuenta.

El healthcheck del servicio usa un heartbeat local sin datos de usuarios. Queda `unhealthy` cuando
una cuenta falla, la base no está disponible o transcurren dos intervalos sin completar una pasada.
Los errores registran referencia seudónima y tipo de excepción, sin texto SQL ni contenido de filas.
Docker expone esta señal; el destino externo de alertas depende de la infraestructura del despliegue.

## Habilitación y operación

1. Mantener `ACCOUNT_DELETION_ENABLED=false` mientras se aplican y validan las migraciones.
2. Verificar un backup restaurándolo en un entorno aislado. Registrar responsable, fecha, retención
   y procedimiento que impida reabrir cuentas cuyo plazo ya venció al restaurar un backup.
3. Desplegar el perfil de purga y comprobar que `account-purge` esté saludable. En el entorno Docker:

   ```text
   docker compose --profile account-deletion up -d account-purge
   docker compose --profile account-deletion ps
   ```

4. Conectar la señal `unhealthy` y los eventos `auth.account_purge_failed` al monitor operativo.
5. Habilitar `ACCOUNT_DELETION_ENABLED=true` en el backend y recrear ese servicio. La UI consulta
   `GET /auth/account-deletion`; ante error o deshabilitación mantiene el cierre bloqueado. El POST
   vuelve a comprobarlo en servidor.

Para detener nuevas solicitudes se deshabilita la variable y se recrea el backend. Esto no cancela
las solicitudes ya aceptadas: la purga y la reactivación deben seguir operativas para ellas.

Finance Ready no elimina copias de seguridad externas. Su retención y la prevención de restauraciones
indebidas requieren el procedimiento del paso 2; la purga descrita aquí solo alcanza la base activa.

## Validación pendiente

Se añadieron regresiones en `Backend/tests/test_account_deletion.py`,
`test_account_deletion_postgresql.py` y `test_account_purge_worker.py`. Incluyen confirmaciones,
revocación, recuperación sin reactivación, vencimiento exacto, idempotencia, rollback, referencias
cruzadas, una cuenta con todas las tablas relacionadas, avance de lotes y salud del worker. No
fueron ejecutadas por instrucción del solicitante.
También falta la comprobación de UI en navegador, la aplicación de la migración y el ensayo operativo
de backup, tarea y alertas antes de habilitar el cierre.
