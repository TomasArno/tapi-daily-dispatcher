# Especificación

Fuente única de verdad para el código. Los identificadores van en inglés porque así
aparecen en el código; la prosa en español. Todo lo que acá depende de un servicio está
detrás de un port; los servicios de AWS propuestos están en los ADR 0009 a 0011 y el
panorama completo en el [documento de diseño](diseno.md).

## 1. Problema

Una tabla existente tiene N registros `(id, provider, endpoint, body)`; N = 1.000.000 y
escala. Cada registro es una consulta a una API interna. Hay que:

1. consultar cada registro una vez por día, repartido a lo largo del día;
2. guardar el resultado;
3. distinguir errores reintentables de no reintentables;
4. no tener nunca dos consultas simultáneas al mismo proveedor.

## 2. Entidades y tipos

| Término             | Tipo               | Definición                                                                                                                                                                                                                                                                                                                                                                                             |
| ------------------- | ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Registro            | `QueryRecord`      | Fila de la tabla de origen: `{ id, provider, endpoint, body }`.                                                                                                                                                                                                                                                                                                                                        |
| Fecha operativa     | `BusinessDate`     | `'YYYY-MM-DD'`. Día de 24 h exactas que empieza `businessDayStartOffsetMinutes` después de las 00:00 UTC. Sin horario de verano por construcción.                                                                                                                                                                                                                                                      |
| Proveedor           | `ProviderId`       | Nombre del proveedor normalizado al leer el registro: sin espacios en los extremos, forma Unicode NFC y minúsculas (`parseProviderId`). `Acme` y `acme` comparten carril, lease, pausa y métricas; `X-Provider`, el message group FIFO, el lease y las métricas llevan la forma canónica. Unir por error dos proveedores distintos solo resta velocidad; separar uno real en dos carriles rompería I1. |
| Slot                | `number`           | Una de las 1440 partes de la ventana de planificación, `0..1439` (`SLOTS_PER_DAY = 1440`). Dura 57,5 s: el slot `s` vence a los `s × 57,5 s` del inicio del día. Cada registro tiene un slot base fijo; el slot de cada día lo desplaza una rotación por fecha (sección 7.1).                                                                                                                          |
| Ejecución           | `Execution`        | La consulta de un registro en una fecha operativa. Identidad `(recordId, businessDate)`; `executionId = "<recordId>:<businessDate>"`.                                                                                                                                                                                                                                                                  |
| Intento             | `Attempt`          | Una llamada a la API dentro de una ejecución. Numerados desde 1.                                                                                                                                                                                                                                                                                                                                       |
| Vencimiento         | `deadline`         | Inicio de la fecha operativa siguiente. Después, la ejecución ya no llama.                                                                                                                                                                                                                                                                                                                             |
| Mensaje             | `ExecutionMessage` | `{ recordId, provider, businessDate, attempt }`. `attempt` es el intento que el mensaje autoriza a empezar.                                                                                                                                                                                                                                                                                            |
| Lease               | `ProviderLease`    | Permiso exclusivo y con vencimiento para llamar a un proveedor.                                                                                                                                                                                                                                                                                                                                        |
| Salud del proveedor | `ProviderHealth`   | Circuit breaker y pausas por proveedor.                                                                                                                                                                                                                                                                                                                                                                |

## 3. Invariantes

| #   | Invariante                                                                                                                |
| --- | ------------------------------------------------------------------------------------------------------------------------- |
| I1  | Nunca hay dos llamadas in-flight al mismo proveedor.                                                                      |
| I2  | Hay como mucho una ejecución por `(registro, fecha)` y como mucho un resultado terminal. Un estado terminal no se reabre. |
| I3  | El intento N solo empieza si los intentos 1..N−1 terminaron. Nunca hay más de `maxAttempts` intentos.                     |
| I4  | Ninguna llamada empieza después del vencimiento de su fecha operativa.                                                    |
| I5  | Nada se pierde en silencio: toda ejecución termina en un estado terminal o la conciliación la reporta.                    |
| I6  | Procesar dos veces cualquier mensaje o tick no cambia el resultado.                                                       |

Límite conocido de I1: un lease no es un candado perfecto. Puede haber dos llamadas si un worker
se congela entre el control previo al envío (sección 7.2, paso 8) y el envío, o dentro de la
llamada, durante más que lo que le queda al lease. Con el worker como proceso de larga vida el
congelamiento tiene que superar además `queueVisibilityTimeoutMs` (180 s por defecto) para que
otro worker llegue a llamar: mientras el mensaje sigue invisible, el message group FIFO no entrega otro
mensaje de ese proveedor. Sin la barrera FIFO (worker en Lambda con batches de varios mensajes, o
visibility timeout igual al lease) alcanza con superar lo que le queda al lease. El preset
`known-limit-freeze` del simulador lo muestra ("known limit demonstrated (I1 violated as
expected)").

## 4. Ejecución: estados

No terminales: `in_progress`, `retry_scheduled`.
Terminales: `succeeded`, `failed` (non-retryable), `exhausted` (se agotaron los intentos),
`expired` (venció el día), `cancelled` (el registro ya no existe).

