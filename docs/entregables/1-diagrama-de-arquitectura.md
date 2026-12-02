# Entregable 1: diagrama de arquitectura

[Índice de la entrega](../README.md) ·
[2. Justificación de las decisiones](2-justificacion-de-decisiones.md) ·
[3. Ciclo de vida de desarrollo](3-ciclo-de-vida-de-desarrollo.md) ·
[4. Plan de desarrollo](4-plan-de-desarrollo.md)

## 1. Arquitectura en AWS

```mermaid
flowchart LR
  SCH["EventBridge Scheduler"]
  PLAN["planner<br/>Lambda"]
  RECON["reconciler<br/>Lambda"]
  Q[["SQS FIFO<br/>MessageGroupId = proveedor<br/>DLQ tras 10 receives"]]
  DB[("RDS PostgreSQL<br/>tabla de registros (existente)<br/>ejecuciones, leases, salud de proveedores")]
  W["worker<br/>ECS Fargate"]
  API["API interna<br/>ejecuta dos lambdas"]
  S3[("S3<br/>respuestas de más de 256 KiB")]

  SCH -- "1 cada minuto" --> PLAN
  SCH -- "C1 al cierre del día" --> RECON
  PLAN -- "3 encola" --> Q
  PLAN -- "2 lee el slot que vence<br/>4 guarda la marca de avance" --> DB
  RECON -- "C2 expira lo abierto<br/>y arma el informe del día" --> DB
  Q <-- "5 entrega<br/>9 borra, retiene o reencola" --> W
  DB <-- "6 registro, lease e intento<br/>8 resultado" --> W
  W == "7 POST" ==> API
  W -. "8 respuesta grande" .-> S3
```

Una consulta:

1. EventBridge Scheduler invoca al planner cada minuto. El planner corre con reserved concurrency 1.
2. El planner lee por páginas los registros del slot que vence. El día tiene 1.440 slots y cada
   registro cae en uno.
3. El planner encola un mensaje por registro. `MessageGroupId` es el proveedor y
   `MessageDeduplicationId` es `registro:fecha:intento:proveedor`.
4. El planner guarda su marca de avance (el último slot encolado) con un conditional write. En la
   misma corrida reencola los reintentos vencidos, que salen por el paso 3, y cierra los intentos
   que quedaron abiertos más de 10 minutos.
5. SQS FIFO entrega un solo mensaje por message group a la vez y lo deja in-flight durante el
   visibility timeout (180 s). Es la primera barrera contra la concurrencia por proveedor. Cada
   worker procesa 16 mensajes en paralelo, cada uno de un proveedor distinto, y se escala sumando
   tasks.
6. El worker lee `endpoint` y `body` del registro, lee la salud del proveedor (pausas, cooldown y
   circuit breaker), toma el lease del proveedor (45 s) y guarda la ejecución con el intento en
   curso. El lease es la segunda barrera.
7. El worker hace `POST` a la API interna con `Idempotency-Key`, con timeout de 30 s.
8. El worker clasifica la respuesta, guarda el resultado con optimistic locking sobre `version`,
   actualiza la salud del proveedor y suelta el lease. Una respuesta de más de 256 KiB va a S3 y
   la ejecución guarda la referencia.
9. El worker cierra el mensaje. Lo borra de la cola si terminó, lo retiene (lo deja invisible
   un rato) si el proveedor está pausado u ocupado, lo borra y pospone la ejecución si el
   proveedor sigue pausado al tercer receive, y lo reencola en el message
   group correcto si el registro cambió de proveedor. Un mensaje con 10 receives pasa a la DLQ.

Cierre del día:

- **C1.** EventBridge Scheduler invoca al reconciler unos minutos después del cierre del día.
- **C2.** El reconciler expira las ejecuciones abiertas, recorre la tabla de registros por páginas
  para encontrar los que no tienen ejecución y publica el informe del día en CloudWatch.

