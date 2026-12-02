# 0009. Cola: SQS FIFO con un message group por proveedor

- Estado: propuesto (2026-12-01)

## Contexto

Entre el planner y los workers hace falta un medio que:

- entregue at-least-once y reentregue solo si el worker muere;
- no entregue dos mensajes del mismo proveedor a la vez (primera barrera de ADR 0004);
- permita "esperar" sin perder el mensaje, y aparte los mensajes que nadie logra procesar;
- soporte 12 mensajes por segundo hoy y N veces eso después.

El adapter de SQS ya existe y pasa los contract tests contra ElasticMQ. Lo que se decide acá es el
servicio en AWS y su configuración.

Hechos del servicio, verificados en la documentación oficial el 2026-12-01:

| Hecho                                                                                                               | Valor                                       |
| ------------------------------------------------------------------------------------------------------------------- | ------------------------------------------- |
| Mientras un mensaje de un message group está in-flight, no se entrega otro del mismo message group                  | sí                                          |
| Demora por mensaje en FIFO                                                                                          | no existe; solo por cola                    |
| Ventana de dedup                                                                                                    | 5 minutos                                   |
| Rendimiento por partición                                                                                           | 300 llamadas/s; 3.000 mensajes/s en batches |
| Modo de alto rendimiento, us-east-1 / sa-east-1                                                                     | 700.000 / 45.000 mensajes/s en batches      |
| Mensajes in-flight                                                                                                  | 120.000                                     |
| **Ventana de examen:** la cola mira los primeros 120.000 mensajes para decidir qué message groups están disponibles | 120.000                                     |
| Visibility timeout máximo / retención máxima / tamaño máximo                                                        | 12 h / 14 días / 1 MiB                      |
| Precio en us-east-1 y sa-east-1                                                                                     | US$ 0,50 por millón de requests             |

## Decisión

- Una cola **SQS FIFO**. `MessageGroupId` = proveedor. `MessageDeduplicationId` explícito (registro,
  fecha, intento, proveedor y, en reenvíos, la hora programada); la dedup por contenido queda
  apagada.
- Visibility timeout de 180 s (ADR 0004). Dead-letter queue (DLQ) FIFO con `maxReceiveCount` 10, por
  encima de `MAX_HOLDS_PER_MESSAGE`.
- El mensaje lleva solo `{ recordId, provider, businessDate, attempt }`. El `body` del registro no
  viaja por la cola: el worker lo lee del catálogo.
- Cifrado en reposo. Modo de alto rendimiento apagado hasta que el volumen lo pida.
- El planner mantiene la cola corta (ADR 0003). Es una condición del diseño. Encolar justo a tiempo
  no alcanza si un proveedor recibe más de lo que atiende: ver el riesgo principal.

## Consecuencias

- La exclusión por message group la da el servicio; no hay que construirla ni operarla.
- Costo: unos 2,1 requests por consulta (1/10 de envío en batch, una recepción, un borrado), es
  decir 63 millones al mes y **cerca de US$ 32 mensuales** con 1M de consultas por día, más las
  recepciones vacías.