```
(no existe) --startAttempt(1)--------------------------> in_progress
(no existe) --park(until < deadline)-------------------> retry_scheduled   (attemptsStarted = 0)
(no existe) --park(until ≥ deadline)-------------------> expired           (attemptsStarted = 0)
(no existe) --expireNew() (mensaje tras el vencimiento)-> expired           (attemptsStarted = 0)
retry_scheduled --startAttempt(attemptsStarted + 1)----> in_progress
retry_scheduled --park(until < deadline)---------------> retry_scheduled
retry_scheduled --park(until ≥ deadline)---------------> expired
in_progress --completeAttempt(success)-----------------> succeeded
in_progress --completeAttempt(non_retryable)-----------> failed
in_progress --completeAttempt(retryable), quedan intentos y tiempo --> retry_scheduled
in_progress --completeAttempt(retryable), sin intentos-> exhausted
in_progress --completeAttempt(retryable), sin tiempo---> expired
in_progress --recoverInterrupted()---------------------> como un completeAttempt retryable con resultado `interrupted`
no terminal --expire()---------------------------------> expired
no terminal --cancel()---------------------------------> cancelled
terminal    --cualquier cosa---------------------------> error de dominio ExecutionAlreadyTerminalError
```

Una ejecución `expired` puede tener cero intentos: el proveedor estuvo pausado hasta después
del vencimiento o el primer mensaje llegó tarde. Así "faltante" en la conciliación significa
solo "nunca planificado o perdido".

`Execution` guarda: identidad, `provider`, `status`, `attemptsStarted`, `attempts[]`
(por intento: número, `startedAt`, `finishedAt`, tipo de resultado, `httpStatus`,
`durationMs`), `nextAttemptAt`, `retryEnqueuedAt`, `result` (estado HTTP, cuerpo en línea o
referencia), `createdAt`, `updatedAt`, `version`. El aggregate tiene un par
`toSnapshot()` / `fromSnapshot()` para persistir. `fromSnapshot()` valida las invariantes de cada
estado y lanza `InvalidExecutionSnapshotError`, un error de invariante, ante una fila guardada
incoherente, por ejemplo `succeeded` sin resultado. `find` y `save` propagan ese error. Los
barridos (`listDueRetries`, `listStuck`, `listOpen`) saltean la fila, la loguean con su clave y
el motivo y la cuentan en `dispatch.unreadable_execution`, para que una fila editada a mano no
frene los retries, la recuperación de intentos abiertos y el cierre del día de todas las demás.

## 5. Clasificación de resultados (`classifyOutcome`)

`CallOutcome` es una unión: `http` (estado, cuerpo, `retryAfterMs?`, `durationMs`),
`timeout`, `network_error`, `invalid_request`, `invalid_response`.

| Resultado                                                                                    | Clase           | Alcance   | Efecto sobre el proveedor                                                                                                                                                    |
| -------------------------------------------------------------------------------------------- | --------------- | --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2xx                                                                                          | `success`       | —         | Reinicia fallas y cierra el circuit breaker.                                                                                                                                 |
| 3xx                                                                                          | `non_retryable` | registro  | Ninguno (la API respondió).                                                                                                                                                  |
| 400, 404, 405, 409, 410, 413, 415, 422 y demás 4xx                                           | `non_retryable` | registro  | Reinicia fallas (la API respondió).                                                                                                                                          |
| 401, 403                                                                                     | `retryable`     | proveedor | Pausa. Es un problema de credenciales o configuración: no se puede quemar la tabla entera como `failed`.                                                                     |
| 408, 425                                                                                     | `retryable`     | registro  | Cuenta para el circuit breaker.                                                                                                                                              |
| 429                                                                                          | `retryable`     | proveedor | Pausa respetando `Retry-After`.                                                                                                                                              |
| 500 y demás 5xx                                                                              | `retryable`     | registro  | Cuenta para el circuit breaker. Sin cooldown.                                                                                                                                |
| 502, 504                                                                                     | `retryable`     | registro  | Resultado desconocido: un gateway delante de la API cortó y las lambdas pueden seguir. Cuenta para el circuit breaker **y** pone al proveedor en cooldown como un `timeout`. |
| 503                                                                                          | `retryable`     | proveedor | Pausa respetando `Retry-After`.                                                                                                                                              |
| `timeout`                                                                                    | `retryable`     | registro  | Cuenta para el circuit breaker **y** pone al proveedor en cooldown hasta `inicioDeLlamada + downstreamMaxDurationMs` (las lambdas de la API pueden seguir trabajando).       |
| `network_error`                                                                              | `retryable`     | registro  | Cuenta para el circuit breaker.                                                                                                                                              |
| `invalid_response` (la API respondió 2xx pero el cuerpo supera el límite de lectura)         | `non_retryable` | registro  | Reinicia fallas (la API respondió). Reintentar devolvería lo mismo.                                                                                                          |
| `invalid_request` (endpoint inválido o fuera de la URL base; headers que no se pueden armar) | `non_retryable` | registro  | Ninguno: no se envió nada.                                                                                                                                                   |

## 6. Políticas

### Retries (`RetryPolicy`)

`delay = random(0 .. min(retryMaxDelayMs, retryBaseDelayMs × 2^(attempt−1)))` ("full jitter"),
con un piso `retryMinDelayMs`. `nextAttemptAt = max(now + delay, pausaDelProveedor)`.
Si `attemptsStarted == maxAttempts` → `exhausted`. Si `nextAttemptAt ≥ deadline` → `expired`.

