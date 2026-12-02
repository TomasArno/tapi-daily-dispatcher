# Entregable 2: justificación de las decisiones

[Índice de la entrega](../README.md) · [1. Diagrama de arquitectura](1-diagrama-de-arquitectura.md) ·
[3. Ciclo de vida de desarrollo](3-ciclo-de-vida-de-desarrollo.md) ·
[4. Plan de desarrollo](4-plan-de-desarrollo.md)

## 1. Qué condiciona las decisiones

De las condiciones del enunciado, la que define el diseño es no tener concurrencia hacia un mismo
proveedor. Cada proveedor es un carril, con una sola llamada a la vez, y de ahí sale el techo del sistema, que no depende de
ningún servicio:

```
registros de un proveedor × latencia de la API ≤ 86.400 s por día
```

Lo que decidió cada condición del enunciado:

- "Evitar concurrencia a un mismo proveedor" se toma como invariante (I1). El message group FIFO
  solo no alcanza para cumplirlo, y por eso hay un lease y un cooldown
  ([Por qué el message group no alcanza](#41-por-qué-el-message-group-no-alcanza), ADR 0004).
- "Distribuidas a lo largo del día" lleva a 1.440 slots por hash y a un planner que encola cada
  slot cuando vence
  ([Cómo se reparte el día](#42-cómo-se-reparte-el-día-y-por-qué-no-se-encola-todo-al-empezar),
  ADR 0003).
- "Algunos se pueden reintentar y otros no" lleva a errores con alcance. Un `429` o un `401` hablan
  del proveedor y lo pausan ([Qué se reintenta y qué no](#43-qué-se-reintenta-y-qué-no), ADR 0006).
- "1 millón de filas pudiendo escalar N veces" pide lecturas paginadas por clave y una cola corta.
  El primer límite al crecer es el carril de cada proveedor
  ([Capacidad y escala](../diseno.md#5-capacidad-y-escala)).
- La API "ejecuta dos lambdas" en la misma cuenta y región. Si cada llamada nuestra ejecuta las
  dos, ocupa dos ejecuciones de la quota de concurrencia de Lambda que compartimos con la API, y nuestro timeout
  no frena a esas lambdas. Por eso los workers van en Fargate (ADR 0010) y el proveedor entra en
  cooldown tras un timeout o un 502/504 (ADR 0004).
- "Todo el stack de AWS" deja abierta la elección de servicios. La lógica quedó detrás de ports
  para probarla y simularla sin nube, y los servicios se eligieron después
  ([Servicios de AWS elegidos](#3-servicios-de-aws-elegidos), ADR 0001 y 0008).

Detalle en [Contexto y resumen](../diseno.md#1-contexto-y-resumen) y en
[Supuestos y preguntas abiertas](../diseno.md#3-supuestos-y-preguntas-abiertas).

## 2. Decisiones

Cada fila resume un ADR.

| Decisión                                                                                                         | Por qué                                                                                                                                          | Lo que se descartó                                                                                                  |
| ---------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------- |
| [0001](../adr/0001-capacidades-hexagonales-y-servicios-detras-de-puertos.md) Lógica separada de los servicios    | La concurrencia tiene que poder probarse y simularse sin nube.                                                                                   | Handlers con el SDK directo; orquestar con Step Functions.                                                          |
| [0002](../adr/0002-la-ejecucion-es-la-fuente-de-verdad.md) La ejecución es la fuente de verdad                   | No se puede garantizar "exactamente una llamada"; sí "un solo resultado" con operaciones idempotentes.                                           | Borrar el mensaje antes de llamar; outbox con 1M de inserciones previas.                                            |
| [0003](../adr/0003-slots-por-hash-y-planificacion-justo-a-tiempo.md) Slots por hash, justo a tiempo              | Carga pareja y cola corta; a la tabla ajena solo se le agrega un índice.                                                                         | Encolar todo al inicio; un schedule por registro; Step Functions.                                                   |
| [0004](../adr/0004-exclusion-por-proveedor-grupo-fifo-mas-lease.md) Dos barreras de exclusión                    | El message group FIFO falla cuando vence el visibility timeout, cuando la API sigue trabajando tras un timeout o cuando algo reinyecta mensajes. | Solo FIFO; solo lease con cola estándar; una cola por proveedor; una Lambda por proveedor; advisory locks; Redlock. |
| [0005](../adr/0005-el-backoff-vive-en-la-ejecucion.md) Backoff en la ejecución                                   | FIFO no demora por mensaje, y esperar en la cola frena a todo el proveedor.                                                                      | Visibility timeout como backoff; cola de demora; `maxReceiveCount` como política.                                   |
| [0006](../adr/0006-clasificacion-de-errores-con-alcance.md) Errores con alcance                                  | Un `429` o un `401` hablan del proveedor.                                                                                                        | Reintentar todo N veces; 401/403 como non-retryable; clasificar en el cliente HTTP; excepciones por tipo.           |
| [0007](../adr/0007-dia-operativo-con-vencimiento-y-conciliacion.md) Día operativo con vencimiento y conciliación | El atraso no puede acumularse de un día al otro, y lo perdido tiene que verse.                                                                   | Arrastrar pendientes; ventana móvil; reintentar sin límite.                                                         |
| [0008](../adr/0008-suites-de-contrato-y-simulador-determinista.md) Simulador y contract tests                    | Los errores de concurrencia no aparecen en tests de ejemplo.                                                                                     | Solo tests unitarios e integración; TLA+; caos sobre infraestructura real.                                          |
| [0009](../adr/0009-cola-sqs-fifo-con-un-grupo-por-proveedor.md) SQS FIFO                                         | La exclusión por message group la da el servicio.                                                                                                | SQS estándar; Kinesis; la base como cola, con su comparación.                                                       |
| [0010](../adr/0010-workers-en-fargate-planificador-en-lambda.md) Workers en Fargate, planner en Lambda           | Carga constante que pasa el tiempo esperando: Lambda cobra esa espera y comparte quota con la API.                                               | Todo en Lambda; todo en Fargate; EKS o EC2; Step Functions.                                                         |
| [0011](../adr/0011-estado-en-postgresql-gestionado.md) PostgreSQL gestionado                                     | Es el motor contra el que se prueba todo; la conciliación es SQL.                                                                                | DynamoDB + S3; Aurora Serverless v2.                                                                                |

## 3. Servicios de AWS elegidos

Servicios del [diagrama de arquitectura en AWS](1-diagrama-de-arquitectura.md#1-arquitectura-en-aws).

**SQS FIFO, con su dead-letter queue (DLQ)**
([ADR 0009](../adr/0009-cola-sqs-fifo-con-un-grupo-por-proveedor.md)). Lleva del planner a los
workers el permiso para empezar cada intento, con el proveedor como message group. Mientras un
mensaje de un message group está in-flight, no entrega otro del mismo grupo, así que la primera
barrera de exclusión la da el servicio. Es at-least-once, hace redelivery si el worker muere y
permite retener un mensaje (dejarlo invisible un rato) sin perderlo. Tras 10 receives el mensaje pasa a la DLQ. Se
descartaron:

- SQS estándar más el lease, porque los workers competirían por proveedores ocupados;
- Kinesis Data Streams, porque un registro que falla frena al shard entero;
- Amazon MQ, que es un broker que hay que operar;
- Step Functions con Distributed Map.

Quedan como salidas la base como cola con `SKIP LOCKED`, si la ventana de 120.000 mensajes resulta
el problema dominante, y una cola aparte para los proveedores más grandes.

**ECS Fargate** ([ADR 0010](../adr/0010-workers-en-fargate-planificador-en-lambda.md)). Corre los
workers, con 2 tasks o más en AZ distintas.
La carga de los workers es pareja todo el día y casi todo el tiempo espera la respuesta de la API.
En Fargate no usan la quota de concurrencia de Lambda que comparten con la API interna, y cada task
tiene su propio pool de conexiones. Los workers en Lambda, con la cola como origen de
eventos, quedaron descartados; se elegirían si la carga fuera a ráfagas, si el
equipo no opera containers o si el estado pasara a DynamoDB. EKS y EC2 se descartaron por lo que
cuesta operarlos.

**Lambda** ([ADR 0010](../adr/0010-workers-en-fargate-planificador-en-lambda.md)). Corre el
planner, con reserved concurrency 1, y el reconciler diario. Son trabajos cortos. El planner hace
menos de un segundo de trabajo por minuto y el reconciler corre una vez por día. Si el planner
se dispara dos veces o saltea un minuto, lo cubren la marca de avance del planner con su conditional write y la
dedup de la cola. La alternativa era el planner como task de Fargate, encendida todo el día para un
segundo de trabajo por minuto. El máximo de una función Lambda es 1.800 s. Con 1M de registros el
reconciler tarda 11 s, y si N crece hasta acercarse a ese límite corre como task de ECS con el
mismo CLI.

**EventBridge Scheduler**
([ADR 0010](../adr/0010-workers-en-fargate-planificador-en-lambda.md),
[0003](../adr/0003-slots-por-hash-y-planificacion-justo-a-tiempo.md) y
[0005](../adr/0005-el-backoff-vive-en-la-ejecucion.md)). Dispara el planner cada minuto y el
reconciler unos minutos después del cierre del día. Es at-least-once, con precisión de 60 s, y el
planner ya tolera un tick duplicado o perdido. Con backoff de mínimo 5 s y base de 30 s, buscar los
retries vencidos una vez por minuto alcanza. Se descartaron un schedule por registro, que serían 1M
de schedules sincronizados con la tabla, y uno de un solo uso por retry.

**RDS PostgreSQL Multi-AZ** ([ADR 0011](../adr/0011-estado-en-postgresql-gestionado.md)). Es la
base: guarda las ejecuciones con su resultado, los leases, la salud del proveedor y la marca de avance del planner, en el esquema `dispatcher`. Da los conditional writes atómicos que piden la ejecución y el
lease, es el motor contra el que se prueba todo y la conciliación es una consulta SQL. La carga
es pareja, así que no hace falta capacidad elástica. Se descartaron:

- DynamoDB con S3, que pide adapters nuevos para cinco ports e índices secundarios y saca la
  conciliación de SQL; se elegiría con un equipo _serverless_ de punta a punta, con workers en
  Lambda o con N dos órdenes de magnitud mayor;
- Aurora Serverless v2, cuya capacidad elástica se pagaría sin usarse;
- Redis para los leases.

**S3** ([ADR 0011](../adr/0011-estado-en-postgresql-gestionado.md)). Es el almacenamiento de respuestas grandes: guarda
las respuestas de más de 256 KiB, con la referencia en la ejecución. Saca de la base
datos que casi no se leen, y su retención es una regla de ciclo de vida del bucket. Dejarlas en
Postgres funciona, pero agranda la base y sus respaldos. Guardar todos los resultados solo en S3
sería hacer 30 millones de escrituras al mes sin poder consultar por estado.

**Secrets Manager** ([Seguridad](../diseno.md#63-seguridad)). Guarda las credenciales de la base y las rota. Los procesos las leen al arrancar.
Parameter Store alcanzaba para guardarlas, pero no las rota.

**CloudWatch** ([Observabilidad](../diseno.md#61-observabilidad)). Recibe los logs en JSON, las
métricas en formato EMF y las alarmas. SQS, Lambda, ECS y RDS ya publican ahí sus métricas, así que
el código no emite la profundidad de la cola ni la antigüedad de los mensajes. El `correlationId`
del log viaja a la API interna en `X-Correlation-Id`; si la API lo registra, una consulta en Logs
Insights junta las dos puntas de una llamada. Prometheus y Grafana gestionados sumarían dos
servicios y las métricas de AWS seguirían en CloudWatch. X-Ray y OpenTelemetry se descartaron
porque la traza que importa es una sola llamada, y el `correlationId` alcanza para seguirla.

**Endpoints de VPC** ([Seguridad](../diseno.md#63-seguridad)). Dan acceso a SQS, Secrets Manager,
CloudWatch Logs, ECR y S3 desde las subnets privadas, así ningún proceso necesita salida a
internet. Un NAT Gateway abriría esa salida en todas las subnets y cobra por cada GB.

## 4. Los cuatro puntos que más se discuten

### 4.1 Por qué el message group no alcanza

SQS FIFO no entrega otro mensaje de un message group mientras haya uno in-flight. Hay tres casos en
los que eso no alcanza:

- **Vence el visibility timeout.** Si el worker tarda más que el visibility timeout, la cola
  hace redelivery del mensaje a otro worker mientras la primera llamada sigue en curso.
- **La API sigue trabajando.** Nuestro timeout, o un 502 o 504, corta la conexión, pero la API
  puede seguir procesando el request. Si se manda la consulta siguiente, hay dos
  in-flight aunque de nuestro lado haya una sola.
- **Algo reinyecta mensajes.** Un error de configuración, una segunda cola o una herramienta de
  operación pueden volver a encolar un mensaje cuyo intento ya está en curso.

La respuesta son cuatro medidas:

```
|--- llamada: hasta 30 s ---|
|--- lease del proveedor: 45 s -----------|
|--- visibilidad del mensaje: 180 s -----------------------------------------|
```

1. Un **lease** por proveedor en la base, con vencimiento mayor que el timeout de la
   llamada. La configuración se valida en el startup y el proceso no levanta si la regla no se
   cumple.
2. Ante un **redelivery** de un intento ya empezado, el worker mira el lease del proveedor que ese
   intento estaba llamando. Si sigue vigente, espera; si venció, cierra el intento como
   interrumpido
   ([Redelivery con un intento abierto](1-diagrama-de-arquitectura.md#54-redelivery-con-un-intento-abierto)).
3. Tras un **timeout**, un **502/504** o un **intento interrumpido**, el proveedor queda bloqueado
   hasta que la llamada anterior tuvo tiempo de terminar del otro lado
   ([Redelivery con un intento abierto](1-diagrama-de-arquitectura.md#54-redelivery-con-un-intento-abierto)
   y
   [Timeout o 504, con cooldown del proveedor](1-diagrama-de-arquitectura.md#55-timeout-o-504-con-cooldown-del-proveedor)).
4. El lease se revisa **antes de llamar, en dos puntos**. Antes de abrir el intento, si le queda
   menos que el timeout de la llamada, el mensaje queda retenido como conflicto de lease y no se
   abre ningún intento. Con el intento abierto, justo antes de enviar, se mira otra vez: si el
   guardado se comió el margen, el intento se cierra como interrumpido, se agenda el retry y se
   borra el mensaje. No hay cooldown, porque no se envió nada,
   pero el intento se gasta.

**Límite conocido de I1.** Un lease no es un candado perfecto. Puede haber dos llamadas in-flight
si un worker se congela entre el control previo al envío y el envío, o dentro de la llamada,
durante más que lo que le queda al lease. Con el worker como proceso de larga vida, el
congelamiento tiene que superar además el visibility timeout (180 s por defecto) para que otro
worker llegue a llamar: mientras el mensaje sigue invisible, el message group FIFO no entrega otro
mensaje de ese proveedor aunque el lease haya vencido.

En dos casos la barrera FIFO no actúa y alcanza con superar lo que le queda al lease:

- con el worker en Lambda y batches de varios mensajes, porque el visibility timeout corre para
  todo el batch desde que se recibe (el handler devuelve lo que no llega a procesar);
- con el visibility timeout igual al lease (el escenario `known-limit-freeze` del simulador lo
  reproduce).

La solución completa es un _fencing token_ que valide la API. Si la API puede validarlo es una
pregunta de la [etapa 1 del plan](4-plan-de-desarrollo.md#2-etapas).

### 4.2 Cómo se reparte el día y por qué no se encola todo al empezar

Encolar el día entero al empezar tiene tres problemas:

- **No reparte.** Los proveedores chicos terminarían en minutos.
- **SQS FIFO solo examina los primeros 120.000 mensajes** para decidir qué message groups puede
  entregar. Con el día entero en la cola, el atraso de un proveedor grande deja sin servicio a los
  demás.
- **Una falla del planner sería de todo o nada.**

En cambio, el planner encola cada slot cuando vence y guarda la marca de avance (el último slot que terminó de encolar). Si se cae, retoma
desde la marca. Si corre dos veces, una de las dos pierde el conditional write y se detiene; lo que
ya había encolado lo descarta la dedup de la cola.

Cuatro reglas completan el reparto
([ADR 0003](../adr/0003-slots-por-hash-y-planificacion-justo-a-tiempo.md)):

| Regla                                | Qué hace                                                                                                                                                                                                 | Por qué                                                                                                                                                                                        |
| ------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Rotación del slot por fecha          | `rotación = (díaDesdeEpoch × 889) mod 1440` y `slot del día = (slot base + rotación) mod 1440`. Al catálogo se le pide `slot base = (slot del día − rotación) mod 1440`, así que el índice no cambia.    | En un proveedor saturado lo que vence al cierre es la cola de la tarde. Con un slot fijo serían siempre los mismos registros. 889 es coprimo con 1440: cada registro pasa por los 1.440 slots. |
| Ventana de planificación de 23 horas | 1.380 minutos. Cada slot dura 57,5 s: el slot `s` vence a los `s × 57,5 s` del inicio del día y el 1439 a las 22:59:02,5.                                                                                | En la última hora no vence ningún slot nuevo. Lo que se atrasa o se reintenta tiene una hora para terminar antes del cierre; sin ese margen, el último slot vence casi entero.                 |
| Cursor dentro del slot               | La marca de avance del planner guarda el último slot encolado y el último `id` encolado del slot siguiente. Avanza después de cada página, con conditional write contra la marca leída.                  | Un slot que no entra en el presupuesto de una corrida se retoma desde el último `id` encolado, sin repetir el slot entero.                                                                     |
| Límite de slots por corrida          | 10 slots por corrida. La corrida que llega al límite termina y la siguiente sigue desde ahí; no se saltea ningún slot. No se aplica en la última hora del día ni al comando que planifica el día entero. | Con 1M de registros una corrida encola como mucho unos 6.940 mensajes. Un arranque a las 14:00 se pone al día en unos 98 minutos en lugar de encolar unos 610.000 mensajes de golpe.           |

`planning.lag_slots` informa la distancia al slot vencido aunque la corrida se corte en el límite,
así que un arranque tardío se ve en la alarma de atraso mientras se pone al día.

La rotación cambia la frescura. De un día al siguiente el slot de un registro avanza 889 slots o
retrocede 551, así que la distancia entre dos consultas del mismo registro es de unas 38,2 horas o
de unas 15,2 horas, en lugar de 24 horas fijas. Para una consulta diaria se acepta a cambio de no
castigar siempre a los mismos registros.

### 4.3 Qué se reintenta y qué no

| Resultado                                                                         | Clase         | Alcance   | Efecto                                                                                                 |
| --------------------------------------------------------------------------------- | ------------- | --------- | ------------------------------------------------------------------------------------------------------ |
| 2xx                                                                               | éxito         | registro  | Cierra el circuit breaker.                                                                             |
| 400, 404, 409, 422 y demás 4xx; 3xx                                               | non-retryable | registro  | La ejecución termina `failed`.                                                                         |
| 401, 403                                                                          | retryable     | proveedor | Pausa al proveedor. No marca como fallida a toda la tabla.                                             |
| 429, 503                                                                          | retryable     | proveedor | Pausa respetando `Retry-After`.                                                                        |
| 408, 425, 500 y demás 5xx; error de red                                           | retryable     | registro  | Cuenta para el circuit breaker.                                                                        |
| 502, 504                                                                          | retryable     | registro  | Resultado desconocido: cuenta para el circuit breaker y pone al proveedor en cooldown como un timeout. |
| Timeout                                                                           | retryable     | registro  | Cuenta para el circuit breaker y pone al proveedor en cooldown.                                        |
| Respuesta 2xx demasiado grande; endpoint inválido; headers que no se pueden armar | non-retryable | registro  | Reintentar daría lo mismo. La request inválida no toca la salud del proveedor.                         |

Hasta 5 intentos, con backoff aleatorio entre 0 y `30 s × 2^(intento−1)` (mínimo 5 s, máximo 30
minutos), nunca antes de que termine la pausa del proveedor y nunca después del cierre del día.
Cinco fallas seguidas abren el circuit breaker del proveedor; el tiempo de apertura se duplica
hasta 30 minutos. Mientras el proveedor está pausado **no se gastan intentos** de ningún registro.

El cooldown tiene tres orígenes: un timeout propio, un 502 o 504, y un intento
interrumpido. Los dos primeros duran 60 s desde el inicio de la llamada, lo que puede durar la API ([S5](../diseno.md#sobre-la-api-interna)); el tercero, 75 s desde el
inicio del intento
([Redelivery con un intento abierto](1-diagrama-de-arquitectura.md#54-redelivery-con-un-intento-abierto)).
Esos 60 s se configuran, y el startup falla si no superan el timeout del request (30 s). Con los
dos en 30 s, el bloqueo terminaría casi cuando se detecta el timeout
y no protegería nada.

### 4.4 Cómo se sabe que no se perdió nada

Un mensaje que nunca se encoló no deja rastro en la cola ni en la base. Por eso al cierre del día
la conciliación recorre el catálogo y lo compara con las ejecuciones
([Cierre del día y conciliación](1-diagrama-de-arquitectura.md#57-cierre-del-día-y-conciliación)):

- lo que quedó abierto pasa a `expired`, salvo un intento que empezó hace menos que el TTL del
  lease;
- un registro sin ejecución se cuenta, con una muestra de ids, en uno de dos grupos que separa la
  marca de avance del planner. `missing` es "nunca planificado": su slot del día quedó después de la marca, el
  planner no llegó. `unprocessed` es "planificado sin procesar": el slot se encoló y no hay
  ejecución, porque sigue en la cola, la cola lo perdió o se dio de alta después de su slot;
- el informe del día da totales por estado y por proveedor, y la tasa de finalización:
  `(succeeded + failed + exhausted + cancelled) / (ejecuciones + missing + unprocessed)`, o "n/a"
  si no se esperaba nada. Un proveedor pausado todo el día da 0.

Con 1.000.000 de registros y 999.000 ejecuciones, la conciliación tardó 11 segundos en una prueba y
encontró los 1.000 registros sin ejecución.

## 5. Lo que se aceptó a cambio

- La exclusión por lease no es perfecta ante un worker congelado. La solución completa es un
  _fencing token_ que tendría que validar la API interna, y si puede hacerlo es una pregunta de la
  [etapa 1 del plan](4-plan-de-desarrollo.md#2-etapas)
  ([Por qué el message group no alcanza](#41-por-qué-el-message-group-no-alcanza), ADR 0004).
- Un proveedor con más carga de la que entra en el día llena la ventana de 120.000 mensajes de SQS
  FIFO y frena a los demás. Con la carga de referencia y proveedores saturados, ocurre en la tarde
  de un día normal. El admission control entra en la etapa 4 del plan si los datos reales de la
  etapa 1 lo piden (ADR 0009).
- La entrega es at-least-once. La API puede recibir la misma consulta más de una vez, y la garantía
  descansa en que repetirla sea inocuo o en que la API respete `Idempotency-Key`. Si la API
  responde 409 a una clave repetida, la ejecución termina `failed` aunque la consulta haya salido
  bien (ADR 0002 y 0006).
- Por la rotación de slots, la consulta de un registro sale cada 15,2 o 38,2 horas, según el día
  ([Cómo se reparte el día](#42-cómo-se-reparte-el-día-y-por-qué-no-se-encola-todo-al-empezar), ADR
  0003).
- Un `401` o `403` propio de un registro pausaría a todo su proveedor, una y otra vez (ADR 0006).
- El sistema falla cerrado. Durante un failover de la base no se toma ningún lease y el día pierde
  ese rato (ADR 0011). Lo que no termina en el día vence y no se arrastra al siguiente (ADR 0007).

La lista completa está en
[Límites conocidos y lo que no está construido](../diseno.md#7-límites-conocidos-y-lo-que-no-está-construido).
