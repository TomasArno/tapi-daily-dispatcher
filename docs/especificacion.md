# Especificación

Fuente única de verdad para el código. Los identificadores van en inglés porque así
aparecen en el código; la prosa en español. Todo lo que acá depende de un servicio está
detrás de un puerto; los servicios de AWS propuestos están en los ADR 0009 a 0011 y el
panorama completo en el [documento de diseño](diseno.md).

## 1. Problema

Una tabla existente tiene N registros `(id, provider, endpoint, body)`; N = 1.000.000 y
escala. Cada registro es una consulta a una API interna. Hay que:

1. consultar cada registro una vez por día, repartido a lo largo del día;
2. guardar el resultado;
3. distinguir errores reintentables de no reintentables;
4. no tener nunca dos consultas simultáneas al mismo proveedor.

## 2. Glosario

| Término             | Tipo               | Definición                                                                                                                                        |
| ------------------- | ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| Registro            | `QueryRecord`      | Fila de la tabla de origen: `{ id, provider, endpoint, body }`.                                                                                   |
| Fecha operativa     | `BusinessDate`     | `'YYYY-MM-DD'`. Día de 24 h exactas que empieza `businessDayStartOffsetMinutes` después de las 00:00 UTC. Sin horario de verano por construcción. |
| Slot                | `number`           | Minuto del día operativo, `0..1439` (`SLOTS_PER_DAY = 1440`). Cada registro tiene un slot fijo y estable.                                         |
| Ejecución           | `Execution`        | La consulta de un registro en una fecha operativa. Identidad `(recordId, businessDate)`; `executionId = "<recordId>:<businessDate>"`.             |
| Intento             | `Attempt`          | Una llamada a la API dentro de una ejecución. Numerados desde 1.                                                                                  |
| Vencimiento         | `deadline`         | Inicio de la fecha operativa siguiente. Después, la ejecución ya no llama.                                                                        |
| Mensaje             | `ExecutionMessage` | `{ recordId, provider, businessDate, attempt }`. `attempt` es el intento que el mensaje autoriza a empezar.                                       |
| Lease               | `ProviderLease`    | Permiso exclusivo y con vencimiento para llamar a un proveedor.                                                                                   |
| Salud del proveedor | `ProviderHealth`   | Cortacircuito y pausas por proveedor.                                                                                                             |

## 3. Invariantes

| #   | Invariante                                                                                                                |
| --- | ------------------------------------------------------------------------------------------------------------------------- |
| I1  | Nunca hay dos llamadas en vuelo al mismo proveedor.                                                                       |
| I2  | Hay como mucho una ejecución por `(registro, fecha)` y como mucho un resultado terminal. Un estado terminal no se reabre. |
| I3  | El intento N solo empieza si los intentos 1..N−1 terminaron. Nunca hay más de `maxAttempts` intentos.                     |
| I4  | Ninguna llamada empieza después del vencimiento de su fecha operativa.                                                    |
| I5  | Nada se pierde en silencio: toda ejecución termina en un estado terminal o la conciliación la reporta.                    |
| I6  | Procesar dos veces cualquier mensaje o tick no cambia el resultado.                                                       |

Límite conocido de I1: un lease no es un candado perfecto. Si un worker se congela más
tiempo que `leaseTtlMs − requestTimeoutMs` _después_ de adquirir y _antes_ de enviar,
puede llamar con el lease vencido. El margen se configura y se documenta; un test lo muestra.

## 4. Ejecución: estados

No terminales: `in_progress`, `retry_scheduled`.
Terminales: `succeeded`, `failed` (no reintentable), `exhausted` (se agotaron los intentos),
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
referencia), `createdAt`, `updatedAt`, `version`. El agregado tiene un par
`toSnapshot()` / `fromSnapshot()` para persistir.

## 5. Clasificación de resultados (`classifyOutcome`)