### Salud del proveedor (`ProviderHealth`)

Estado: `consecutiveFailures`, `trips`, `blockedUntil`, `blockReason`
(`breaker` | `throttled` | `timeout_cooldown`), `version`.

- `success` o `non_retryable`: `consecutiveFailures = 0`, `trips = 0`, se levanta la pausa.
- `retryable` de alcance proveedor: `blockedUntil = now + (retryAfterMs acotado a throttleMaxPauseMs, o throttleBasePauseMs × 2^trips acotado)`, `trips++`.
- `retryable` de alcance registro: `consecutiveFailures++`. Con `trips == 0` abre al llegar a
  `breakerFailureThreshold`. Con `trips > 0` (medio abierto) **una sola falla reabre**.
  Al abrir: `blockedUntil = now + min(breakerBaseOpenMs × 2^trips, breakerMaxOpenMs)`, `trips++`.
- `timeout`, 502 y 504: además, `blockReason = timeout_cooldown` y
  `blockedUntil = max(blockedUntil, callStartedAt + downstreamMaxDurationMs)`.
- Intento interrumpido (redelivery con el lease vencido, o `RecoverStuckExecutions`):
  `blockedUntil = max(blockedUntil, attempt.startedAt + (leaseTtlMs − requestTimeoutMs) + downstreamMaxDurationMs)`,
  75 s con los valores por defecto, con `blockReason = timeout_cooldown`. Es el último momento en
  que esa llamada, si salió, podría seguir viva. No suma fallas al circuit breaker. Un intento
  cerrado como interrumpido justo antes de enviar (`lease_expiring`, sección 7.2) no pone en cooldown,
  porque no se envió nada.
- `timeout_cooldown` tiene entonces tres orígenes: timeout propio, 502 o 504, e intento
  interrumpido.
- Medio abierto no necesita estado propio: cuando pasa `blockedUntil`, la siguiente llamada
  es la prueba, y es una sola porque la concurrencia por proveedor es 1.

### Calendario (`BusinessCalendar`)

Funciones puras sobre `businessDayStartOffsetMinutes`: `businessDateOf(now)`, `startOf(date)`,
`deadlineOf(date)`. Vive en `shared/kernel`, porque la usan todas las capacidades. Pasar de un
instante al último slot vencido es cosa de la planificación (`lastDueSlot` en
`planning/domain/slots.ts`).

## 7. Use cases

### 7.1 `PlanDueSlots` (capacidad `planning`)

Entrada: nada (usa `Clock`). Opción `throughEndOfDay` solo para demos: planifica el día entero
sin el límite por corrida.

Constantes: `PLANNING_WINDOW_MINUTES = 1380`, `SLOT_ROTATION_STEP = 889`,
`MAX_SLOTS_PER_RUN = 10`.

1. `date = businessDateOf(now)`. `due = lastDueSlot(now − startOf(date))`: los 1440 slots se
   reparten en los primeros 1380 minutos del día, así que cada slot dura 57,5 s, el slot `s` vence
   a los `s × 57,5 s` y el 1439 a las 22:59:02,5. En la última hora no vence ningún slot nuevo:
   queda para el atraso y los retries.
2. Lee la marca de avance del planner `{ lastPlannedSlot, cursor }` de `PlannerStateStore` (`−1` y sin cursor si no
   hay). `target = min(due, lastPlannedSlot + MAX_SLOTS_PER_RUN)`. Cuando `due` ya es el último
   slot (terminó la ventana de planificación) el límite no se aplica y `target = due`: no queda
   nada que repartir, y un slot que no se planifica antes del cierre no se consulta ese día.
3. Para el slot siguiente a la marca pide al catálogo una página de su **slot base**, desde el
   cursor. `rotación(fecha) = (díaDesdeEpoch × 889) mod 1440` y
   `slot del día = (slot base + rotación) mod 1440`; al catálogo se le pide
   `slot base = (slot del día − rotación) mod 1440`, así que el índice no cambia. Encola un
   mensaje `attempt = 1` por registro (`groupKey = provider`,
   `dedupKey = "<recordId>:<date>:1:<provider>"`, con los ids en `encodeURIComponent` para que un
   `:` dentro de un id no junte dos claves). Las filas que no forman un registro válido se
   saltean y se cuentan (métrica `planning.invalid_rows`, log con el id): una fila mala no frena
   el resto del día.
4. Después de cada página avanza la marca con un conditional write contra el valor leído (slot
   y cursor): el cursor pasa al último id de la página, o el slot se da por completo si no quedan
   más. Si la condición falla hay otro planner: termina sin error (`lost_race`).
5. Repite hasta llegar a `target`. Termina con `caught_up` si llegó a `due`, con `run_limit` si
   llegó al límite de slots por corrida, o con `time_budget` al superar `plannerMaxRunMs`. El
   próximo tick sigue desde la marca, también a mitad de un slot. `planning.lag_slots` informa
   `due − lastPlannedSlot`, aunque la corrida termine antes por el límite.

Por qué cada regla:

- **Rotación por fecha.** 889 es coprimo con 1440: cada registro pasa por los 1440 slots en 1440
  días. En un proveedor saturado vence al cierre lo que quedó para la tarde; con un slot fijo
  serían siempre los mismos registros. El costo es que la distancia entre dos consultas del mismo
  registro ya no es de 24 h fijas: va de 15,2 h a 38,2 h.
- **Ventana de 23 horas.** Sin ella, lo encolado en el último minuto vence casi entero.
- **Cursor dentro del slot.** Un slot que no entra en `plannerMaxRunMs` se retoma desde el último
  id encolado en lugar de repetirse entero.
- **Límite de slots por corrida.** Con 1M de registros una corrida encola como mucho unos 6.940
  mensajes. Con un tick por minuto, un planner que arranca a las 14:00 sin marca se pone al día en unos 98
  minutos, en lugar de encolar unos 610.000 mensajes de golpe, que llenarían la ventana de
  120.000 de SQS FIFO. No se saltea ningún slot. No se aplica a `throughEndOfDay`.

El planner **no** crea ejecuciones: la ejecución nace cuando el worker empieza el
primer intento. Así no hay escritura doble (cola + base) que pueda quedar a medias.
Slots de un día anterior que quedaron sin planificar no se recuperan: la conciliación los
reporta como `missing`.

### 7.2 `ProcessExecution` (capacidad `dispatch`)

Entrada: `Delivery { message, deliveryCount }`. Salida: `Disposition`:
`{ kind: 'ack' }` (borrar el mensaje) o `{ kind: 'hold', forMs }` (retener el mensaje, es decir dejarlo invisible; en
FIFO eso frena a todo el proveedor, que es lo que se busca).

1. Busca la ejecución. Si es terminal → `ack` (duplicado).
2. Si `now ≥ deadlineOf(date)` → `expire()`, guarda, `ack`. (I4) Si no hay ejecución, el
   mensaje es del intento 1 y el registro existe, crea una `expired` con cero intentos; si el
   registro ya no existe (o el mensaje es viejo) no crea nada.
3. Busca el registro. Si no existe → `cancel()`, guarda, `ack`.
   Si `record.provider ≠ message.provider` → reencola con el proveedor correcto y `ack`.
4. Valida el intento del mensaje:
   - no hay ejecución: exige `attempt == 1`;
   - `retry_scheduled`: exige `attempt == attemptsStarted + 1`;
   - `in_progress` con `attempt == attemptsStarted` (redelivery de un intento ya empezado):
     si el lease del proveedor que ese intento está llamando sigue vigente → retiene el mensaje (`hold`) por lo
     que le queda (acotado a `maxHoldMs`); si no → pone a ese proveedor en cooldown por el
     intento interrumpido (sección 6), `recoverInterrupted()` con el reintento agendado después
     del cooldown, guarda, `ack`;
   - cualquier otro caso → mensaje viejo: `ack` y métrica.
5. Lee la salud del proveedor. Si está pausado:
   `deliveryCount < maxHoldsPerMessage` → retiene el mensaje con `hold(min(resto, maxHoldMs))`;
   si no → pospone la ejecución con `park(blockedUntil)` (no consume intento), guarda, `ack`. Si la pausa termina en el
   vencimiento o después, la ejecución queda `expired` en lugar de esperar.
   Motivo: cada retención cuenta como un receive y un mensaje no debe ir a la dead-letter queue
   (DLQ) por culpa de un proveedor pausado.
6. Adquiere el lease. Si no lo obtiene → `hold(leaseConflictHoldMs)` y métrica. Revisa otra vez
   el vencimiento (I4) y que al lease le queden al menos `requestTimeoutMs`; si no le quedan,
   `hold(leaseConflictHoldMs)` como un conflicto de lease, sin abrir ningún intento.
7. `startAttempt()` y guarda con optimistic locking sobre `version`. Si la versión no coincide →
   suelta el lease y `hold(staleHoldMs)`.
8. Con el reloj leído justo antes de enviar, vuelve a revisar el vencimiento (I4) y el lease. Si
   al lease le quedan menos de `requestTimeoutMs`, el intento abierto se cierra como
   `interrupted` (`recoverInterrupted()`), se agenda el reintento, guarda y `ack` con resultado
   `lease_expiring` (valor de la etiqueta `outcome` de `dispatch.message`). Gasta un intento y no
   pone al proveedor en cooldown, porque no se envió nada. Si todo está en orden, llama a la API
   (`InternalApiClient.call`) con `idempotencyKey = executionId`.
9. `classifyOutcome` → `completeAttempt()`. Si la respuesta exitosa supera
   `maxInlineResponseBytes` va a `PayloadStore` y se guarda la referencia. Guarda.
10. Actualiza y guarda la salud del proveedor.
11. Suelta el lease (siempre, en `finally`). Si soltarlo falla, deja un aviso en el log y sigue:
    el lease vence solo y se hace `ack` igual.

Si el proceso muere entre 7 y 9, el mensaje se vuelve a entregar (redelivery) y entra por la rama de redelivery
del paso 4.

### 7.3 `DrainInbox` (capacidad `dispatch`)