- **Riesgo principal: la ventana de examen.** Si los primeros 120.000 mensajes de la cola pertenecen
  a proveedores que no avanzan, los mensajes de los demás proveedores **dejan de entregarse** aunque
  estén sanos. No hace falta una pausa: alcanza con proveedores que reciben más de lo que atienden.
  - Cuenta con el escenario de referencia (1M de registros, 50 proveedores, Zipf 1,1, 0,8 s de
    latencia más 0,1 s de cola y base por llamada, que es el sobrecosto que supone la calculadora
    por defecto, y los slots repartidos en la ventana de 1.380 minutos). El proveedor más grande
    recibe 189 mensajes por minuto y atiende 67: acumula 123 por minuto. El segundo recibe 88 y
    acumula 22. La cola crece unos 144 mensajes por minuto y llega a 120.000 cerca de las 14 horas
    del día operativo, en un día normal. Sin el sobrecosto, cerca de las 16 horas.
  - Desde ahí los demás proveedores solo avanzan a medida que los dos grandes consumen la cabeza de
    la cola, unos 133 mensajes por minuto entre los dos, contra unos 450 por minuto que llegan del
    resto. El día termina con atraso en todos.
  - Mitigación disponible hoy: la alarma de mensajes visibles (> 50.000) salta unas 8 horas antes, y
    se puede deshabilitar el schedule del planner para que no encole más mientras los workers
    drenan la cola. Es una respuesta manual.
  - Mitigación diseñada y no construida: un **admission control** en el planner. No encola para un
    proveedor que ya tiene en la cola más de lo que atiende en 30 minutos (unos 2.000 mensajes a 0,9
    s por llamada), con una suma de límites por debajo de 50.000, el umbral de la alarma. Necesita los mensajes en cola por
    proveedor: encolados del día, que cuenta el planner, menos ejecuciones creadas del día, que
    salen de la base. Lo que sobra queda pendiente de admisión en la base y se encola cuando el
    proveedor baja del límite; lo que sigue pendiente al cierre se informa como "no admitido". El
    detalle está en la [sección 5 del diseño](../diseno.md#5-capacidad-y-escala).
  - Ni la cola en memoria ni el simulador modelan esta ventana. En ellos el atraso de un proveedor
    nunca frena a otro, así que ningún test actual detectaría el problema.
- SQS no publica métricas por message group. El atraso por proveedor hay que calcularlo desde la
  base.
- Nada de esto corrió todavía contra SQS real (ADR 0008).

## Condiciones de aceptación

Esta decisión pasa a "aceptado" cuando se cumplan las tres:

1. Los contract tests de `ExecutionQueue` / `ExecutionInbox` pasan contra una cola SQS FIFO real,
   incluido el caso de la ventana de dedup que hoy se saltea por necesitar 5 minutos.
2. Un día completo en staging con 1.000.000 de registros termina sin violaciones de I1, medido por
   el mock de la API interna deployado.
3. Un test que pausa al proveedor más grande durante horas, y otro con un proveedor que recibe más
   de lo que atiende, muestran que los demás proveedores siguen recibiendo mensajes (con el
   admission control si la etapa 1 del plan lo pidió) y que la alarma de mensajes visibles salta
   antes de los 120.000.

## Alternativas consideradas

- **SQS estándar más el lease.** Más rendimiento y demora por mensaje, pero los workers compiten por
  proveedores ocupados (ADR 0004). Volvería a ser candidata con concurrencia por proveedor mayor a 1.
- **Una cola por proveedor.** Aísla a cada proveedor de la ventana de examen, a cambio de
  administrar colas y consumidores dinámicos. Es la salida si el riesgo de arriba se confirma en
  producción para los proveedores más grandes.
- **Kinesis Data Streams con el proveedor como clave de partición.** Ordena por shard, pero no tiene
  ack ni visibility timeout por mensaje: un registro que falla frena al shard entero, y varios
  proveedores comparten shard. Descartada.
- **Sin cola: la base como cola, con `SELECT ... FOR UPDATE SKIP LOCKED`.** Con el estado ya en
  Postgres (ADR 0011) es una alternativa real. Los workers toman la próxima ejecución pendiente de
  un proveedor que no tenga una llamada en curso, en una sola consulta.
  - Lo que resuelve: no hay ventana de 120.000 mensajes; la equidad entre proveedores se elige en la
    consulta (por ejemplo, el proveedor que hace más que no recibe turno); el admission control deja
    de hacer falta, porque nada se encola antes de poder atenderse; y la espera de un retry es una
    condición sobre `nextAttemptAt`, sin reencolado de reintentos ni dedup.
  - Lo que cuesta: el planner tiene que crear una fila pendiente por registro, un millón de
    inserciones por día que hoy no existen (ADR 0002); los workers consultan la base en bucle aunque
    no haya trabajo, unas decenas de consultas por segundo con varias tasks, sobre una tabla
    caliente con mucho `UPDATE`; la redelivery, el visibility timeout y los descartes pasan a ser
    código nuestro; y se pierde la primera barrera de exclusión, que hoy da el servicio. La
    exclusión quedaría solo en el lease, o en una condición dentro de la misma consulta.
  - Se cambiaría si la ventana de 120.000 resulta ser el problema dominante con los datos reales y
    el admission control no alcanza, o si la equidad entre proveedores pasa a ser un requisito. Los
    ports `ExecutionQueue` y `ExecutionInbox` acotan el cambio a sus adapters y al planner.
- **Step Functions con Distributed Map.** Ver ADR 0003.
- **Amazon MQ (RabbitMQ) con consumidor único por cola.** Un broker que operar para obtener lo que
  SQS FIFO da administrado.