`CallOutcome` es una unión: `http` (estado, cuerpo, `retryAfterMs?`, `durationMs`),
`timeout`, `network_error`, `invalid_request`, `invalid_response`.

| Resultado                                                                          | Clase           | Alcance   | Efecto sobre el proveedor                                                                                                                                  |
| ---------------------------------------------------------------------------------- | --------------- | --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2xx                                                                                | `success`       | —         | Reinicia fallas y cierra el cortacircuito.                                                                                                                 |
| 3xx                                                                                | `non_retryable` | registro  | Ninguno (la API respondió).                                                                                                                                |
| 400, 404, 405, 409, 410, 413, 415, 422 y demás 4xx                                 | `non_retryable` | registro  | Reinicia fallas (la API respondió).                                                                                                                        |
| 401, 403                                                                           | `retryable`     | proveedor | Pausa. Es un problema de credenciales o configuración: no se puede quemar la tabla entera como `failed`.                                                   |
| 408, 425                                                                           | `retryable`     | registro  | Cuenta para el cortacircuito.                                                                                                                              |
| 429                                                                                | `retryable`     | proveedor | Pausa respetando `Retry-After`.                                                                                                                            |
| 500, 502, 504 y demás 5xx                                                          | `retryable`     | registro  | Cuenta para el cortacircuito.                                                                                                                              |
| 503                                                                                | `retryable`     | proveedor | Pausa respetando `Retry-After`.                                                                                                                            |
| `timeout`                                                                          | `retryable`     | registro  | Cuenta para el cortacircuito **y** enfría al proveedor hasta `inicioDeLlamada + downstreamMaxDurationMs` (las lambdas de la API pueden seguir trabajando). |
| `network_error`                                                                    | `retryable`     | registro  | Cuenta para el cortacircuito.                                                                                                                              |
| `invalid_response` (la API respondió 2xx pero el cuerpo supera el tope de lectura) | `non_retryable` | registro  | Reinicia fallas (la API respondió). Reintentar devolvería lo mismo.                                                                                        |
| `invalid_request` (endpoint inválido o fuera del origen permitido)                 | `non_retryable` | registro  | Ninguno.                                                                                                                                                   |

## 6. Políticas

### Reintentos (`RetryPolicy`)

`delay = random(0 .. min(retryMaxDelayMs, retryBaseDelayMs × 2^(attempt−1)))` ("full jitter"),
con un piso `retryMinDelayMs`. `nextAttemptAt = max(now + delay, pausaDelProveedor)`.
Si `attemptsStarted == maxAttempts` → `exhausted`. Si `nextAttemptAt ≥ deadline` → `expired`.

### Salud del proveedor (`ProviderHealth`)

Estado: `consecutiveFailures`, `trips`, `blockedUntil`, `blockReason`
(`breaker` | `throttled` | `timeout_cooldown` | `manual`), `version`.

- `success` o `non_retryable`: `consecutiveFailures = 0`, `trips = 0`, se levanta la pausa (salvo `manual`).
- `retryable` de alcance proveedor: `blockedUntil = now + (retryAfterMs acotado a throttleMaxPauseMs, o throttleBasePauseMs × 2^trips acotado)`, `trips++`.
- `retryable` de alcance registro: `consecutiveFailures++`. Con `trips == 0` abre al llegar a
  `breakerFailureThreshold`. Con `trips > 0` (medio abierto) **una sola falla reabre**.
  Al abrir: `blockedUntil = now + min(breakerBaseOpenMs × 2^trips, breakerMaxOpenMs)`, `trips++`.
- `timeout`: además, `blockedUntil = max(blockedUntil, callStartedAt + downstreamMaxDurationMs)`.
- Medio abierto no necesita estado propio: cuando pasa `blockedUntil`, la siguiente llamada
  es la prueba, y es una sola porque la concurrencia por proveedor es 1.
- Pausa manual desde la API de operaciones: `pause(until)` / `resume()`.

### Calendario (`BusinessCalendar`)