Un paso de un carril del worker (cada proveedor es un carril: una sola llamada a la vez). `runOnce()`: recibe **un** mensaje de `ExecutionInbox` (una
recepción larga de `waitMs`), lo procesa con `ProcessExecution` y aplica la `Disposition`
(`ack` / retención con `hold`). Si `ProcessExecution` lanza una excepción, no hace `ack`: la redelivery se
encarga. Devuelve cuántos procesó (0 o 1). Pedir de a un mensaje hace que una llamada lenta
ocupe solo su carril y que el bloqueo por message group de SQS FIFO se aplique a cada carril. El
proceso worker y el simulador usan este mismo use case.

### 7.4 `PumpDueRetries` (capacidad `dispatch`)

Lista ejecuciones `retry_scheduled` con `nextAttemptAt ≤ now` y
(`retryEnqueuedAt` vacío o `≤ now − requeueGraceMs`). Para cada una: encola
`attempt = attemptsStarted + 1` y después marca `retryEnqueuedAt = now` (condicional; si
la versión cambió, la ignora). El orden encolar-después-marcar puede duplicar, nunca perder.
La `dedupKey` de un reenvío lleva además `nextAttemptAt` como sufijo: un intento pospuesto
vuelve a la cola con el mismo número de intento y, sin el sufijo, la ventana de dedup
lo descartaría.

Por qué así: SQS FIFO no admite demora por mensaje, así que el backoff no puede vivir en
la cola. Vive en la ejecución, que ya es la fuente de verdad.

### 7.5 `RecoverStuckExecutions` (capacidad `dispatch`)

Lista ejecuciones `in_progress` cuyo último intento empezó antes de `now − stuckAfterMs`, pone
al proveedor de cada una en cooldown por el intento interrumpido (sección 6) y les aplica
`recoverInterrupted()`. Cubre mensajes que terminaron en la DLQ.

### 7.6 `ReconcileDay` (capacidad `reconciliation`)

Entrada: `date`. Vence (`expire`) toda ejecución no terminal cuyo día ya terminó, salvo un
`in_progress` cuyo último intento empezó hace menos que `leaseTtlMs`: la llamada puede seguir en
curso, y la cierra su worker o una corrida posterior. Recorre el catálogo por páginas y busca los
registros sin ejecución, que separa con la marca de avance del planner:

- `missing`: el slot del día del registro quedó después de la marca. Nunca se planificó. Mientras
  el día corre incluye los slots que todavía no vencieron.
- `unprocessed`: el slot se planificó y no hay ejecución. Sigue en la cola, la cola lo perdió, o
  se dio de alta después de su slot.

Devuelve `DayReport`: total de filas, filas inválidas (`invalidRecords`, nunca planificadas),
cantidad por estado, `missing` y `unprocessed` (cantidad y una muestra acotada de ids cada uno),
tasa de finalización y desglose por proveedor con las mismas columnas.

Tasa de finalización:
`(succeeded + failed + exhausted + cancelled) / (ejecuciones + missing + unprocessed)`, o `null`
si el denominador es 0. `expired` no cuenta como terminado: un proveedor pausado todo el día da 0.

Para el día de ayer, ya cerrado, publica `reconciliation.missing`, `reconciliation.unprocessed` y
`reconciliation.completion_rate`, globales y por proveedor. El resumen por estado y el conteo del
catálogo corren con su propio `statement_timeout` de 120 s (`SCAN_STATEMENT_TIMEOUT_MS`).

`SummarizeDay` es su versión de solo lectura, que usa la demo para seguir el avance contra Postgres: `QueryCatalog.count()` +
`ExecutionStore.summarize(date)`, sin recorrer el catálogo ni vencer nada. Devuelve
`DaySummary` con `withoutExecution` estimado como filas − ejecuciones.

## 8. Ports

Las firmas exactas las define el código; esta es la semántica obligatoria.

| Port                                   | Capacidad     | Operaciones y garantías                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| -------------------------------------- | ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `QueryCatalog`                         | catalog       | `findById`; `listBySlot(slot, cursor, limit)` devuelve `{ id, provider }` paginado por clave; `listAll(cursor, limit)`; `count()` (todas las filas). Los slots particionan el catálogo: cada registro está en exactamente un slot base y siempre en el mismo. La tabla es entrada no confiable: una fila inválida (id o proveedor vacío o con caracteres de control, de más de 128 caracteres, `endpoint` vacío, sin `body`, o un `body` de más de `MAX_BODY_BYTES` = 262144 bytes en UTF-8, con motivo `body: too large`) nunca lanza: los listados la saltean, la cuentan en `invalidRows` y el cursor avanza igual; `findById` devuelve `null`. El proveedor se normaliza al leer (sección 2); espacios internos y letras no ASCII son válidos. El `body` se devuelve como texto, tal cual está guardado; los listados no lo leen, solo su largo. |
| `PlannerStateStore`                    | planning      | `get(date)` → `PlannerMark { lastPlannedSlot, cursor }`; `advance(date, from, to)` condicional contra la marca completa (slot y cursor), devuelve si ganó.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `ExecutionQueue`                       | dispatch      | `enqueue(messages[])`. Orden por `groupKey`; duplicados por `dedupKey` suprimidos dentro de la ventana del servicio.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `ExecutionInbox`                       | dispatch      | `receive(max, waitMs)` → `Delivery[]` con `deliveryCount` (el worker pide de a uno); `ack(delivery)`; `hold(delivery, forMs)`. Mientras un mensaje de un message group está in-flight no se entrega otro del mismo message group.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `ExecutionStore`                       | dispatch      | `find(id)`; `save(execution)` con optimistic locking (devuelve `saved` o `stale` como valor, nunca lanza por eso); `listDueRetries`; `listStuck`; `listOpen(date)`; `summarize(date)`; `findExistingRecordIds(date, ids[])`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `ProviderLeaseStore`                   | dispatch      | `acquire(provider, owner, ttlMs)` → lease o `null`, atómico; `release(lease)` solo si sigue siendo el dueño; `current(provider)`. Un lease vencido se puede volver a adquirir.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `ProviderHealthStore`                  | dispatch      | `get(provider)`; `save(health)` con versión.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `InternalApiClient`                    | dispatch      | `call({ endpoint, body, idempotencyKey, provider, attempt, timeoutMs })` → `CallOutcome`. Nunca lanza por errores esperables.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `PayloadStore`                         | dispatch      | `put(key, bytes)` → referencia; `get(ref)`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `DependencyCheck`                      | shared/kernel | `check()` → `DependencyStatus` (`up`, o `down` con `problem` y `permanent`). Nunca rechaza. Adapters: `PostgresDependencyCheck` (versión de `schema_migrations`), `SqsQueueCheck` (la cola existe y es FIFO).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `Clock`, `Random`, `Logger`, `Metrics` | shared/kernel | `now()` en ms; `next()` en `[0,1)`; log estructurado; contadores y tiempos.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |

## 9. Adapters

| Port                                                                               | En memoria            | Docker local                             | Propuesto en AWS (ADR 0009 a 0011)     |
| ---------------------------------------------------------------------------------- | --------------------- | ---------------------------------------- | -------------------------------------- |
| `QueryCatalog`                                                                     | sí                    | Postgres                                 | el motor que tenga la tabla real       |
| `ExecutionStore`, `ProviderLeaseStore`, `ProviderHealthStore`, `PlannerStateStore` | sí                    | Postgres                                 | RDS PostgreSQL (alternativa: DynamoDB) |
| `PayloadStore`                                                                     | sí                    | Postgres                                 | S3 (adapter por escribir)              |
| `ExecutionQueue`, `ExecutionInbox`                                                 | sí, imitando SQS FIFO | SQS contra ElasticMQ                     | SQS FIFO                               |
| `DependencyCheck`                                                                  | sí                    | Postgres y SQS                           | RDS y SQS                              |
| `InternalApiClient`                                                                | fake programable      | `fetch` contra el mock de la API interna | `fetch` contra la API real             |

La cola en memoria reproduce la semántica de SQS FIFO que el diseño usa: bloqueo por
message group, visibility timeout, receive count, ventana de dedup de
5 minutos y envío a la DLQ tras `maxReceiveCount`.

Postgres:

- La tabla de origen `queries` no cambia de columnas ni de datos; solo se le agrega un **índice por expresión**, del que sale el slot,
  creado con `CONCURRENTLY`: `((hashtext(id::text) & 2147483647) % 1440, id)`. Ese paso va
  fuera de las migraciones transaccionales (`ensureSlotIndex`, que `migrate()` corre al final):
  serializado por advisory lock, y si encuentra un índice `INVALID` de una construcción
  interrumpida (`pg_index.indisvalid`) lo borra y lo reconstruye.
- El catálogo ordena y compara por la columna `id` real (numérica si es BIGINT), con el cursor
  como texto que Postgres convierte al tipo de la columna; lee `body::text` para no redondear
  números grandes ni decimales.
- Tablas propias en el esquema `dispatcher`: `executions` (clave `(business_date, record_id)`,
  `version`, índice parcial para reintentos pendientes), `provider_leases`,
  `provider_health`, `planner_state`, `payloads`, `schema_migrations`. La migración 2
  (`planner-slot-cursor`) agrega a `planner_state` la columna `slot_cursor`, que guarda el
  cursor de la marca.
- Los estados de ejecución que usa el SQL salen de `EXECUTION_STATUS` y viajan como parámetros
  de la consulta.
- `executions.result` es `jsonb`, que no admite el carácter `\u0000`. Un cuerpo en línea que lo
  contiene se guarda partido, `{ kind: 'inline', textParts: [...] }`, y se vuelve a unir al leer;
  uno sin ese carácter se guarda como siempre.
- El resumen del día por estado y el conteo del catálogo corren con su propio
  `statement_timeout` de 120 s (`SCAN_STATEMENT_TIMEOUT_MS`); el resto, con 15 s.
- `acquire` del lease es una única sentencia `INSERT ... ON CONFLICT ... DO UPDATE ... WHERE expires_at <= now`.
- El adapter HTTP resuelve `endpoint` debajo de la ruta de `INTERNAL_API_BASE_URL`: con la
  base `https://host/prod/`, `/v1/q` es `/prod/v1/q`. El resultado tiene que quedar en el mismo
  origen y dentro de ese prefijo; si no, `invalid_request`. Los motivos de rechazo son
  `endpoint outside the allowed origin`, `endpoint outside the base path`,
  `fragment not allowed`, `dot segment in the endpoint path`,
  `encoded dot, slash or backslash in the endpoint path`, `userinfo not allowed`,
  `protocol-relative endpoint`, `endpoint contains forbidden characters` y los de largo y forma.
  La query string se acepta. No sigue redirecciones.