La tabla de registros ya existe y no es parte de este sistema; solo se le agrega un índice. El
diseño la lee con la misma conexión que el resto. Si vive en otra base, se lee de una réplica o
de una copia ([supuesto S11](../diseno.md#sobre-la-tabla-de-registros)).

Red:

- Todo corre en subnets privadas de una VPC. Ningún componente tiene IP pública y la base solo
  acepta conexiones del worker, el planner y el reconciler.
- Los procesos llegan a SQS, S3, Secrets Manager, CloudWatch y ECR por VPC endpoints, sin salida a
  internet ([por qué no un NAT Gateway](2-justificacion-de-decisiones.md#3-servicios-de-aws-elegidos)).
- El worker llama a la API interna por HTTPS, dentro de la misma cuenta y región. Cómo está
  expuesta la API no se sabe ([supuesto S4](../diseno.md#sobre-la-api-interna)).

## 2. Componentes

### 2.1 Responsabilidad y servicio

| Componente         | Servicio de AWS                             | Responsabilidad                                                                                                               | ADR                                                                                                                                    |
| ------------------ | ------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| planner            | Lambda + EventBridge Scheduler, cada 60 s   | Encola los slots vencidos, reencola los reintentos vencidos y cierra los intentos que quedaron abiertos. No crea ejecuciones. | [0003](../adr/0003-slots-por-hash-y-planificacion-justo-a-tiempo.md), [0010](../adr/0010-workers-en-fargate-planificador-en-lambda.md) |
| Cola               | SQS FIFO + DLQ                              | Entrega at-least-once, un mensaje in-flight por message group, redelivery si el worker muere.                                 | [0009](../adr/0009-cola-sqs-fifo-con-un-grupo-por-proveedor.md)                                                                        |
| worker             | ECS Fargate                                 | Decide qué hacer con cada mensaje, llama a la API interna, clasifica la respuesta y guarda el resultado.                      | [0004](../adr/0004-exclusion-por-proveedor-grupo-fifo-mas-lease.md), [0010](../adr/0010-workers-en-fargate-planificador-en-lambda.md)  |
| Base de datos      | RDS PostgreSQL Multi-AZ                     | Ejecuciones, leases, salud de proveedores y marca de avance del planner. Todas las escrituras son condicionales.              | [0011](../adr/0011-estado-en-postgresql-gestionado.md)                                                                                 |
| Respuestas grandes | S3                                          | Respuestas de más de 256 KiB.                                                                                                 | [0011](../adr/0011-estado-en-postgresql-gestionado.md)                                                                                 |
| reconciler         | Lambda + EventBridge Scheduler, una por día | Cierra el día. Expira lo abierto, detecta registros sin ejecución y arma el informe del día.                                  | [0007](../adr/0007-dia-operativo-con-vencimiento-y-conciliacion.md)                                                                    |

### 2.2 Trigger, idempotencia y falla a mitad

| Componente                   | Trigger                                | Si corre dos veces                                                                                      | Si muere a mitad                                                                                                                                                 |
| ---------------------------- | -------------------------------------- | ------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| planner                      | EventBridge Scheduler, cada minuto     | La marca de avance se guarda con un conditional write. SQS descarta lo ya encolado por deduplication ID | La marca avanza después de cada página. La corrida siguiente retoma desde ahí y SQS descarta la página repetida                                                  |
| planner, reintentos vencidos | Cada corrida del planner               | Encola dos veces el mismo intento. El worker descarta el segundo                                        | Si encoló sin marcar, la corrida siguiente vuelve a encolar. Nunca marca sin encolar                                                                             |
| planner, intentos abiertos   | Cada corrida del planner               | El optimistic locking deja pasar a uno solo                                                             | Lo que no llegó a guardar aparece otra vez en la corrida siguiente                                                                                               |
| worker                       | Un mensaje de SQS                      | El segundo encuentra la ejecución avanzada y borra el mensaje sin llamar                                | Redelivery tras el visibility timeout. El intento abierto se cierra como interrumpido y el proveedor queda en cooldown hasta 75 s después del inicio del intento |
| reconciler                   | EventBridge Scheduler, una vez por día | Expirar lo ya expirado no cambia nada. El informe del día sale igual                                    | Lo expirado queda expirado. Se corre de nuevo                                                                                                                    |

## 3. Interfaces

El sistema no expone una API. Lo dispara EventBridge Scheduler.

### 3.1 Request a la API interna

`POST <URL base><endpoint del registro>`, con el `body` tal cual está guardado y
`Content-Type: application/json`.

El enunciado no dice qué headers acepta la API. El diseño depende de uno solo, `Idempotency-Key`:
registro y fecha, el mismo en todos los intentos. Que la API lo respete es el supuesto S2
([supuestos sobre la API](../diseno.md#sobre-la-api-interna)); si lo ignora, un reintento después de
un resultado perdido repite la consulta, y eso solo es aceptable si repetirla es inocuo. Se acuerda
con el equipo de la API en la etapa 1 del [plan](4-plan-de-desarrollo.md#2-etapas).

El worker agrega `X-Provider`, `X-Attempt` y `X-Correlation-Id` para cruzar sus logs con los de la
API. Nada depende de ellos: si la API no los lee, se pierde solo ese cruce.

- El `endpoint` se resuelve debajo del path de la URL base y tiene que quedar en ese origen.
- No se siguen redirects.
- Un registro con un `body` de más de 256 KiB no se planifica.

### 3.2 Mensaje de SQS

| Campo                    | Valor                                                                                          |
| ------------------------ | ---------------------------------------------------------------------------------------------- |
| Body                     | `{ recordId, provider, businessDate, attempt }`                                                |
| `MessageGroupId`         | Proveedor, en forma canónica (trim, NFC, minúsculas)                                           |
| `MessageDeduplicationId` | `recordId:businessDate:attempt:provider`, más `nextAttemptAt` si la ejecución estuvo pospuesta |

## 4. Entidades y estados

| Entidad             | Qué es                                                                                                | Identidad                                                                                                                       |
| ------------------- | ----------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| Registro            | Fila de la tabla de registros. No es nuestra; solo se le agrega un índice.                            | `id`                                                                                                                            |
| Fecha operativa     | Día de 24 horas exactas que empieza a una hora configurable sobre UTC.                                | `'YYYY-MM-DD'`                                                                                                                  |
| Slot                | Una de las 1.440 partes del día, de 57,5 s cada una, de 0 a 1.439.                                    | ver [cómo se reparte el día](2-justificacion-de-decisiones.md#42-cómo-se-reparte-el-día-y-por-qué-no-se-encola-todo-al-empezar) |
| **Ejecución**       | La consulta de un registro en una fecha. Guarda intentos, estado y resultado. Es la fuente de verdad. | `(registro, fecha)`                                                                                                             |
| Intento             | Una llamada a la API interna dentro de una ejecución.                                                 | número, desde 1                                                                                                                 |
| Mensaje             | Permiso para empezar un intento. No es estado.                                                        | `MessageDeduplicationId`                                                                                                        |
| Lease               | Permiso exclusivo y con TTL para llamar a un proveedor.                                               | proveedor                                                                                                                       |
| Salud del proveedor | Circuit breaker, cooldown y pausas de un proveedor.                                                   | proveedor                                                                                                                       |

### 4.1 Estados de una ejecución

Transiciones de una ejecución:

```mermaid
stateDiagram-v2
  direction LR
  state inicio <<choice>>
  state abierta <<choice>>
  [*] --> inicio
  inicio --> in_progress: empieza el intento 1
  inicio --> retry_scheduled: proveedor pausado
  in_progress --> succeeded: 2xx
  in_progress --> failed: error non-retryable
  in_progress --> exhausted: sin intentos
  retry_scheduled --> in_progress: intento siguiente
  in_progress --> retry_scheduled: error retryable
  retry_scheduled --> abierta
  in_progress --> abierta
  abierta --> expired: cierre del día o<br/>sin tiempo para otro intento
  abierta --> cancelled: el registro ya no existe
```

- `succeeded`, `failed`, `exhausted`, `expired` y `cancelled` son terminales y no se reabren.
- Una ejecución que nace pospuesta no tiene intentos. Si la pausa pasa el cierre, termina
  `expired` sin ninguno.
- Un intento interrumpido es el que quedó abierto cuando el worker murió o se colgó. Cuenta como
  error retryable. Lo cierra la redelivery del mensaje ([5.4](#54-redelivery-con-un-intento-abierto))
  o el planner, a los 10 minutos.
- Los invariantes I1 a I6 están en la [especificación](../especificacion.md#3-invariantes).

### 4.2 Modelo de datos

Las tablas propias están en el schema `dispatcher`. La tabla de registros (`queries`) ya existe.

```mermaid
erDiagram
  queries ||--o{ executions : "una por fecha"

  queries {
    BIGINT id PK "o TEXT"
    TEXT provider
    TEXT endpoint
    JSONB body
  }
  executions {
    TEXT business_date PK
    TEXT record_id PK
    TEXT provider
    TEXT status
    INTEGER attempts_started
    JSONB attempts
    BIGINT next_attempt_at
    BIGINT retry_enqueued_at
    BIGINT last_attempt_started_at
    JSONB result
    BIGINT created_at
    BIGINT updated_at
    INTEGER version
  }
  provider_leases {
    TEXT provider PK
    TEXT owner
    BIGINT acquired_at
    BIGINT expires_at
  }
  provider_health {
    TEXT provider PK
    INTEGER consecutive_failures
    INTEGER trips
    BIGINT blocked_until
    TEXT block_reason
    INTEGER version
  }
  planner_state {
    TEXT business_date PK
    INTEGER last_planned_slot
    TEXT slot_cursor
  }
```

- No hay foreign keys. `executions.record_id` es el `id` del registro. `provider_leases` y
  `provider_health` se buscan por proveedor y `planner_state` por fecha.
- El resultado se guarda en `executions.result`, con el status HTTP y el body. Un body de más de
  256 KiB va a S3 y `result` guarda la referencia.
- Cada intento, con su resultado y su duración, queda en `executions.attempts`.
- `version` es la columna del optimistic locking.

## 5. Flujos

### 5.1 Una consulta que sale bien

```mermaid
sequenceDiagram
  autonumber
  participant P as planner
  participant Q as SQS FIFO
  participant W as worker
  participant D as PostgreSQL
  participant A as API interna

  P->>D: lee los registros del slot que vence
  P->>Q: encola el intento 1 en el message group del proveedor
  P->>D: guarda su marca de avance (conditional write)
  Q->>W: entrega el mensaje y bloquea el message group
  W->>D: busca la ejecución (no existe todavía)
  W->>D: lee endpoint y body del registro
  W->>D: lee la salud del proveedor y toma el lease
  W->>D: crea la ejecución con el intento 1 en curso
  W->>A: POST con Idempotency-Key
  A-->>W: 200 y el body
  W->>D: guarda el resultado sobre la versión leída
  W->>D: actualiza la salud del proveedor y suelta el lease
  W->>Q: borra el mensaje y libera el message group
```

El planner no escribe ejecuciones. La ejecución nace en el paso 8, con el lease ya tomado, así no
hay una escritura doble (cola y base) que pueda quedar a medias.

### 5.2 Un error retryable

```mermaid
sequenceDiagram
  autonumber
  participant Q as SQS FIFO
  participant W as worker
  participant D as PostgreSQL
  participant A as API interna
  participant P as planner

  W->>A: POST (intento 1)
  A-->>W: 500
  W->>D: guarda retry_scheduled con next_attempt_at
  W->>Q: borra el mensaje (el proveedor sigue con otros registros)
  Note over D: el backoff queda en la ejecución
  P->>D: lista los reintentos vencidos
  P->>Q: encola el intento 2
  P->>D: guarda retry_enqueued_at
  Q->>W: entrega el intento 2
```

- SQS FIFO no admite delay por mensaje, y dejar el mensaje in-flight frenaría a todo el message
  group. Por eso el backoff se guarda en la ejecución
  ([ADR 0005](../adr/0005-el-backoff-vive-en-la-ejecucion.md)).
- El paso 6 va antes que el 7. Si el planner muere entre los dos, la corrida siguiente encola otra
  vez y el worker descarta el duplicado.

### 5.3 Qué decide el worker con cada mensaje

```mermaid
flowchart TD
  M["Llega un mensaje"] --> T{"(1) ¿La ejecución ya terminó?"}
  T -- sí --> ACK1["borra el duplicado"]
  T -- no --> V{"(2) ¿Pasó el cierre del día?"}
  V -- sí --> EXP["expired y borra el mensaje"]
  V -- no --> R{"(3) ¿El registro existe?"}
  R -- no --> CAN["cancelled y borra el mensaje"]
  R -- "cambió de proveedor" --> RUT["reencola en el message group correcto"]
  R -- sí --> N{"(4) ¿El intento del mensaje es el que sigue?"}
  N -- "es más viejo" --> ACK2["borra el mensaje viejo"]
  N -- "ya empezó (redelivery)" --> L{"(5) ¿Su lease sigue vigente?"}
  L -- sí --> H1["retiene el mensaje mientras la llamada sigue en curso"]
  L -- no --> REC["cierra el intento como interrumpido,<br/>cooldown del proveedor y reintento"]
  N -- sí --> PA{"(6) ¿Proveedor pausado?"}
  PA -- "sí, menos de 3 receives" --> H2["retiene el mensaje, frena a todo el message group"]
  PA -- "sí, es el tercer receive" --> PK["pospone la ejecución sin gastar un intento"]
  PA -- no --> LE{"(7) ¿Se obtuvo el lease?"}
  LE -- "no, o le queda poco" --> H3["retiene el mensaje unos segundos"]
  LE -- sí --> CALL["guarda el intento, revisa otra vez<br/>el cierre y el lease, y hace POST"]
```

El lease se revisa dos veces, antes de abrir el intento y con el intento abierto justo antes del
`POST`
([por qué el message group no alcanza](2-justificacion-de-decisiones.md#41-por-qué-el-message-group-no-alcanza)).

### 5.4 Redelivery con un intento abierto

SQS vuelve a entregar un mensaje cuando vence el visibility timeout sin que nadie lo haya borrado, porque
el worker murió, se colgó o tardó demasiado. Lo que decide si se puede llamar otra vez es el lease
del proveedor que llamó el intento abierto.

```mermaid
sequenceDiagram
  autonumber
  participant Q as SQS FIFO
  participant W1 as worker 1
  participant W2 as worker 2
  participant D as PostgreSQL
  participant A as API interna

  Q->>W1: entrega el intento 1 del registro R
  W1->>D: toma el lease del proveedor (45 s)
  W1->>D: guarda el intento 1 en curso
  W1->>A: POST
  Note over W1: el worker muere o se cuelga sin borrar el mensaje
  Note over Q: pasan 180 s de visibility timeout
  Q->>W2: redelivery del mismo mensaje
  W2->>D: lee la ejecución, con el intento 1 en curso
  W2->>D: lee el lease del proveedor que llamó el intento 1
  alt el lease sigue vigente
    W2->>Q: retiene el mensaje lo que le queda al lease
    Note over W2: no hay segundo POST
  else el lease venció
    opt no pasaron 75 s desde el inicio del intento 1
      W2->>D: cooldown del proveedor hasta ese momento
    end
    W2->>D: cierra el intento 1 como interrumpido y agenda el 2
    W2->>Q: borra el mensaje
    Note over W2: el planner encola el intento 2 cuando vence el backoff
  end
```

- Con los valores por defecto el lease (45 s) vence mucho antes que el visibility timeout (180 s).
  La rama habitual es la segunda y llega con los 75 s ya cumplidos, así que el paso 9 no escribe
  nada.
- El cooldown dura hasta
  75 s desde el inicio del intento. El request sale como tarde cuando al lease (45 s) le quedan 30
  s, que es el timeout del request, y desde ahí la API puede seguir procesando hasta 60 s más ([S5](../diseno.md#sobre-la-api-interna)):
  45 − 30 + 60 = 75.
- El cooldown importa cuando el mensaje vuelve antes de esos 75 s, por ejemplo si el visibility
  timeout se configura por debajo de 75 s.
- El intento interrumpido se gasta y no cuenta para el circuit breaker.

### 5.5 Timeout o 504, con cooldown del proveedor

```mermaid
sequenceDiagram
  autonumber
  participant Q as SQS FIFO
  participant W as worker
  participant D as PostgreSQL
  participant A as API interna

  Q->>W: entrega el intento 1 del registro R del proveedor X
  W->>D: toma el lease y guarda el intento
  W->>A: POST (t0)
  Note over W,A: a los 30 s corta el worker, o antes la API responde 502 o 504
  A-->>W: timeout, 502 o 504
  Note over A: la API puede seguir procesando el request
  W->>D: intento retryable y retry_scheduled
  W->>D: cooldown de X hasta t0 + 60 s
  W->>D: suelta el lease
  W->>Q: borra el mensaje
  Q->>W: entrega el siguiente mensaje de X
  W->>D: lee la salud de X y encuentra el cooldown
  W->>Q: retiene el mensaje hasta que termine el cooldown
```

- Un timeout, un 502 o un 504 no dicen si el request terminó del otro lado. Los tres ponen al
  proveedor en cooldown por 60 s, lo que puede durar la API ([S5](../diseno.md#sobre-la-api-interna)), desde `t0`, el momento en que sale
  el request.
- Un 500 se reintenta sin frenar al proveedor. Un 429 o un 503 pausan al proveedor
  ([5.6](#56-proveedor-pausado-retener-y-posponer)).

### 5.6 Proveedor pausado: retener y posponer

```mermaid
sequenceDiagram
  autonumber
  participant Q as SQS FIFO
  participant W as worker
  participant D as PostgreSQL
  participant A as API interna
  participant P as planner

  Q->>W: mensaje del registro R1 del proveedor X
  W->>A: POST
  A-->>W: 429 con Retry-After hasta T
  W->>D: R1 queda retry_scheduled y X queda pausado hasta T
  W->>Q: borra el mensaje
  Q->>W: mensaje de R2 de X (receive 1)
  W->>D: lee la salud de X y encuentra la pausa
  W->>Q: retiene el mensaje hasta min(T, 15 min)
  Q->>W: mismo mensaje (receive 3, ya no se retiene)
  W->>D: pospone la ejecución de R2 hasta T, sin gastar un intento
  W->>Q: borra el mensaje
  P->>D: a partir de T lista las ejecuciones pospuestas
  P->>Q: las encola, con T en el MessageDeduplicationId
```

- Retener un mensaje (dejarlo invisible en la cola) frena a todo el message group. Mientras dura la
  pausa ningún mensaje de X sale.
- Cada retención suma un receive. Posponer la ejecución y borrar el mensaje evita que una pausa
  larga llegue a 10 receives y mande mensajes a la DLQ.
- Un 401 o un 403 también pausan al proveedor, porque hablan de sus credenciales y no del
  registro.

### 5.7 Cierre del día y conciliación

```mermaid
sequenceDiagram
  autonumber
  participant S as EventBridge Scheduler
  participant R as reconciler
  participant D as PostgreSQL
  participant CW as CloudWatch

  Note over D: desde el cierre ningún intento de ese día empieza
  S->>R: unos minutos después del cierre
  R->>D: lista las ejecuciones abiertas de la fecha
  R->>D: expira cada una, salvo un intento que empezó hace menos que el lease
  R->>D: recorre la tabla de registros por páginas
  R->>D: busca por batch qué ids no tienen ejecución
  R->>D: lee la marca de avance del planner de ese día
  R->>R: separa missing (nunca planificados) de unprocessed (planificados sin procesar)
  R->>CW: métricas missing, unprocessed y completionRate
```

Un intento que empezó hace menos de 45 s (lo que dura el lease) no se expira en el paso 3, porque la llamada
todavía puede volver bien. Lo cierra su worker al terminar, o una corrida posterior del reconciler.

## 6. Dónde está cada punto del enunciado

Los números son los pasos del [diagrama de la sección 1](#1-arquitectura-en-aws).

| Punto del enunciado                                               | En el diagrama                                                                                                                                                                 | Flujo                                                                                                                                                                                |
| ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Una consulta diaria por registro, distribuidas a lo largo del día | Pasos 1 a 3. EventBridge Scheduler invoca al planner cada minuto, que lee el slot que vence y encola el intento 1 de cada registro. 1.440 slots por día, uno por registro.     | [5.1](#51-una-consulta-que-sale-bien), pasos 1 a 3                                                                                                                                   |
| Guardar el resultado en una base de datos                         | Paso 8. El worker guarda el resultado en `executions.result` (RDS PostgreSQL). Columnas en el [modelo de datos](#42-modelo-de-datos).                                          | [5.1](#51-una-consulta-que-sale-bien), pasos 8 y 11                                                                                                                                  |
| Errores que se pueden reintentar y errores que no                 | Paso 8, el worker clasifica la respuesta y guarda el estado. Paso 4, el planner reencola los reintentos vencidos.                                                              | [5.2](#52-un-error-retryable), [5.5](#55-timeout-o-504-con-cooldown-del-proveedor) y [5.6](#56-proveedor-pausado-retener-y-posponer). Estados en [4.1](#41-estados-de-una-ejecución) |
| Evitar concurrencia a un mismo proveedor                          | Paso 5, SQS FIFO entrega un mensaje por message group a la vez. Paso 6, el worker toma el lease del proveedor antes del `POST`.                                                | [5.3](#53-qué-decide-el-worker-con-cada-mensaje), [5.4](#54-redelivery-con-un-intento-abierto) y [5.5](#55-timeout-o-504-con-cooldown-del-proveedor)                                 |
| Todo el stack de AWS                                              | EventBridge Scheduler, Lambda, SQS FIFO, ECS Fargate, RDS PostgreSQL, S3, Secrets Manager, CloudWatch y ECR. Servicio por componente en [2.1](#21-responsabilidad-y-servicio). | [ADR 0009 a 0011](../adr/README.md)                                                                                                                                                  |
| La tabla tiene 1 millón de filas y puede escalar N veces          | Paso 2, el planner lee solo el slot que vence, por páginas, y la cola queda corta. C2, el reconciler recorre la tabla por páginas.                                             | [5.1](#51-una-consulta-que-sale-bien) y [5.7](#57-cierre-del-día-y-conciliación). Cuentas en [capacidad y escala](../diseno.md#5-capacidad-y-escala)                                 |
| Todos los servicios en la misma región y cuenta                   | [Sección 1](#1-arquitectura-en-aws), red: subnets privadas y VPC endpoints de una sola región.                                                                                 | No aplica                                                                                                                                                                            |
| La API interna ejecuta dos lambdas                                | El worker corre en ECS Fargate para no competir con la API por la quota de concurrencia de Lambda de la cuenta.                                                                | [5.5](#55-timeout-o-504-con-cooldown-del-proveedor). Nuestro timeout no frena a la API, por eso el cooldown                                                                          |