Funciones puras sobre `businessDayStartOffsetMinutes`: `businessDateOf(now)`, `slotOf(now)`,
`startOf(date)`, `deadlineOf(date)`. Vive en `shared/kernel`, porque la usan todas las capacidades.

## 7. Casos de uso

### 7.1 `PlanDueSlots` (capacidad `planning`)

Entrada: nada (usa `Clock`). Opción `throughEndOfDay` solo para demos.

1. `date = businessDateOf(now)`, `current = slotOf(now)`.
2. Lee la marca `lastPlannedSlot` de `PlannerStateStore` (−1 si no hay).
3. Para cada slot en `lastPlannedSlot+1 .. current`: pagina `QueryCatalog.listBySlot` y
   encola un mensaje `attempt = 1` por registro (`groupKey = provider`,
   `dedupKey = "<recordId>:<date>:1:<provider>"`, con los ids en `encodeURIComponent` para que
   un `:` dentro de un id no junte dos claves), en lotes. Las filas que no forman un registro
   válido se saltean y se cuentan (métrica `planning.invalid_rows`, log con el id): una fila mala
   no frena el resto del día.
4. Al terminar el slot avanza la marca con escritura condicional
   (`lastPlannedSlot == slot − 1`). Si la condición falla hay otro planificador: termina sin error.
5. Corta al superar `plannerMaxRunMs` (el próximo tick sigue desde la marca).

El planificador **no** crea ejecuciones: la ejecución nace cuando el worker empieza el
primer intento. Así no hay escritura doble (cola + base) que pueda quedar a medias.
Slots de un día anterior que quedaron sin planificar no se recuperan: la conciliación los
reporta como faltantes.

### 7.2 `ProcessExecution` (capacidad `dispatch`)