- Envía `Idempotency-Key`, `X-Provider`, `X-Attempt` y `X-Correlation-Id`. `Idempotency-Key` y
  `X-Correlation-Id` pasan por `headerSafe`, que codifica con porcentajes lo que no sea ASCII
  visible, así que un id con cualquier carácter viaja sin romper el request. Si igual los
  headers no se pueden armar, el resultado es `invalid_request` con motivo
  `invalid request headers`: no reintentable y sin efecto sobre la salud del proveedor.
- No firma ni manda credenciales: la autenticación ante la API es una pregunta abierta (diseño,
  [sección 6.3](diseno.md#63-seguridad)). Corta con `AbortSignal` al llegar al timeout.
- El productor de la cola manda hasta 8 batches de `SendMessageBatch` a la vez
  (`SQS_SEND_CONCURRENCY`, constante del adapter). Nada depende del orden entre batches.

## 10. Procesos (entrypoints)

| Proceso   | Qué hace                                                                                                                                                                                                                                                                                                                                                                                            |
| --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `planner` | Cada `PLANNER_TICK_MS`: `PlanDueSlots`, `PumpDueRetries`, `RecoverStuckExecutions`.                                                                                                                                                                                                                                                                                                                 |
| `worker`  | `WORKER_CONCURRENCY` carriles independientes; cada uno repite `DrainInbox.runOnce()` (un mensaje por vuelta). Graceful shutdown.                                                                                                                                                                                                                                                                    |
| `cli`     | `migrate` (aplica las migraciones, comprueba el índice de slots y, solo con `SQS_ENDPOINT` definido, crea las colas locales con `maxReceiveCount` 10), `seed`, `reconcile <date>`, `plan` (con `--through-end-of-day` para demos). `seed --truncate` y `plan --through-end-of-day` se rechazan si la base no es local, y no hay forma de forzarlos.                                                 |
| `lambda`  | Handlers finos: planner (evento programado), worker (evento SQS con `batchItemFailures`; retener un mensaje (`hold`) = cambiar el visibility timeout y reportar falla; antes de cada registro compara lo que queda de la invocación y del visibility timeout con `requestTimeoutMs + 5000` y, si no alcanza, devuelve el resto del message group con visibility timeout 0 como fallas), reconciler. |

## 11. Configuración

Validada con Zod al arrancar; los números son enteros estrictos (solo dígitos). Con
`NODE_ENV=production` se rechazan además `SQS_ENDPOINT` definido, una
`DATABASE_URL` sin `sslmode=require`, `verify-ca` o `verify-full` o con `uselibpqcompat=true`
(el certificado del servidor no se verificaría), y una `INTERNAL_API_BASE_URL` que no sea
`https`. La demo de Docker usa la
misma imagen y las levanta con `DEPLOYMENT_ENV=local`; sin esa variable siguen activas. Los
procesos `lambda-*` las aplican siempre, porque el runtime de Lambda no fija `NODE_ENV`. Valores
por defecto:

| Variable                                                            | Defecto                      | Notas                                                                                                              |
| ------------------------------------------------------------------- | ---------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `DATABASE_URL`                                                      | —                            | obligatoria                                                                                                        |
| `SQS_REGION`, `SQS_QUEUE_URL`                                       | —                            | obligatorias en worker, planner, `plan` y `migrate` (y en los handlers Lambda de planner y worker)                 |
| `SQS_ENDPOINT`                                                      | —                            | solo con un emulador (ElasticMQ); en producción tiene que estar vacía. Con ella definida, `migrate` crea las colas |
| `INTERNAL_API_BASE_URL`                                             | —                            | obligatoria en worker                                                                                              |
| `BUSINESS_DAY_START_OFFSET_MINUTES`                                 | `0`                          | 180 = día que empieza a las 00:00 de Argentina                                                                     |
| `REQUEST_TIMEOUT_MS`                                                | `30000`                      |                                                                                                                    |
| `DOWNSTREAM_MAX_DURATION_MS`                                        | `60000`                      | cuánto puede seguir trabajando la API tras un timeout o un 502/504; debe ser mayor que `REQUEST_TIMEOUT_MS`        |
| `LEASE_TTL_MS`                                                      | `45000`                      | debe ser ≥ `REQUEST_TIMEOUT_MS + 5000`                                                                             |
| `QUEUE_VISIBILITY_TIMEOUT_MS`                                       | `180000`                     | debe ser ≥ `LEASE_TTL_MS`                                                                                          |
| `MAX_ATTEMPTS`                                                      | `5`                          |                                                                                                                    |
| `RETRY_BASE_DELAY_MS` / `RETRY_MIN_DELAY_MS` / `RETRY_MAX_DELAY_MS` | `30000` / `5000` / `1800000` |                                                                                                                    |
| `BREAKER_FAILURE_THRESHOLD`                                         | `5`                          |                                                                                                                    |
| `BREAKER_BASE_OPEN_MS` / `BREAKER_MAX_OPEN_MS`                      | `60000` / `1800000`          |                                                                                                                    |
| `THROTTLE_BASE_PAUSE_MS` / `THROTTLE_MAX_PAUSE_MS`                  | `30000` / `3600000`          |                                                                                                                    |
| `MAX_HOLDS_PER_MESSAGE`                                             | `3`                          |                                                                                                                    |
| `MAX_HOLD_MS`                                                       | `900000`                     |                                                                                                                    |
| `LEASE_CONFLICT_HOLD_MS` / `STALE_HOLD_MS`                          | `5000` / `1000`              |                                                                                                                    |
| `REQUEUE_GRACE_MS`                                                  | `900000`                     |                                                                                                                    |
| `STUCK_AFTER_MS`                                                    | `600000`                     | debe ser ≥ `LEASE_TTL_MS`                                                                                          |
| `MAX_INLINE_RESPONSE_BYTES`                                         | `262144`                     |                                                                                                                    |
| `PLANNER_TICK_MS` / `PLANNER_MAX_RUN_MS` / `PLANNER_PAGE_SIZE`      | `15000` / `50000` / `500`    |                                                                                                                    |
| `WORKER_CONCURRENCY`                                                | `16`                         | carriles por proceso, entre 1 y 40                                                                                 |
| `WORKER_WAIT_MS`                                                    | `10000`                      | espera larga de una recepción vacía, entre 1000 y 20000                                                            |
| `APP_VERSION` / `GIT_SHA`                                           | `dev` / `unknown`            | identidad de la construcción; la imagen las fija                                                                   |
| `LOG_LEVEL`                                                         | `info`                       |                                                                                                                    |

Constantes del código que no se configuran: `PLANNING_WINDOW_MINUTES = 1380`,
`SLOT_ROTATION_STEP = 889` y `MAX_SLOTS_PER_RUN = 10` (planificación), `MAX_BODY_BYTES = 262144`
(catálogo), `SQS_SEND_CONCURRENCY = 8` (productor de la cola),
`SCAN_STATEMENT_TIMEOUT_MS = 120000` (Postgres) y el pool del worker,
`min(30, WORKER_CONCURRENCY + 2)`.

## 12. Mock de la API interna (`tools/mock-internal-api`)

Servidor Fastify que acepta `POST /*` e identifica al proveedor por `X-Provider`.
Perfil por proveedor: rango de latencia en dos etapas (las "dos lambdas"), probabilidades
de 400 / 429 (con `Retry-After`) / 500 / 503 / colgarse. No tiene un perfil de 502 o 504: ese
camino está probado con tests unitarios y no de punta a punta. Cuenta llamadas in-flight por
proveedor y registra cada violación de I1. Administración: `GET /__admin/stats`,
`POST /__admin/profiles`, `POST /__admin/reset`.

## 13. Simulador y factibilidad (`tools/`)

- `simulator`: simulación determinista con semilla y reloj virtual sobre los adapters
  en memoria. Inyecta: caída del worker a mitad de intento, redelivery por visibility timeout
  vencido, ticks duplicados y perdidos del planner, timeouts, proveedor caído,
  proveedor con throttling. Verifica I1–I6 e imprime un informe.
- `feasibility`: dada la distribución de registros por proveedor y la latencia, calcula
  por proveedor `registros × (latencia + sobrecosto)` contra 86.400 s y marca los que no entran
  en el día. `--overhead-ms` vale 100 por defecto. La salida imprime sus supuestos: una llamada
  in-flight por proveedor, un carril ocupado desde el receive hasta el borrado, 86.400 s por día y
  utilización objetivo de 0,7.

## 14. Tests mínimos

- Unitarios: aggregate `Execution` (cada transición y cada transición prohibida),
  `classifyOutcome` (una fila de la tabla por test), `RetryPolicy`, `ProviderHealth`,
  `BusinessCalendar` (cambio de día y offset), cada use case con fakes.
- Contract tests: una suite por port, corrida contra cada adapter.
- Propiedades (`fast-check`): máquina de estados de `Execution`; I1–I6 sobre secuencias
  aleatorias de eventos y fallas.
- Integración: Postgres y ElasticMQ reales.
- E2E: catálogo sembrado → planner → workers → mock de la API interna → conciliación;
  afirma que el mock nunca vio dos llamadas in-flight por proveedor.

## 15. No construido (por ahora)

- Infraestructura como código y cualquier deploy en AWS (servicios propuestos en los ADR 0009 a 0011).
- Adapter de S3 para `PayloadStore`; particionado y retención de `executions`.
- El 409 ante una `Idempotency-Key` repetida después de un resultado perdido: hoy termina
  `failed` (diseño, [sección 4](diseno.md#4-casos-borde-y-fallas)).
- Concurrencia por proveedor mayor a 1 (gancho previsto: `groupKey = provider#shard`).
- Recuperación de slots de días anteriores.
- Admission control por proveedor contra la ventana de 120.000 mensajes de SQS FIFO (diseño,
  [sección 5](diseno.md#5-capacidad-y-escala)). Ni la cola en memoria ni el simulador modelan esa ventana.
- Un perfil de 502 y 504 en el mock de la API interna.
- Calendario de días hábiles: hoy se planifica todos los días.
- Autenticación ante la API interna (diseño, [sección 6.3](diseno.md#63-seguridad)).
- Coordinación con otros consumidores de la API: el lease cubre solo a este sistema.