Entrada: `Delivery { message, deliveryCount }`. Salida: `Disposition`:
`{ kind: 'ack' }` (borrar el mensaje) o `{ kind: 'hold', forMs }` (dejarlo invisible; en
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
   - `in_progress` con `attempt == attemptsStarted` (reentrega de un intento ya empezado):
     si el lease del proveedor que ese intento está llamando sigue vigente → `hold` por lo
     que le queda (acotado a `maxHoldMs`); si no →
     `recoverInterrupted()`, guarda, `ack`;
   - cualquier otro caso → mensaje viejo: `ack` y métrica.
5. Lee la salud del proveedor. Si está pausado:
   `deliveryCount < maxHoldsPerMessage` → `hold(min(resto, maxHoldMs))`;
   si no → `park(blockedUntil)` (no consume intento), guarda, `ack`. Si la pausa termina en el
   vencimiento o después, la ejecución queda `expired` en lugar de esperar.
   Motivo: cada `hold` cuenta como una recepción y un mensaje no debe ir a la cola de
   descartados por culpa de un proveedor pausado.
6. Adquiere el lease. Si no lo obtiene → `hold(leaseConflictHoldMs)` y métrica.
7. `startAttempt()` y guarda con condición de versión. Si la versión no coincide →
   suelta el lease y `hold(staleHoldMs)`.
8. Llama a la API (`InternalApiClient.call`) con `idempotencyKey = executionId`.
9. `classifyOutcome` → `completeAttempt()`. Si la respuesta exitosa supera
   `maxInlineResponseBytes` va a `PayloadStore` y se guarda la referencia. Guarda.
10. Actualiza y guarda la salud del proveedor.
11. Suelta el lease (siempre, en `finally`). `ack`.

Si el proceso muere entre 7 y 9, el mensaje se reentrega y entra por la rama de reentrega
del paso 4.

### 7.3 `DrainInbox` (capacidad `dispatch`)

`runOnce()`: recibe hasta `maxMessages` de `ExecutionInbox`, procesa cada uno con
`ProcessExecution` en paralelo y aplica la `Disposition` (`ack` / `hold`). Si
`ProcessExecution` lanza una excepción, no hace `ack`: la reentrega se encarga. Devuelve
cuántos procesó. El proceso worker y el simulador usan este mismo caso de uso.

### 7.4 `PumpDueRetries` (capacidad `dispatch`)

Lista ejecuciones `retry_scheduled` con `nextAttemptAt ≤ now` y
(`retryEnqueuedAt` vacío o `≤ now − requeueGraceMs`). Para cada una: encola
`attempt = attemptsStarted + 1` y después marca `retryEnqueuedAt = now` (condicional; si
la versión cambió, la ignora). El orden encolar-después-marcar puede duplicar, nunca perder.
La `dedupKey` de un reenvío lleva además `nextAttemptAt` como sufijo: un intento estacionado
vuelve a la cola con el mismo número de intento y, sin el sufijo, la ventana de deduplicación
lo descartaría.

Por qué así: SQS FIFO no admite demora por mensaje, así que el backoff no puede vivir en
la cola. Vive en la ejecución, que ya es la fuente de verdad.

### 7.5 `RecoverStuckExecutions` (capacidad `dispatch`)

Lista ejecuciones `in_progress` cuyo último intento empezó antes de `now − stuckAfterMs` y
les aplica `recoverInterrupted()`. Cubre mensajes que terminaron en la cola de descartados.

### 7.6 `ReconcileDay` (capacidad `reconciliation`)

Entrada: `date`. Vence (`expire`) toda ejecución no terminal cuyo día ya terminó. Recorre
el catálogo por páginas y detecta registros sin ejecución (`missing`). Devuelve `DayReport`:
total de filas, filas inválidas (`invalidRecords`, nunca planificadas), cantidad por estado,
faltantes (cantidad y una muestra acotada de ids), tasa de finalización y desglose por proveedor.

`SummarizeDay` es su versión de solo lectura para consultar seguido: `QueryCatalog.count()` +
`ExecutionStore.summarize(date)`, sin recorrer el catálogo ni vencer nada. Devuelve
`DaySummary` con `withoutExecution` estimado como filas − ejecuciones.

### 7.7 Consultas de operación

`GetExecution(date, recordId)`, `GetProviderHealth(provider)`, `PauseProvider(provider, until)`,
`ResumeProvider(provider)`.

## 8. Puertos

Las firmas exactas las define el código; esta es la semántica obligatoria.

| Puerto                                 | Capacidad     | Operaciones y garantías                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| -------------------------------------- | ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `QueryCatalog`                         | catalog       | `findById`; `listBySlot(slot, cursor, limit)` devuelve `{ id, provider }` paginado por clave; `listAll(cursor, limit)`; `count()` (todas las filas). Los slots particionan el catálogo: cada registro está en exactamente un slot y siempre en el mismo. La tabla es entrada no confiable: una fila inválida (id o proveedor vacío o con caracteres de control, de más de 128 caracteres, `endpoint` vacío, sin `body`) nunca lanza: los listados la saltean, la cuentan en `invalidRows` y el cursor avanza igual; `findById` devuelve `null`. El proveedor se toma sin espacios en los extremos; espacios internos y letras no ASCII son válidos. El `body` se devuelve como texto, tal cual está guardado. |
| `PlannerStateStore`                    | planning      | `get(date)`; `advance(date, fromSlot, toSlot)` condicional, devuelve si ganó.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `ExecutionQueue`                       | dispatch      | `enqueue(messages[])`. Orden por `groupKey`; duplicados por `dedupKey` suprimidos dentro de la ventana del servicio.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `ExecutionInbox`                       | dispatch      | `receive(max, waitMs)` → `Delivery[]` con `deliveryCount`; `ack(delivery)`; `hold(delivery, forMs)`. Mientras un mensaje de un grupo está en vuelo no se entrega otro del mismo grupo.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `ExecutionStore`                       | dispatch      | `find(id)`; `save(execution)` con concurrencia optimista (devuelve `saved` o `stale` como valor, nunca lanza por eso); `listDueRetries`; `listStuck`; `listOpen(date)`; `summarize(date)`; `findExistingRecordIds(date, ids[])`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `ProviderLeaseStore`                   | dispatch      | `acquire(provider, owner, ttlMs)` → lease o `null`, atómico; `release(lease)` solo si sigue siendo el dueño; `current(provider)`. Un lease vencido se puede volver a adquirir.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `ProviderHealthStore`                  | dispatch      | `get(provider)`; `save(health)` con versión.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `InternalApiClient`                    | dispatch      | `call({ endpoint, body, idempotencyKey, provider, attempt, timeoutMs })` → `CallOutcome`. Nunca lanza por errores esperables.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `PayloadStore`                         | dispatch      | `put(key, bytes)` → referencia; `get(ref)`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `DependencyCheck`                      | shared/kernel | `check()` → `DependencyStatus` (`up`, o `down` con `problem` y `permanent`). Nunca rechaza. Adaptadores: `PostgresDependencyCheck` (versión de `schema_migrations`), `SqsQueueCheck` (la cola existe y es FIFO).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `Clock`, `Random`, `Logger`, `Metrics` | shared/kernel | `now()` en ms; `next()` en `[0,1)`; log estructurado; contadores y tiempos.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |

## 9. Adaptadores

| Puerto                                                                             | En memoria            | Docker local                   | Propuesto en AWS (ADR 0009 a 0011)     |
| ---------------------------------------------------------------------------------- | --------------------- | ------------------------------ | -------------------------------------- |
| `QueryCatalog`                                                                     | sí                    | Postgres                       | el motor que tenga la tabla real       |
| `ExecutionStore`, `ProviderLeaseStore`, `ProviderHealthStore`, `PlannerStateStore` | sí                    | Postgres                       | RDS PostgreSQL (alternativa: DynamoDB) |
| `PayloadStore`                                                                     | sí                    | Postgres                       | S3 (adaptador por escribir)            |
| `ExecutionQueue`, `ExecutionInbox`                                                 | sí, imitando SQS FIFO | SQS contra ElasticMQ           | SQS FIFO                               |
| `DependencyCheck`                                                                  | sí                    | Postgres y SQS                 | RDS y SQS                              |
| `InternalApiClient`                                                                | fake programable      | `fetch` contra la API simulada | `fetch` contra la API real             |

La cola en memoria reproduce la semántica de SQS FIFO que el diseño usa: bloqueo por
grupo, timeout de visibilidad, contador de recepciones, ventana de deduplicación de
5 minutos y descarte tras `maxReceiveCount`.

Postgres:

- La tabla de origen `queries` no se modifica. El slot sale de un **índice por expresión**
  creado con `CONCURRENTLY`: `((hashtext(id::text) & 2147483647) % 1440, id)`. Ese paso va
  fuera de las migraciones transaccionales (`ensureSlotIndex`, que `migrate()` corre al final):
  serializado por advisory lock, y si encuentra un índice `INVALID` de una construcción
  interrumpida (`pg_index.indisvalid`) lo borra y lo reconstruye.
- El catálogo ordena y compara por la columna `id` real (numérica si es BIGINT), con el cursor
  como texto que Postgres convierte al tipo de la columna; lee `body::text` para no redondear
  números grandes ni decimales.
- Tablas propias en el esquema `dispatcher`: `executions` (clave `(record_id, business_date)`,
  `version`, índice parcial para reintentos pendientes), `provider_leases`,
  `provider_health`, `planner_state`, `payloads`, `schema_migrations`.
- `acquire` del lease es una única sentencia `INSERT ... ON CONFLICT ... DO UPDATE ... WHERE expires_at <= now` .
- El adaptador HTTP resuelve `endpoint` contra `INTERNAL_API_BASE_URL` y rechaza otro
  origen (`invalid_request`). Envía `Idempotency-Key`, `X-Provider`, `X-Attempt`,
  `X-Correlation-Id`. Corta con `AbortSignal` al llegar al timeout.

## 10. Procesos (entrypoints)

| Proceso   | Qué hace                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| --------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `planner` | Cada `PLANNER_TICK_MS`: `PlanDueSlots`, `PumpDueRetries`, `RecoverStuckExecutions`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `worker`  | Ciclo de `DrainInbox.runOnce()` con `WORKER_CONCURRENCY` ciclos en paralelo. Apagado ordenado.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `ops-api` | `GET /health/live`, `GET /health/ready`, `GET /v1/reports/:date` (`SummarizeDay`, solo lectura), `POST /v1/reports/:date/reconcile` (`ReconcileDay` completo), `GET /v1/executions/:date/:recordId`, `GET /v1/providers/:provider`, `POST /v1/providers/:provider/pause` (`forMs` o `until`, ambos hasta una semana), `POST /v1/providers/:provider/resume`. Token bearer comparado en tiempo constante; sin token configurado responde 503. Errores con formato tipo RFC 7807, siempre una entrada del catálogo `PROBLEMS`: un error desconocido responde `INTERNAL_ERROR` y su detalle va solo al log. |
| `cli`     | `migrate`, `seed`, `reconcile <date>`, `plan` (con `--through-end-of-day` para demos). `seed --truncate` y `plan --through-end-of-day` se rechazan si la base no es local, salvo con `--force`.                                                                                                                                                                                                                                                                                                                                                                                                          |
| `lambda`  | Handlers finos: planificador (evento programado), worker (evento SQS con `batchItemFailures`; `hold` = cambiar visibilidad y reportar falla), conciliación.                                                                                                                                                                                                                                                                                                                                                                                                                                              |

## 11. Configuración

Validada con Zod al arrancar; los números son enteros estrictos (solo dígitos). Con
`NODE_ENV=production` se rechazan además `SQS_ENDPOINT` definido, el `OPS_API_KEY` de demo y una
`DATABASE_URL` sin `sslmode=require`, `verify-ca` o `verify-full`. La demo de Docker usa la
misma imagen y las levanta con `DEPLOYMENT_ENV=local`; sin esa variable siguen activas. Los
procesos `lambda-*` las aplican siempre, porque el runtime de Lambda no fija `NODE_ENV`. Valores
por defecto:

| Variable                                                            | Defecto                      | Notas                                                 |
| ------------------------------------------------------------------- | ---------------------------- | ----------------------------------------------------- |
| `DATABASE_URL`                                                      | —                            | obligatoria                                           |
| `SQS_ENDPOINT`, `SQS_REGION`, `SQS_QUEUE_URL`                       | —                            | obligatorias en worker y planner                      |
| `INTERNAL_API_BASE_URL`                                             | —                            | obligatoria en worker                                 |
| `BUSINESS_DAY_START_OFFSET_MINUTES`                                 | `0`                          | 180 = día que empieza a las 00:00 de Argentina        |
| `REQUEST_TIMEOUT_MS`                                                | `30000`                      |                                                       |
| `DOWNSTREAM_MAX_DURATION_MS`                                        | `30000`                      | cuánto puede seguir trabajando la API tras un timeout |
| `LEASE_TTL_MS`                                                      | `45000`                      | debe ser ≥ `REQUEST_TIMEOUT_MS + 5000`                |
| `QUEUE_VISIBILITY_TIMEOUT_MS`                                       | `180000`                     | debe ser ≥ `LEASE_TTL_MS`                             |
| `MAX_ATTEMPTS`                                                      | `5`                          |                                                       |
| `RETRY_BASE_DELAY_MS` / `RETRY_MIN_DELAY_MS` / `RETRY_MAX_DELAY_MS` | `30000` / `5000` / `1800000` |                                                       |
| `BREAKER_FAILURE_THRESHOLD`                                         | `5`                          |                                                       |
| `BREAKER_BASE_OPEN_MS` / `BREAKER_MAX_OPEN_MS`                      | `60000` / `1800000`          |                                                       |
| `THROTTLE_BASE_PAUSE_MS` / `THROTTLE_MAX_PAUSE_MS`                  | `30000` / `3600000`          |                                                       |
| `MAX_HOLDS_PER_MESSAGE`                                             | `3`                          |                                                       |
| `MAX_HOLD_MS`                                                       | `900000`                     |                                                       |
| `LEASE_CONFLICT_HOLD_MS` / `STALE_HOLD_MS`                          | `5000` / `1000`              |                                                       |
| `REQUEUE_GRACE_MS`                                                  | `900000`                     |                                                       |
| `STUCK_AFTER_MS`                                                    | `600000`                     | debe ser ≥ `LEASE_TTL_MS`                             |
| `MAX_INLINE_RESPONSE_BYTES`                                         | `262144`                     |                                                       |
| `PLANNER_TICK_MS` / `PLANNER_MAX_RUN_MS` / `PLANNER_PAGE_SIZE`      | `15000` / `50000` / `500`    |                                                       |
| `WORKER_CONCURRENCY` / `WORKER_MAX_MESSAGES` / `WORKER_WAIT_MS`     | `4` / `10` / `10000`         | espera entre 1000 y 20000                             |
| `OPS_API_KEY`, `OPS_API_PORT`                                       | — / `8080`                   |                                                       |
| `APP_VERSION` / `GIT_SHA`                                           | `dev` / `unknown`            | identidad de la construcción; la imagen las fija      |
| `LOG_LEVEL`                                                         | `info`                       |                                                       |

## 12. API interna simulada (`tools/mock-internal-api`)

Servidor Fastify que acepta `POST /*` e identifica al proveedor por `X-Provider`.
Perfil por proveedor: rango de latencia en dos etapas (las "dos lambdas"), probabilidades
de 400 / 429 (con `Retry-After`) / 500 / 503 / colgarse. Cuenta llamadas en vuelo por
proveedor y registra cada violación de I1. Administración: `GET /__admin/stats`,
`POST /__admin/profiles`, `POST /__admin/reset`.

## 13. Simulador y factibilidad (`tools/`)

- `simulator`: simulación determinista con semilla y reloj virtual sobre los adaptadores
  en memoria. Inyecta: caída del worker a mitad de intento, reentrega por visibilidad
  vencida, ticks duplicados y perdidos del planificador, timeouts, proveedor caído,
  proveedor con throttling. Verifica I1–I6 e imprime un informe.
- `feasibility`: dada la distribución de registros por proveedor y la latencia, calcula
  por proveedor `registros × latencia` contra 86.400 s y marca los que no entran en el día.

## 14. Tests mínimos

- Unitarios: agregado `Execution` (cada transición y cada transición prohibida),
  `classifyOutcome` (una fila de la tabla por test), `RetryPolicy`, `ProviderHealth`,
  `BusinessCalendar` (cambio de día y offset), cada caso de uso con fakes.
- Contrato: una suite por puerto, corrida contra cada adaptador.
- Propiedades (`fast-check`): máquina de estados de `Execution`; I1–I6 sobre secuencias
  aleatorias de eventos y fallas.
- Integración: Postgres y ElasticMQ reales.
- E2E: catálogo sembrado → planificador → workers → API simulada → conciliación;
  afirma que la API simulada nunca vio dos llamadas en vuelo por proveedor.

## 15. No construido (por ahora)

- Infraestructura como código y cualquier despliegue en AWS (servicios propuestos en los ADR 0009 a 0011).
- Adaptador de S3 para `PayloadStore`; particionado y retención de `executions`.
- Concurrencia por proveedor mayor a 1 (gancho previsto: `groupKey = provider#shard`).
- Recuperación de slots de días anteriores.
- Coordinación con otros consumidores de la API: el lease cubre solo a este sistema.
